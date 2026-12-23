import labDb from '../data/labReferenceDb.json';
import type { Gender, LabItemInput, LabStatus } from '../types';

export interface LabRefRange {
  gender: string;
  ageMin: number;
  ageMax: number;
  low?: number;
  high?: number;
}

export interface LabRefItem {
  canonicalId: string;
  standardName: string;
  aliases: string[];
  unit: string;
  ranges: LabRefRange[];
  redFlagLow?: number;
  redFlagHigh?: number;
  isBmi?: boolean;
}

export interface EvaluatedLabItem {
  rawName: string;
  canonicalId: string | null;
  standardName: string;
  value: number | null;
  unit: string;
  refRangeText: string | null;
  status: LabStatus;
  isBmi: boolean;
  /** P0-01：单位不匹配且无法安全换算时的明确提示（不自动判读）。 */
  unitNote?: string;
}

export interface NormalizedLabMeasurement {
  value: number;
  unit: string;
  factor: number;
  converted: boolean;
  uncertain: boolean;
}

export const UNIT_UNCERTAIN_TEXT = '单位待确认，暂不自动判读';
export const MISSING_UNIT_TEXT = '缺少单位，暂不自动判读，请确认原报告单位';

/** 检验单位归一化：忽略大小写/空白、全角符号、μ/µ 与 × 写法差异。 */
export function normalizeUnit(raw: string): string {
  return raw
    .replace(/[μµ]/g, 'u')
    .replace(/[（(]/g, '')
    .replace(/[）)]/g, '')
    .replace(/／/g, '/')
    .replace(/[×xX*]/g, 'x')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 单位换算表：仅在「已知指标 + 明确换算关系」时换算，其余一律单元待确认。 */
function unitFactor(
  canonicalId: string,
  fromUnit: string,
  toUnit: string,
): number | null {
  if (fromUnit === toUnit) return 1;
  // 血红蛋白 / 白蛋白等 g/L ↔ g/dL（×10 / ÷10）
  if (toUnit === 'g/l' && fromUnit === 'g/dl') return 10;
  if (toUnit === 'g/dl' && fromUnit === 'g/l') return 0.1;
  // 血糖 mg/dL → mmol/L（÷18）
  if (toUnit === 'mmol/l' && fromUnit === 'mg/dl') {
    const factors: Record<string, number> = {
      GLU: 1 / 18,
      TC: 1 / 38.67,
      HDL_C: 1 / 38.67,
      LDL_C: 1 / 38.67,
      TG: 1 / 88.57,
      CA: 1 / 4,
    };
    return factors[canonicalId] ?? null;
  }
  // 肌酐 / 尿酸 / 胆红素 mg/dL → μmol/L
  if (toUnit === 'umol/l' && fromUnit === 'mg/dl') {
    const factors: Record<string, number> = {
      CREA: 88.4,
      UA: 59.48,
      TBIL: 17.1,
      DBIL: 17.1,
    };
    return factors[canonicalId] ?? null;
  }
  // 等价单位（数值相同，仅写法不同）
  const equivalents: Array<[string, string]> = [
    ['ng/ml', 'ug/l'],
    ['pg/ml', 'ng/l'],
    ['miu/l', 'uiu/ml'],
    ['miu/l', 'mu/l'],
  ];
  if (
    equivalents.some(
      ([a, b]) =>
        (toUnit === a && fromUnit === b) || (toUnit === b && fromUnit === a),
    )
  ) {
    return 1;
  }
  return null;
}

function roundValue(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * P0-01：判读/趋势前的单位一致性归一。
 * - 未填单位视为与参考单位一致；
 * - 明确可换算 → 换算到参考单位并返回 factor（供显式 refLow/refHigh 同步换算）；
 * - 不匹配且无法安全换算 → uncertain=true，调用方不得按数值直接判读或连线。
 */
export function normalizeLabMeasurement(
  item: Pick<LabItemInput, 'unit' | 'value'>,
  ref?: Pick<LabRefItem, 'canonicalId' | 'unit'>,
): NormalizedLabMeasurement {
  const rawUnit = item.unit?.trim() ?? '';
  const refUnit = ref?.unit ?? rawUnit;
  const value = item.value ?? 0;
  if (!rawUnit || !refUnit) {
    return {
      value,
      unit: refUnit || rawUnit,
      factor: 1,
      converted: false,
      uncertain: false,
    };
  }
  const from = normalizeUnit(rawUnit);
  const to = normalizeUnit(refUnit);
  if (from === to) {
    return { value, unit: refUnit, factor: 1, converted: false, uncertain: false };
  }
  const canonicalId = ref?.canonicalId ?? '';
  const factor = unitFactor(canonicalId, from, to);
  if (factor == null) {
    return {
      value,
      unit: rawUnit,
      factor: 1,
      converted: false,
      uncertain: true,
    };
  }
  return {
    value: roundValue(value * factor),
    unit: refUnit,
    factor,
    converted: true,
    uncertain: false,
  };
}

const labItems = (labDb as { items: LabRefItem[] }).items;

const aliasIndex = new Map<string, LabRefItem>();
const refById = new Map<string, LabRefItem>();
for (const item of labItems) {
  refById.set(item.canonicalId, item);
  for (const key of [item.canonicalId, item.standardName, ...item.aliases]) {
    aliasIndex.set(key.trim().toLowerCase(), item);
  }
}

/** 别名归一：rawName（忽略大小写/首尾空白）优先，其次 canonicalId。 */
export function resolveLabRef(item: LabItemInput): LabRefItem | undefined {
  const byName = aliasIndex.get(item.rawName.trim().toLowerCase());
  if (byName) return byName;
  if (item.canonicalId) return refById.get(item.canonicalId);
  return undefined;
}

export function getLabRefById(canonicalId: string): LabRefItem | undefined {
  return refById.get(canonicalId);
}

/** 性别 + 年龄分层参考区间选择。 */
export function pickRange(
  ref: LabRefItem,
  gender: Gender,
  age: number,
): LabRefRange | undefined {
  return ref.ranges.find(
    (range) =>
      (range.gender === 'all' || range.gender === gender) &&
      age >= range.ageMin &&
      age <= range.ageMax,
  );
}

/**
 * 确定性检验评估（单一事实来源，UI 与 LLM 快照共用）。
 * 未匹配指标 / 缺失数值 / 无参考区间 → unknown（不渲染判定徽章）；
 * 单位不匹配且无法安全换算 → unknown + unitNote「单位待确认，暂不自动判读」；
 * BMI 仅返回数值（status 恒为 unknown，isBmi = true）。
 */
export function evaluateLabItem(
  item: LabItemInput,
  gender: Gender,
  age: number,
): EvaluatedLabItem {
  const ref = resolveLabRef(item);
  const baseName = ref?.standardName ?? item.rawName;
  const unit = item.unit || ref?.unit || '';

  if (item.value == null) {
    return {
      rawName: item.rawName,
      canonicalId: ref?.canonicalId ?? item.canonicalId ?? null,
      standardName: baseName,
      value: null,
      unit,
      refRangeText: null,
      status: 'unknown',
      isBmi: ref?.isBmi === true,
    };
  }

  if (!ref) {
    return {
      rawName: item.rawName,
      canonicalId: item.canonicalId ?? null,
      standardName: baseName,
      value: item.value,
      unit,
      refRangeText: null,
      status: 'unknown',
      isBmi: false,
    };
  }

  // P0-02：单位为空/空白（且非 BMI）时不得套用默认单位判读，直接返回 unknown
  if (!item.unit || !item.unit.trim()) {
    if (!ref.isBmi) {
      return {
        rawName: item.rawName,
        canonicalId: ref.canonicalId,
        standardName: baseName,
        value: item.value,
        unit: '',
        refRangeText: null,
        status: 'unknown',
        isBmi: false,
        unitNote: MISSING_UNIT_TEXT,
      };
    }
  }

  const normalized = normalizeLabMeasurement(
    { unit: item.unit, value: item.value },
    ref,
  );

  if (normalized.uncertain) {
    return {
      rawName: item.rawName,
      canonicalId: ref.canonicalId,
      standardName: baseName,
      value: item.value,
      unit: unit || ref.unit,
      refRangeText: null,
      status: 'unknown',
      isBmi: false,
      unitNote: UNIT_UNCERTAIN_TEXT,
    };
  }

  const range = pickRange(ref, gender, age);
  const factor = normalized.factor;
  const low =
    item.refLow != null ? roundValue(item.refLow * factor) : range?.low;
  const high =
    item.refHigh != null ? roundValue(item.refHigh * factor) : range?.high;
  const refRangeText =
    low != null && high != null
      ? `${low} – ${high}`
      : low != null
        ? `≥ ${low}`
        : high != null
          ? `≤ ${high}`
          : null;

  if (ref.isBmi) {
    return {
      rawName: item.rawName,
      canonicalId: ref.canonicalId,
      standardName: baseName,
      value: normalized.value,
      unit: normalized.unit,
      refRangeText,
      status: 'unknown',
      isBmi: true,
    };
  }

  let status: LabStatus = 'unknown';
  if (low == null && high == null) {
    status = 'unknown';
  } else if (ref.redFlagLow != null && normalized.value <= ref.redFlagLow) {
    status = 'red_flag';
  } else if (ref.redFlagHigh != null && normalized.value >= ref.redFlagHigh) {
    status = 'red_flag';
  } else if (low != null && normalized.value < low) {
    status = 'low';
  } else if (high != null && normalized.value > high) {
    status = 'high';
  } else {
    status = 'normal';
  }

  return {
    rawName: item.rawName,
    canonicalId: ref.canonicalId,
    standardName: baseName,
    value: normalized.value,
    unit: normalized.unit,
    refRangeText,
    status,
    isBmi: false,
  };
}
