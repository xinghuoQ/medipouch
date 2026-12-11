import { db } from '../db/dexieDb';
import type {
  FeverMedLog,
  LabRecord,
  MedicationRecord,
  MemberPouch,
  SymptomRecord,
  VaccineRecord,
  VisitRecord,
  VitalRecord,
} from '../types';

const SEED_VERSION = 'm1-v1';

/** SHA-256("1234") —— 演示用 PIN 哈希 */
export const DEMO_PIN_HASH =
  '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4';

const demoMembers: MemberPouch[] = [
  {
    id: 'm_dad',
    name: '爸爸',
    relation: '父亲',
    gender: 'male',
    birthYear: 1964,
    bloodType: 'A',
    themeColor: 'amber',
    allergies: [],
    chronicConditions: ['高血压', '2型糖尿病'],
    emergencyContact: { name: '妈妈', phone: '13800000001' },
    isDemo: true,
    surgeries: ['2019年 腹腔镜胆囊切除术'],
    transfusions: ['无输血史'],
  },
  {
    id: 'm_mom',
    name: '妈妈',
    relation: '母亲',
    gender: 'female',
    birthYear: 1967,
    bloodType: 'B',
    themeColor: 'mint',
    allergies: [],
    chronicConditions: ['血脂偏高'],
    emergencyContact: { name: '爸爸', phone: '13800000002' },
    isDemo: true,
    surgeries: [],
    transfusions: [],
  },
  {
    id: 'm_baby',
    name: '宝宝',
    relation: '女儿',
    gender: 'female',
    birthYear: 2020,
    bloodType: 'O',
    themeColor: 'sky',
    allergies: ['青霉素类'],
    chronicConditions: [],
    emergencyContact: { name: '妈妈', phone: '13800000001' },
    isDemo: true,
    surgeries: ['无手术史'],
    transfusions: ['无输血史'],
  },
  {
    id: 'm_me',
    name: '我',
    relation: '本人',
    gender: 'male',
    birthYear: 2004,
    bloodType: 'A',
    themeColor: 'slate',
    allergies: [],
    chronicConditions: [],
    emergencyContact: { name: '爸爸', phone: '13800000002' },
    pinHash: DEMO_PIN_HASH,
    isDemo: true,
    surgeries: [],
    transfusions: [],
  },
];

function checkInLogs(
  slots: string[],
  dates: string[],
): { date: string; slot: string; takenAt: string }[] {
  return dates.flatMap((date) =>
    slots.map((slot) => ({
      date,
      slot,
      takenAt: `${date}T${slot === 'morning' ? '07:40' : '19:10'}:00+08:00`,
    })),
  );
}

const recentDates = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-09', '2026-12-10'];

const demoMedications: MedicationRecord[] = [
  {
    id: 'med_dad_amlodipine',
    memberId: 'm_dad',
    brandName: '络活喜',
    genericName: '苯磺酸氨氯地平片',
    activeIngredients: ['氨氯地平'],
    dosage: '5mg 每次1片',
    frequency: '每日1次 早餐后',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2024-01-10',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDates),
  },
  {
    id: 'med_dad_metformin',
    memberId: 'm_dad',
    brandName: '格华止',
    genericName: '盐酸二甲双胍片',
    activeIngredients: ['二甲双胍'],
    dosage: '0.5g 每次1片',
    frequency: '每日2次 早晚餐后',
    scheduleType: 'regular',
    timeSlots: ['morning', 'evening'],
    startDate: '2024-01-10',
    isActive: true,
    checkInLogs: checkInLogs(['morning', 'evening'], recentDates.slice(0, 5)),
  },
  {
    id: 'med_dad_atorvastatin',
    memberId: 'm_dad',
    brandName: '立普妥',
    genericName: '阿托伐他汀钙片',
    activeIngredients: ['阿托伐他汀'],
    dosage: '20mg 每次1片',
    frequency: '每日1次 晚间',
    scheduleType: 'regular',
    timeSlots: ['bedtime'],
    startDate: '2026-10-01',
    isActive: true,
    checkInLogs: checkInLogs(['bedtime'], recentDates),
  },
  {
    id: 'med_baby_ibuprofen',
    memberId: 'm_baby',
    brandName: '美林',
    genericName: '布洛芬混悬液',
    activeIngredients: ['布洛芬'],
    dosage: '5ml 每次',
    frequency: '发热时每6-8小时一次，24小时不超过4次',
    scheduleType: 'prn',
    timeSlots: [],
    startDate: '2026-11-28',
    isActive: true,
    checkInLogs: [],
  },
];

const demoVisits: VisitRecord[] = [
  {
    id: 'v_dad_1',
    memberId: 'm_dad',
    visitDate: '2026-05-20',
    hospital: '市第二人民医院',
    department: '心内科',
    chiefComplaint: '血压控制复诊，偶有晨起头胀',
    presentIllness:
      '高血压病史8年，长期口服络活喜5mg每日1次；近3个月家庭血压多在135-145/85-92mmHg。2型糖尿病口服二甲双胍。',
    diagnosis: '原发性高血压2级；2型糖尿病',
    doctorAdvice:
      '继续络活喜5mg每日1次、二甲双胍0.5g每日2次；限盐每日少于5g；3个月复查空腹血糖、糖化血红蛋白及肾功能。',
    attachments: [],
    linkedLabIds: ['l_dad_glu_2'],
    linkedMedIds: ['med_dad_amlodipine', 'med_dad_metformin'],
  },
  {
    id: 'v_dad_2',
    memberId: 'm_dad',
    visitDate: '2026-09-25',
    hospital: '市第一人民医院',
    department: '心内科',
    chiefComplaint: '血糖复诊，无明显口渴多饮',
    presentIllness:
      '空腹血糖较前轻度上升，家庭血压约138/86mmHg，无明显低血糖发作。',
    diagnosis: '2型糖尿病；原发性高血压',
    doctorAdvice: '维持原方案，加强餐后活动，3个月后复查空腹血糖与糖化血红蛋白。',
    attachments: [],
    linkedLabIds: ['l_dad_glu_1', 'l_dad_glu_3'],
    linkedMedIds: ['med_dad_amlodipine', 'med_dad_metformin'],
  },
  {
    id: 'v_baby_1',
    memberId: 'm_baby',
    visitDate: '2026-11-28',
    hospital: '市儿童医院',
    department: '儿科',
    chiefComplaint: '发热1天，最高体温38.9℃',
    presentIllness:
      '1天前出现发热，伴轻微流涕，无皮疹、无抽搐，精神尚可，进食稍减少。既往青霉素类过敏。',
    diagnosis: '急性上呼吸道感染',
    doctorAdvice:
      '对症退热，按体重使用布洛芬混悬液；多饮水；若持续高热超过48小时或精神差及时复诊。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: ['med_baby_ibuprofen'],
  },
];

const demoLabRecords: LabRecord[] = [
  {
    id: 'l_dad_glu_1',
    memberId: 'm_dad',
    testDate: '2026-01-15',
    hospital: '市第一人民医院',
    title: '生化检查',
    items: [{ rawName: '空腹血糖', value: 5.6, unit: 'mmol/L' }],
    isDemo: true,
  },
  {
    id: 'l_dad_glu_2',
    memberId: 'm_dad',
    testDate: '2026-05-20',
    hospital: '市第二人民医院',
    title: '生化检查',
    items: [{ rawName: 'GLU', value: 5.9, unit: 'mmol/L' }],
    isDemo: true,
  },
  {
    id: 'l_dad_glu_3',
    memberId: 'm_dad',
    testDate: '2026-09-25',
    hospital: '市第一人民医院',
    title: '生化检查',
    items: [{ rawName: 'FBG', value: 6.08, unit: 'mmol/L' }],
    isDemo: true,
  },
  {
    id: 'l_mom_1',
    memberId: 'm_mom',
    testDate: '2025-06-12',
    hospital: '市体检中心',
    title: '年度体检',
    items: [
      { rawName: '总胆固醇', value: 5.8, unit: 'mmol/L' },
      { rawName: '血红蛋白', value: 128, unit: 'g/L' },
      { rawName: '空腹血糖', value: 5.1, unit: 'mmol/L' },
    ],
    isDemo: true,
  },
  {
    id: 'l_mom_2',
    memberId: 'm_mom',
    testDate: '2026-06-18',
    hospital: '市体检中心',
    title: '年度体检',
    items: [
      { rawName: 'TC', value: 5.6, unit: 'mmol/L' },
      { rawName: 'HGB', value: 131, unit: 'g/L' },
      { rawName: 'GLU', value: 5.2, unit: 'mmol/L' },
    ],
    isDemo: true,
  },
];

const demoVitals: VitalRecord[] = [
  {
    id: 'vital_dad_bp_1',
    memberId: 'm_dad',
    measuredAt: '2026-09-25T08:10:00+08:00',
    type: 'bp',
    value1: 145,
    value2: 92,
  },
  {
    id: 'vital_dad_bp_2',
    memberId: 'm_dad',
    measuredAt: '2026-12-08T07:50:00+08:00',
    type: 'bp',
    value1: 138,
    value2: 86,
  },
  {
    id: 'vital_baby_weight',
    memberId: 'm_baby',
    measuredAt: '2026-11-28T10:20:00+08:00',
    type: 'weight',
    value1: 21,
  },
];

const DATA_TABLES = [
  db.members,
  db.visits,
  db.labRecords,
  db.medications,
  db.vitals,
  db.symptoms,
  db.vaccines,
  db.feverMedLogs,
] as const;

function localDateStr(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function daysFromNow(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * V3 幂等增强（每次启动在事务内运行）：
 * - 全员无损补默认 surgeries/transfusions；
 * - 仅在演示成员且字段为空时写入演示手术/输血史与他汀用药；
 * - 固定 id 写入宝宝疫苗/症状/退烧日志/生长曲线，已存在则不覆盖用户编辑；
 * - 仅对 note='演示样例' 的过期演示记录重锚时间，保证冷却倒计时可见。
 */
async function enrichV3Data(): Promise<void> {
  await db.members.toCollection().modify((member) => {
    member.surgeries ??= [];
    member.transfusions ??= [];
  });

  const dad = await db.members.get('m_dad');
  if (dad?.isDemo) {
    if (!dad.surgeries?.length) {
      await db.members.update('m_dad', {
        surgeries: ['2019年 腹腔镜胆囊切除术'],
        transfusions: ['无输血史'],
      });
    }
    if (!(await db.medications.get('med_dad_atorvastatin'))) {
      const statin = demoMedications.find((m) => m.id === 'med_dad_atorvastatin');
      if (statin) await db.medications.put(statin);
    }
  }

  const baby = await db.members.get('m_baby');
  if (!baby?.isDemo) return;
  if (!baby.surgeries?.length) {
    await db.members.update('m_baby', {
      surgeries: ['无手术史'],
      transfusions: ['无输血史'],
    });
  }

  const today = localDateStr(new Date());
  const dueIn7 = localDateStr(daysFromNow(7));
  const vaccineSeeds: VaccineRecord[] = [
    {
      id: 'vac_baby_mmr',
      memberId: 'm_baby',
      vaccineName: '麻腮风疫苗',
      doseLabel: '第2剂',
      dueDate: '2021-09-15',
      completedDate: '2021-09-15',
      status: 'done',
    },
    {
      id: 'vac_baby_dtap',
      memberId: 'm_baby',
      vaccineName: '百白破疫苗',
      doseLabel: '第4剂',
      dueDate: '2022-03-10',
      completedDate: '2022-03-10',
      status: 'done',
    },
    {
      id: 'vac_baby_dt',
      memberId: 'm_baby',
      vaccineName: '白破疫苗',
      doseLabel: '第1剂',
      dueDate: dueIn7,
      status: 'upcoming',
    },
  ];
  for (const seed of vaccineSeeds) {
    const existing = await db.vaccines.get(seed.id);
    if (!existing) {
      await db.vaccines.put(seed);
    } else if (existing.status === 'upcoming' && existing.dueDate < today) {
      await db.vaccines.update(seed.id, { dueDate: dueIn7 });
    }
  }

  const now = Date.now();
  const symptomId = 'sym_baby_fever';
  const existingSymptom = await db.symptoms.get(symptomId);
  if (!existingSymptom) {
    await db.symptoms.put({
      id: symptomId,
      memberId: 'm_baby',
      recordedAt: new Date(now - 3 * HOUR_MS).toISOString(),
      symptomName: '发热',
      severity: 6,
      temperature: 38.6,
      trigger: '受凉',
      note: '演示样例',
    });
  } else if (
    existingSymptom.note === '演示样例' &&
    now - Date.parse(existingSymptom.recordedAt) > 5 * 24 * HOUR_MS
  ) {
    await db.symptoms.update(symptomId, {
      recordedAt: new Date(now - 3 * HOUR_MS).toISOString(),
    });
  }

  const feverLogId = 'fml_baby_ibu';
  const existingLog = await db.feverMedLogs.get(feverLogId);
  if (!existingLog) {
    await db.feverMedLogs.put({
      id: feverLogId,
      memberId: 'm_baby',
      medClass: 'ibuprofen',
      medName: '美林（布洛芬混悬液）',
      takenAt: new Date(now - 2 * HOUR_MS).toISOString(),
      note: '演示样例',
    });
  } else if (
    existingLog.note === '演示样例' &&
    now - Date.parse(existingLog.takenAt) > 4 * HOUR_MS
  ) {
    await db.feverMedLogs.update(feverLogId, {
      takenAt: new Date(now - 2 * HOUR_MS).toISOString(),
    });
  }

  const growthPoints: [number, number, number][] = [
    [-180, 112, 19.5],
    [-90, 115, 20.4],
    [-2, 118, 21.2],
  ];
  for (let i = 0; i < growthPoints.length; i += 1) {
    const [offsetDays, height, weight] = growthPoints[i];
    const measuredAt = `${localDateStr(daysFromNow(offsetDays))}T09:00:00+08:00`;
    const heightId = `vital_baby_growth_${i + 1}_h`;
    const weightId = `vital_baby_growth_${i + 1}_w`;
    if (!(await db.vitals.get(heightId))) {
      await db.vitals.put({
        id: heightId,
        memberId: 'm_baby',
        measuredAt,
        type: 'height',
        value1: height,
      });
    }
    if (!(await db.vitals.get(weightId))) {
      await db.vitals.put({
        id: weightId,
        memberId: 'm_baby',
        measuredAt,
        type: 'weight',
        value1: weight,
      });
    }
  }
}

/** 清空全部档案数据（保留 BYOK 等设置），并阻止下次启动自动初始化。 */
export async function clearAllData(): Promise<void> {
  await db.transaction(
    'rw',
    [...DATA_TABLES, db.appSettings],
    async () => {
      for (const table of DATA_TABLES) await table.clear();
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}

/** 恢复默认一家四口档案：先清空现有数据，再重新播种。 */
export async function resetToDefaultData(): Promise<void> {
  await db.transaction(
    'rw',
    [...DATA_TABLES, db.appSettings],
    async () => {
      for (const table of DATA_TABLES) await table.clear();
      await db.members.bulkPut(demoMembers);
      await db.visits.bulkPut(demoVisits);
      await db.labRecords.bulkPut(demoLabRecords);
      await db.medications.bulkPut(demoMedications);
      await db.vitals.bulkPut(demoVitals);
      await enrichV3Data();
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}

/**
 * 幂等播种：通过 appSettings.seedVersion 防重复；固定主键 bulkPut 保证重复执行不产生副本。
 * V3 增强每次启动都执行（幂等、不覆盖用户编辑），保证旧库升级后新表有数据。
 */
export async function seedDemoData(): Promise<void> {
  await db.transaction(
    'rw',
    [...DATA_TABLES, db.appSettings],
    async () => {
      // 旧演示数据迁移：宝宝档案袋奶黄 → 天空蓝（与爸爸暖杏拉开区分）
      const baby = await db.members.get('m_baby');
      if (baby?.isDemo && baby.themeColor === 'yellow') {
        await db.members.update('m_baby', { themeColor: 'sky' });
      }

      await enrichV3Data();

      const current = await db.appSettings.get('seedVersion');
      if (current?.value === SEED_VERSION) return;

      await db.members.bulkPut(demoMembers);
      await db.visits.bulkPut(demoVisits);
      await db.labRecords.bulkPut(demoLabRecords);
      await db.medications.bulkPut(demoMedications);
      await db.vitals.bulkPut(demoVitals);
      await enrichV3Data();
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}
