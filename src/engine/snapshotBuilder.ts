import type {
  AntipyreticGuardStatus,
  DeterministicSnapshot,
  DietaryWarningItem,
  FeverMedLog,
  FollowUpPhoto,
  FollowUpScene,
  LabRecord,
  MedicationRecord,
  MemberPouch,
  SafetyAlert,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
} from '../types';
import { evaluateLabItem } from './labEvaluator';
import { buildTrendAlerts } from './trendAnalyzer';
import { evaluateAntipyreticGuard } from './pediatricGuard';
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

/* ================= P0-3：频次文本 → 打卡时段 ================= */

const CN_DOSE_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
};

/** 解析「每日 N 次」（支持阿拉伯数字与一/二/两/三/四）；无法解析返回 null，超过 4 按 4。 */
export function parseDailyDoses(frequency: string): number | null {
  const match = frequency.match(/每[日天]\s*([0-9]+|[一二两三四])\s*次/);
  if (!match) return null;
  const raw = match[1];
  const doses = /^[0-9]+$/.test(raw) ? Number(raw) : (CN_DOSE_NUM[raw] ?? 0);
  if (!Number.isFinite(doses) || doses <= 0) return null;
  return Math.min(doses, 4);
}

/** 每日 N 次的规范时段：1=早；2=早+晚；3=早+午+晚；4=早+午+晚+睡前。 */
export function slotsForDailyDoses(
  doses: number,
): MedicationRecord['timeSlots'] {
  if (doses >= 4) return ['morning', 'noon', 'evening', 'bedtime'];
  if (doses === 3) return ['morning', 'noon', 'evening'];
  if (doses === 2) return ['morning', 'evening'];
  return ['morning'];
}

/** 保存/改频次时的时段决议：PRN 无时段；频次可解析优先，否则用手选（空则默认早上）。 */
export function resolveTimeSlots(
  frequency: string,
  scheduleType: 'regular' | 'prn',
  selected: MedicationRecord['timeSlots'],
): MedicationRecord['timeSlots'] {
  if (scheduleType === 'prn') return [];
  const doses = parseDailyDoses(frequency);
  if (doses != null) return slotsForDailyDoses(doses);
  return selected.length > 0 ? [...selected] : ['morning'];
}

/** 存量迁移：仅当频次可解析为每日 N 次且现有定时时段数 < N 时补齐；幂等（时段数已足则不动）。 */
export function migrateMedSlots(
  med: Pick<MedicationRecord, 'scheduleType' | 'frequency' | 'timeSlots'>,
): MedicationRecord['timeSlots'] | null {
  if (med.scheduleType !== 'regular') return null;
  const doses = parseDailyDoses(med.frequency);
  if (doses == null || doses <= med.timeSlots.length) return null;
  return slotsForDailyDoses(doses);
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
        value: evaluated.value ?? item.value,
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
    dietaryWarnings: collectDietaryWarnings(meds, age),
    recentSymptoms,
  };
}

/* ================= V4-M2：8 模块《复诊病情摘要》确定性 payload ================= */

/** 检验判读三态口径：绝不允许把「无记录」说成「结果正常」。 */
export type LabInterpretationState = 'no_records' | 'no_reference' | 'in_range';

export const LAB_INTERPRETATION_TEXT: Record<LabInterpretationState, string> = {
  no_records: '暂无检验记录',
  no_reference: '已有检验记录（暂无可自动判读的参考区间，请以原报告为准）',
  in_range: '近期检验未见超出参考范围的指标',
};

/**
 * 统一检验判读口径：
 * - 零记录 → 暂无检验记录（绝不写「未见异常」）；
 * - 有记录但全部无法自动判读（无有效参考区间）→ 已有检验记录（暂无可自动判读的参考区间…）；
 * - 有可判读记录 → 近期检验未见超出参考范围的指标。
 */
export function judgeLabInterpretation(
  labs: LabRecord[],
  evaluations: DeterministicSnapshot['labEvaluations'],
): LabInterpretationState {
  if (labs.length === 0) return 'no_records';
  const judgeable = evaluations.filter(
    (item) => item.status === 'normal' || item.status === 'high' || item.status === 'low' || item.status === 'red_flag',
  );
  if (judgeable.length === 0) return 'no_reference';
  return 'in_range';
}

export const FOLLOW_UP_APPEAL_OPTIONS = [
  '评估当前疗效',
  '咨询能否减停药',
  '疑似药物不良反应',
  '开具慢病续方',
  '复查异常指标',
] as const;

export interface FollowUpTimelineNode {
  key: string;
  label: string;
  date: string | null;
  detail: string;
}

export interface FollowUpTreatmentItem {
  id: string;
  brandName: string;
  genericName: string;
  dosage: string;
  frequency: string;
  scheduleType: 'regular' | 'prn';
  startDate: string;
  course?: string;
  efficacyNote?: string;
}

export interface FollowUpSummaryPayload {
  scene: FollowUpScene;
  generatedAt: string;
  member: DeterministicSnapshot['member'] & {
    relation: string;
    bloodType?: string;
  };
  /** 自动生成的主诉（近 7 天症状聚合） */
  chiefComplaintAuto: string;
  /** 实际展示主诉：患者快捷编辑优先，否则用自动文案 */
  chiefComplaint: string;
  /** V4.5-M3：场景专属首屏摘要（模块 02 置顶高亮带） */
  sceneHeadline: string;
  timeline: FollowUpTimelineNode[];
  abnormalLabs: DeterministicSnapshot['labEvaluations'];
  /** 检验判读三态（无记录 / 无参考区间 / 均在参考范围内） */
  labInterpretation: LabInterpretationState;
  trendAlerts: DeterministicSnapshot['trendAlerts'];
  feverCurve: { recordedAt: string; temperature: number }[];
  antipyreticStatus: AntipyreticGuardStatus[];
  nextVaccine: {
    vaccineName: string;
    doseLabel: string;
    dueDate: string;
    daysLeft: number;
  } | null;
  treatments: FollowUpTreatmentItem[];
  photos: FollowUpPhoto[];
  hasPhotos: boolean;
  triggers: string[];
  dietaryWarnings: DietaryWarningItem[];
  safetyAlerts: SafetyAlert[];
  careNotes: string[];
  appealOptions: string[];
  adherence7dPercent: number | null;
}

/** 默认复诊场景：<14 岁儿科，否则通用/慢病。皮肤科由用户手动切换。 */
export function resolveDefaultScene(age: number): FollowUpScene {
  return age < 14 ? 'pediatric' : 'general';
}

function toDateOnly(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * 8 模块《复诊病情摘要》单一事实来源：全部字段由本地 IndexedDB 记录
 * 经确定性规则计算，LLM 不参与任何临床条目生成。
 */
export function buildFollowUpSummary(
  member: MemberPouch,
  labs: LabRecord[],
  meds: MedicationRecord[],
  visits: VisitRecord[],
  options: {
    now?: Date;
    symptoms?: SymptomRecord[];
    scene?: FollowUpScene;
    photos?: FollowUpPhoto[];
    feverLogs?: FeverMedLog[];
    vaccines?: VaccineRecord[];
    chiefComplaintOverride?: string;
  } = {},
): FollowUpSummaryPayload {
  const now = options.now ?? new Date();
  const age = now.getFullYear() - member.birthYear;
  const scene = options.scene ?? resolveDefaultScene(age);
  const snapshot = buildDeterministicSnapshot(
    member,
    labs,
    meds,
    now,
    options.symptoms ?? [],
  );

  // 02 主诉：近 7 天症状 → 核心症状 + 程度 + 持续天数 + 峰值体温
  const recent = snapshot.recentSymptoms;
  let chiefComplaintAuto = '近 7 天无新增症状记录';
  if (recent.length > 0) {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (const symptom of recent) {
      if (seen.has(symptom.symptomName)) continue;
      seen.add(symptom.symptomName);
      const sameName = recent.filter(
        (item) => item.symptomName === symptom.symptomName,
      );
      const earliest = Math.min(
        ...sameName.map((item) => Date.parse(item.recordedAt)),
      );
      const days = Math.max(
        1,
        Math.ceil((now.getTime() - earliest) / 86400000),
      );
      const temps = sameName
        .map((item) => item.temperature)
        .filter((value): value is number => value != null);
      const peak = temps.length > 0 ? Math.max(...temps) : null;
      parts.push(
        `${symptom.symptomName}（程度 ${symptom.severity}/10，约 ${days} 天${
          peak != null ? `，最高体温 ${peak}℃` : ''
        }）`,
      );
      if (parts.length >= 2) break;
    }
    chiefComplaintAuto = parts.join('；');
  }
  const override = options.chiefComplaintOverride?.trim();
  const chiefComplaint = override || chiefComplaintAuto;

  // 03 病程时间轴：初诊/发病 → 确诊 → 治疗 → 随访/调药 → 本次复诊
  const sortedVisits = [...visits].sort((a, b) =>
    a.visitDate.localeCompare(b.visitDate),
  );
  const firstVisit = sortedVisits[0] ?? null;
  const diagnosedVisit =
    sortedVisits.find((visit) => visit.diagnosis.trim().length > 0) ?? null;
  const lastVisit =
    sortedVisits.length >= 2 ? sortedVisits[sortedVisits.length - 1] : null;
  const medStartDates = snapshot.activeMedications
    .map((med) => med.startDate)
    .filter(Boolean)
    .sort();
  const timelineNodes: FollowUpTimelineNode[] = [
    {
      key: 'onset',
      label: '初诊/发病',
      date: firstVisit?.visitDate ?? null,
      detail: firstVisit
        ? `${firstVisit.hospital} ${firstVisit.department}`.trim()
        : '未记录',
    },
    {
      key: 'diagnosis',
      label: '确诊',
      date: diagnosedVisit?.visitDate ?? null,
      detail: diagnosedVisit?.diagnosis ?? '未记录',
    },
    {
      key: 'treatment',
      label: '治疗',
      date: medStartDates[0] ?? null,
      detail:
        snapshot.activeMedications.length > 0
          ? `${snapshot.activeMedications.length} 种在服药物`
          : '未记录',
    },
    {
      key: 'follow_up',
      label: '随访/调药',
      date: lastVisit?.visitDate ?? null,
      detail: lastVisit
        ? `${lastVisit.hospital}·${lastVisit.diagnosis || lastVisit.department}`
        : '未记录',
    },
    {
      key: 'current',
      label: '本次复诊',
      date: toDateOnly(now),
      detail: '今天（自动生成）',
    },
  ];
  // V4.5-M3：时间轴严格按 ISO 日期升序（无日期节点靠后，本次复诊恒为末位）
  const currentNode = timelineNodes[timelineNodes.length - 1];
  const restNodes = timelineNodes.slice(0, -1);
  const timeline: FollowUpTimelineNode[] = [
    ...restNodes
      .filter((node) => node.date)
      .sort((a, b) => (a.date as string).localeCompare(b.date as string)),
    ...restNodes.filter((node) => !node.date),
    currentNode,
  ];

  // 04 核心指标：异常检验（同名去重取最新）+ 非稳定趋势
  const seenLab = new Set<string>();
  const abnormalLabs = snapshot.labEvaluations
    .filter(
      (item) =>
        item.status === 'high' ||
        item.status === 'low' ||
        item.status === 'red_flag',
    )
    .sort((a, b) => b.testDate.localeCompare(a.testDate))
    .filter((item) => {
      const key = item.canonicalId ?? item.rawName;
      if (seenLab.has(key)) return false;
      seenLab.add(key);
      return true;
    })
    .slice(0, 4);
  const trendAlerts = snapshot.trendAlerts
    .filter((trend) => trend.trendAlert !== 'stable')
    .slice(0, 3);

  // 04 儿科：体温曲线 + 退烧冷却状态 + 下一针疫苗倒计时
  const feverCurve = recent
    .filter((symptom) => symptom.temperature != null)
    .map((symptom) => ({
      recordedAt: symptom.recordedAt,
      temperature: symptom.temperature as number,
    }))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const feverLogs = options.feverLogs ?? [];
  const antipyreticStatus = (
    ['ibuprofen', 'acetaminophen'] as const
  ).map((medClass) =>
    evaluateAntipyreticGuard(feverLogs, medClass, now.toISOString()),
  );
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const upcomingVaccine = (options.vaccines ?? [])
    .filter((vaccine) => vaccine.status === 'upcoming' && !vaccine.completedDate)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const nextVaccine = upcomingVaccine
    ? {
        vaccineName: upcomingVaccine.vaccineName,
        doseLabel: upcomingVaccine.doseLabel,
        dueDate: upcomingVaccine.dueDate,
        daysLeft: Math.max(
          0,
          Math.ceil(
            (Date.parse(`${upcomingVaccine.dueDate}T00:00:00`) - todayStart) /
              86400000,
          ),
        ),
      }
    : null;

  // 05 治疗记录：在服药物（定时优先），含疗程与疗效反馈
  const treatments: FollowUpTreatmentItem[] = [...snapshot.activeMedications]
    .sort((a, b) => {
      if (a.scheduleType !== b.scheduleType) {
        return a.scheduleType === 'regular' ? -1 : 1;
      }
      return a.startDate.localeCompare(b.startDate);
    })
    .map((med) => ({
      id: med.id,
      brandName: med.brandName,
      genericName: med.genericName,
      dosage: med.dosage,
      frequency: med.frequency,
      scheduleType: med.scheduleType,
      startDate: med.startDate,
      course: med.course,
      efficacyNote: med.efficacyNote,
    }));

  // 06 照片对比
  const photos = [...(options.photos ?? [])].sort((a, b) =>
    a.takenDate.localeCompare(b.takenDate),
  );

  // 07 诱因 + 饮食禁忌 + 护理备注（近期医嘱）
  const triggers = [
    ...new Set(
      recent
        .map((symptom) => symptom.trigger?.trim())
        .filter((trigger): trigger is string => Boolean(trigger)),
    ),
  ];
  const careNotes = [...sortedVisits]
    .reverse()
    .map((visit) => visit.doctorAdvice?.trim())
    .filter((advice): advice is string => Boolean(advice))
    .slice(0, 2);

  // V4.5-M3：场景专属首屏摘要块（模块 02 置顶，切场景立即可见差异）
  let sceneHeadline: string;
  if (scene === 'pediatric') {
    const peak =
      feverCurve.length > 0
        ? Math.max(...feverCurve.map((point) => point.temperature))
        : null;
    const parts = [
      peak != null ? `近 7 天峰值体温 ${peak}℃` : '近 7 天无体温记录',
      ...antipyreticStatus.map(
        (status) =>
          `${status.medClass === 'ibuprofen' ? '布洛芬' : '对乙酰氨基酚'} 24h 已用 ${status.dosesLast24h}/${status.maxDosesPer24h} 次${status.canTakeNow ? '·未触发间隔/次数锁（不代表适合服用）' : '·间隔/次数锁冷却中'}`,
      ),
    ];
    if (nextVaccine) {
      parts.push(`${nextVaccine.daysLeft} 天后接种${nextVaccine.vaccineName}`);
    }
    sceneHeadline = parts.join(' · ');
  } else if (scene === 'dermatology') {
    const skinNames = [...new Set(recent.map((item) => item.symptomName))].slice(0, 3);
    sceneHeadline =
      skinNames.length > 0
        ? `近 7 天皮肤相关症状：${skinNames.join('、')} · 下方身体图标注患处`
        : '暂无皮肤症状日记 · 下方身体图标注患处与皮疹表现';
  } else {
    const labInterpretation = judgeLabInterpretation(
      labs,
      snapshot.labEvaluations,
    );
    sceneHeadline =
      trendAlerts.length > 0
        ? trendAlerts[0].summary
        : abnormalLabs.length > 0
          ? `近期 ${abnormalLabs.length} 项指标异常 · 趋势平稳`
          : labInterpretation === 'no_records'
            ? '暂无检验记录'
            : labInterpretation === 'no_reference'
              ? LAB_INTERPRETATION_TEXT.no_reference
              : '慢病核心指标平稳 · 暂无异常趋势';
  }

  return {
    scene,
    generatedAt: now.toISOString(),
    member: { ...snapshot.member, relation: member.relation, bloodType: member.bloodType },
    chiefComplaintAuto,
    chiefComplaint,
    sceneHeadline,
    timeline,
    abnormalLabs,
    labInterpretation: judgeLabInterpretation(labs, snapshot.labEvaluations),
    trendAlerts,
    feverCurve,
    antipyreticStatus,
    nextVaccine,
    treatments,
    photos,
    hasPhotos: photos.length > 0,
    triggers,
    dietaryWarnings: snapshot.dietaryWarnings,
    safetyAlerts: snapshot.medicationSafetyAlerts,
    careNotes,
    appealOptions: [...FOLLOW_UP_APPEAL_OPTIONS],
    adherence7dPercent: snapshot.adherence7dPercent,
  };
}