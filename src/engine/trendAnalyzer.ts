import type { DeterministicSnapshot, Gender, LabRecord } from '../types';
import {
  getLabRefById,
  normalizeLabMeasurement,
  normalizeUnit,
  pickRange,
  resolveLabRef,
} from './labEvaluator';

export interface SeriesPoint {
  date: string;
  value: number;
  hospital: string;
  /** P0-01：归一化后的单位，用于防止不同单位原始数值直接连线。 */
  unit?: string;
}

export type TrendAlertKind =
  | 'rising_toward_limit'
  | 'falling_toward_limit'
  | 'stable';

export interface TrendResult {
  trendAlert: TrendAlertKind;
  summary: string;
}

const STABLE: TrendResult = { trendAlert: 'stable', summary: '' };

/** 跨院纵贯序列：按 canonicalId 归一后按日期升序排列；单位无法安全换算的点不入序列。 */
export function collectSeries(
  labs: LabRecord[],
  canonicalId: string,
): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const record of labs) {
    for (const item of record.items) {
      if (item.value == null) continue;
      const ref = resolveLabRef(item);
      if (ref?.canonicalId !== canonicalId) continue;
      const normalized = normalizeLabMeasurement(
        { unit: item.unit, value: item.value },
        ref,
      );
      if (normalized.uncertain) continue;
      points.push({
        date: record.testDate,
        value: normalized.value,
        hospital: record.hospital,
        unit: normalized.unit,
      });
    }
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

/** 序列单位一致性校验：存在多种无法统一的单位时禁止连线计算趋势。 */
function hasMixedUnits(points: SeriesPoint[]): boolean {
  const units = new Set(
    points
      .map((point) => (point.unit ? normalizeUnit(point.unit) : ''))
      .filter((unit) => unit !== ''),
  );
  return units.size > 1;
}

/**
 * 确定性趋势判断：
 * - 最近 ≥3 点严格递增，且最新值进入上限 10% 区间（>= high*0.9），
 *   或累计升幅 >= 参考跨度 25% → rising_toward_limit（即使最新值仍在正常范围内）。
 * - 对称规则判定 falling_toward_limit。
 * - P0-01：若输入序列仍混有不同单位（未归一），直接返回 stable，绝不跨单位连线。
 */
export function analyzeTrend(
  points: SeriesPoint[],
  range?: { low?: number; high?: number },
  meta?: { label?: string; unit?: string },
): TrendResult {
  if (points.length < 3) return STABLE;
  if (hasMixedUnits(points)) return STABLE;

  /** 文案带标准指标名（缩写）、完整数值序列与单位；多医院来源标注「跨院」。 */
  const describeRun = (
    run: number,
    direction: '上升' | '下降',
    nearLimit: boolean,
  ): string => {
    const runPoints = points.slice(-run);
    const chain = runPoints.map((point) => point.value).join(' → ');
    const unit = meta?.unit ? ` ${meta.unit}` : '';
    const cross =
      new Set(runPoints.map((point) => point.hospital)).size > 1 ? '跨院' : '';
    const prefix = meta?.label ? `${meta.label}：` : '';
    const tail = nearLimit
      ? `已接近参考${direction === '上升' ? '上' : '下'}限`
      : direction === '上升'
        ? '升幅明显'
        : '降幅明显';
    return `${prefix}最近 ${run} 次${cross}检测持续${direction}（${chain}${unit}），${tail}，建议复诊时咨询医生。`;
  };

  let riseRun = 1;
  for (
    let i = points.length - 1;
    i > 0 && points[i].value > points[i - 1].value;
    i -= 1
  ) {
    riseRun += 1;
  }

  let fallRun = 1;
  for (
    let i = points.length - 1;
    i > 0 && points[i].value < points[i - 1].value;
    i -= 1
  ) {
    fallRun += 1;
  }

  const latest = points[points.length - 1].value;
  const span =
    range?.high != null && range?.low != null ? range.high - range.low : null;

  if (riseRun >= 3) {
    const first = points[points.length - riseRun].value;
    const nearLimit = range?.high != null && latest >= range.high * 0.9;
    const riseExceeds =
      span != null && span > 0 && latest - first >= span * 0.25;
    if (nearLimit || riseExceeds) {
      return {
        trendAlert: 'rising_toward_limit',
        summary: describeRun(riseRun, '上升', nearLimit),
      };
    }
  }

  if (fallRun >= 3) {
    const first = points[points.length - fallRun].value;
    const nearLimit = range?.low != null && latest <= range.low * 1.1;
    const dropExceeds =
      span != null && span > 0 && first - latest >= span * 0.25;
    if (nearLimit || dropExceeds) {
      return {
        trendAlert: 'falling_toward_limit',
        summary: describeRun(fallRun, '下降', nearLimit),
      };
    }
  }

  return STABLE;
}

/** 汇总全部归一化指标的纵贯趋势（BMI 不参与），供 DeterministicSnapshot 使用。 */
export function buildTrendAlerts(
  labs: LabRecord[],
  gender: Gender,
  age: number,
): DeterministicSnapshot['trendAlerts'] {
  const groups = new Map<string, SeriesPoint[]>();
  for (const record of labs) {
    for (const item of record.items) {
      if (item.value == null) continue;
      const ref = resolveLabRef(item);
      if (!ref || ref.isBmi) continue;
      const normalized = normalizeLabMeasurement(
        { unit: item.unit, value: item.value },
        ref,
      );
      // P0-01：单位不匹配且无法安全换算 → 不纳入趋势，避免把不同单位数值连线。
      if (normalized.uncertain) continue;
      const points = groups.get(ref.canonicalId) ?? [];
      points.push({
        date: record.testDate,
        value: normalized.value,
        hospital: record.hospital,
        unit: normalized.unit,
      });
      groups.set(ref.canonicalId, points);
    }
  }

  const alerts: DeterministicSnapshot['trendAlerts'] = [];
  for (const [canonicalId, points] of [...groups.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (points.length < 2) continue;
    const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
    const ref = getLabRefById(canonicalId);
    if (!ref) continue;
    const range = pickRange(ref, gender, age);
    const result = analyzeTrend(sorted, range, {
      label: `${ref.standardName}（${ref.canonicalId}）`,
      unit: ref.unit,
    });
    alerts.push({
      canonicalId,
      standardName: ref.standardName,
      points: sorted,
      trendAlert: result.trendAlert,
      summary: result.summary,
    });
  }
  return alerts;
}
