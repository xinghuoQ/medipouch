import { db } from '../db/dexieDb';
import type {
  LabRecord,
  MedicationRecord,
  MemberPouch,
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

/**
 * 幂等播种：通过 appSettings.seedVersion 防重复；固定主键 bulkPut 保证重复执行不产生副本。
 */
export async function seedDemoData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.members, db.visits, db.labRecords, db.medications, db.vitals, db.appSettings],
    async () => {
      // 旧演示数据迁移：宝宝档案袋奶黄 → 天空蓝（与爸爸暖杏拉开区分）
      const baby = await db.members.get('m_baby');
      if (baby?.isDemo && baby.themeColor === 'yellow') {
        await db.members.update('m_baby', { themeColor: 'sky' });
      }

      const current = await db.appSettings.get('seedVersion');
      if (current?.value === SEED_VERSION) return;

      await db.members.bulkPut(demoMembers);
      await db.visits.bulkPut(demoVisits);
      await db.labRecords.bulkPut(demoLabRecords);
      await db.medications.bulkPut(demoMedications);
      await db.vitals.bulkPut(demoVitals);
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}
