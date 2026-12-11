import type {
  DeterministicSnapshot,
  LabRecord,
  MedicationRecord,
  MemberPouch,
  SymptomRecord,
} from '../types';
import { evaluateLabItem } from './labEvaluator';
import { buildTrendAlerts } from './trendAnalyzer';
import {
  checkActiveMedications,
  collectDietaryWarnings,
} from './cdssChecker';

export interface MedStats {
  regular: MedicationRecord[];
  prn: MedicationRecord[];
  adherence: number | null;
  pendingToday: number;
  takenToday: number;
}

function lastSevenDates(now: Date): string[] {
  const dates: string[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    dates.push(`${date.getFullYear()}-${month}-${day}`);
  }
  return dates;
}

/** 近 7 天服药统计：仅计入每日定时药（PRN 排除），且日期不早于 startDate。 */
export function computeMedStats(
  meds: MedicationRecord[],
  now: Date = new Date(),
): MedStats {
  const regular = meds.filter(
    (med) => med.isActive && med.scheduleType === 'regular',
  );
  const prn = meds.filter((med) => med.isActive && med.scheduleType === 'prn');
  const dates = lastSevenDates(now);
  const today = dates[dates.length - 1];

  let expected = 0;
  let taken = 0;
  let pendingToday = 0;
  let takenToday = 0;

  for (const med of regular) {
    const slots = med.timeSlots.length > 0 ? med.timeSlots : ['daily'];
    for (const date of dates) {
      if (date < med.startDate) continue;
      for (const slot of slots) {
        expected += 1;
        const hasLog = med.checkInLogs.some(
          (log) => log.date === date && log.slot === slot,
        );
        if (hasLog) taken += 1;
        if (date === today) {
          if (hasLog) takenToday += 1;
          else pendingToday += 1;
        }
      }
    }
  }

  return {
    regular,
    prn,
    adherence: expected > 0 ? Math.round((taken / expected) * 100) : null,
    pendingToday,
    takenToday,
  };
}

/**
 * 聚合三层确定性规则为 DeterministicSnapshot（单一事实来源）。
 * UI 徽章与 LLM 上下文均消费此快照，LLM 不参与任何判定计算。
 */
export function buildDeterministicSnapshot(
  member: MemberPouch,
  labs: LabRecord[],
  meds: MedicationRecord[],
  now: Date = new Date(),
  symptoms: SymptomRecord[] = [],
): DeterministicSnapshot {
  const age = now.getFullYear() - member.birthYear;

  const labEvaluations: DeterministicSnapshot['labEvaluations'] = [];
  const sortedLabs = [...labs].sort((a, b) =>
    a.testDate.localeCompare(b.testDate),
  );
  for (const record of sortedLabs) {
    for (const item of record.items) {
      if (item.value == null) continue;
      const evaluated = evaluateLabItem(item, member.gender, age);
      labEvaluations.push({
        testDate: record.testDate,
        hospital: record.hospital,
        rawName: evaluated.rawName,
        canonicalId: evaluated.canonicalId,
        standardName: evaluated.standardName,
        value: item.value,
        unit: evaluated.unit,
        refRangeText: evaluated.refRangeText,
        status: evaluated.status,
      });
    }
  }

  const stats = computeMedStats(meds, now);

  const sevenDaysAgo = now.getTime() - 7 * 86400000;
  const recentSymptoms = symptoms
    .filter((symptom) => {
      const time = Date.parse(symptom.recordedAt);
      return Number.isFinite(time) && time >= sevenDaysAgo && time <= now.getTime();
    })
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .map((symptom) => ({
      recordedAt: symptom.recordedAt,
      symptomName: symptom.symptomName,
      severity: symptom.severity,
      temperature: symptom.temperature,
      trigger: symptom.trigger,
      note: symptom.note,
    }));

  return {
    generatedAt: now.toISOString(),
    member: {
      id: member.id,
      name: member.name,
      gender: member.gender,
      age,
      allergies: member.allergies,
      chronicConditions: member.chronicConditions,
      surgeries: member.surgeries ?? [],
      transfusions: member.transfusions ?? [],
    },
    labEvaluations,
    trendAlerts: buildTrendAlerts(labs, member.gender, age),
    activeMedications: meds.filter((med) => med.isActive),
    medicationSafetyAlerts: checkActiveMedications(meds, member.allergies),
    adherence7dPercent: stats.adherence,
    dietaryWarnings: collectDietaryWarnings(meds),
    recentSymptoms,
  };
}