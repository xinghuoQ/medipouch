import type {
  AntipyreticGuardStatus,
  FeverMedClass,
  FeverMedLog,
} from '../types';

/** 儿童退烧安全锁规则：只做冷却间隔 + 24h 次数锁，绝不计算剂量。 */
export const ANTIPYRETIC_RULES: Record<
  FeverMedClass,
  { label: string; minIntervalHours: number; maxDosesPer24h: number }
> = {
  ibuprofen: { label: '布洛芬', minIntervalHours: 6, maxDosesPer24h: 4 },
  acetaminophen: { label: '对乙酰氨基酚', minIntervalHours: 4, maxDosesPer24h: 4 },
};

/** 儿科高热红旗清单（权威分诊提示，出现任一项应立即就医）。 */
export const PEDIATRIC_RED_FLAGS: string[] = [
  '<3个月婴儿发热≥38℃',
  '高热惊厥/抽搐',
  '精神萎靡/嗜睡难以唤醒',
  '呼吸急促/三凹征（吸气时胸骨上窝、锁骨上窝、肋间隙凹陷）',
  '皮疹压之不褪色',
  '持续高热超过72小时',
];

const HOUR_MS = 60 * 60 * 1000;

function classTimestamps(
  logs: FeverMedLog[],
  medClass: FeverMedClass,
  now: number,
): number[] {
  return logs
    .filter((log) => log.medClass === medClass)
    .map((log) => Date.parse(log.takenAt))
    .filter((t) => Number.isFinite(t) && t <= now)
    .sort((a, b) => b - a);
}

/**
 * 确定性退烧冷却评估（纯函数）：
 * - 布洛芬最小间隔 6h，对乙酰氨基酚最小间隔 4h，24h 内均最多 4 次；
 * - blockReason 优先 max_24h_reached（更强锁），其次 cooldown；
 * - remainingCooldownMinutes 向上取整，保证倒计时不会提前放行。
 */
export function evaluateAntipyreticGuard(
  logs: FeverMedLog[],
  medClass: FeverMedClass,
  nowIso: string,
): AntipyreticGuardStatus {
  const { minIntervalHours, maxDosesPer24h } = ANTIPYRETIC_RULES[medClass];
  const now = Date.parse(nowIso);
  const times = classTimestamps(logs, medClass, now);

  const lastTakenAt = times.length > 0 ? new Date(times[0]).toISOString() : null;
  const dosesLast24h = times.filter((t) => now - t < 24 * HOUR_MS).length;
  const nextSafeMs =
    times.length > 0 ? times[0] + minIntervalHours * HOUR_MS : null;
  const remainingCooldownMinutes =
    nextSafeMs == null ? 0 : Math.max(0, Math.ceil((nextSafeMs - now) / 60000));

  const blockReason: AntipyreticGuardStatus['blockReason'] =
    dosesLast24h >= maxDosesPer24h
      ? 'max_24h_reached'
      : remainingCooldownMinutes > 0
        ? 'cooldown'
        : null;

  return {
    medClass,
    minIntervalHours,
    maxDosesPer24h,
    dosesLast24h,
    lastTakenAt,
    nextSafeAt: nextSafeMs == null ? null : new Date(nextSafeMs).toISOString(),
    remainingCooldownMinutes,
    canTakeNow: blockReason === null,
    blockReason,
  };
}

/** 24h 次数锁的最早解除时间（第 n-3 旧的窗口内记录满 24h 时）；未达上限返回 null。 */
export function maxLockReleaseAt(
  logs: FeverMedLog[],
  medClass: FeverMedClass,
  nowIso: string,
): string | null {
  const now = Date.parse(nowIso);
  const max = ANTIPYRETIC_RULES[medClass].maxDosesPer24h;
  const inWindow = classTimestamps(logs, medClass, now)
    .filter((t) => now - t < 24 * HOUR_MS)
    .sort((a, b) => a - b);
  if (inWindow.length < max) return null;
  return new Date(inWindow[inWindow.length - max] + 24 * HOUR_MS).toISOString();
}
