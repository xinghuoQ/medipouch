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

  const range = pickRange(ref, gender, age);
  const low = item.refLow ?? range?.low;
  const high = item.refHigh ?? range?.high;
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
      value: item.value,
      unit,
      refRangeText,
      status: 'unknown',
      isBmi: true,
    };
  }

  let status: LabStatus = 'unknown';
  if (low == null && high == null) {
    status = 'unknown';
  } else if (ref.redFlagLow != null && item.value <= ref.redFlagLow) {
    status = 'red_flag';
  } else if (ref.redFlagHigh != null && item.value >= ref.redFlagHigh) {
    status = 'red_flag';
  } else if (low != null && item.value < low) {
    status = 'low';
  } else if (high != null && item.value > high) {
    status = 'high';
  } else {
    status = 'normal';
  }

  return {
    rawName: item.rawName,
    canonicalId: ref.canonicalId,
    standardName: baseName,
    value: item.value,
    unit,
    refRangeText,
    status,
    isBmi: false,
  };
}