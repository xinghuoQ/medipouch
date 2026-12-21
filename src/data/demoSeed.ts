import type { InsertType, Table } from 'dexie';
import { db } from '../db/dexieDb';
import { migrateMedSlots } from '../engine/snapshotBuilder';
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

const SEED_VERSION = 'v4.1';

const demoMembers: MemberPouch[] = [
  {
    id: 'm_grandma',
    name: '奶奶',
    relation: '祖母',
    gender: 'female',
    birthYear: 1948,
    bloodType: 'B',
    themeColor: 'yellow',
    allergies: ['头孢类抗生素'],
    chronicConditions: ['冠心病（支架术后）', '2型糖尿病', '骨质疏松症', '阵发性房颤'],
    emergencyContact: { name: '爸爸', phone: '13800000002' },
    isDemo: true,
    surgeries: [
      '2021年 冠状动脉支架植入术（前降支 1 枚）',
      '2023年 右眼白内障超声乳化联合人工晶体植入术',
    ],
    transfusions: ['2021年 心脏介入围术期备血，未实际输血'],
  },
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
    allergies: ['磺胺类药物'],
    chronicConditions: ['血脂偏高', '甲状腺功能减退'],
    emergencyContact: { name: '爸爸', phone: '13800000002' },
    isDemo: true,
    surgeries: ['2017年 腹腔镜子宫肌瘤剔除术'],
    transfusions: ['无输血史'],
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

/**
 * 演示打卡日期：按「首次初始化当天」动态倒推最近 14 天（不含今天）。
 * skipDaysFromToday 为需跳过的「距今天数」，用于形成真实依从率；
 * 今天永不写入打卡，保证「今日待服」基数与既有断言不受影响。
 */
export function demoCheckInDates(skipDaysFromToday: number[] = []): string[] {
  const base = new Date();
  const dates: string[] = [];
  for (let offset = 14; offset >= 1; offset -= 1) {
    if (skipDaysFromToday.includes(offset)) continue;
    const d = new Date(base);
    d.setDate(base.getDate() - offset);
    dates.push(localDateStr(d));
  }
  return dates;
}

/**
 * 重锚打卡时统一使用的跳过日（offset ≥ 7，均落在近 7 天窗口之外），
 * 保证近 7 天窗口内 6/7 已服 → 依从性约 86%（严禁 0%）。
 */
const REANCHOR_SKIP_DAYS = [8, 11];
const REANCHOR_SKIP_DAYS_ALT = [7, 10, 13];

/**
 * 近 7 天窗口内跳过日（offset ≥ 7，均在窗口之外）。
 */
const recentDates = demoCheckInDates(REANCHOR_SKIP_DAYS);
const recentDatesAlt = demoCheckInDates(REANCHOR_SKIP_DAYS_ALT);

/** 演示播种生成的打卡时间戳格式（固定 +08:00 偏移、无毫秒）。 */
const SEED_LOG_TAKEN_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/;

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
    course: '长期维持',
    efficacyNote: '家庭血压多在 135-142/84-90mmHg，晨起偶有头胀',
    sourceType: 'manual',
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
    course: '长期维持',
    efficacyNote: '空腹血糖 5.6→6.08 缓慢上升，无低血糖发作',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning', 'evening'], recentDatesAlt),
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
    course: '长期维持',
    efficacyNote: '启动调脂治疗，甘油三酯 2.15 偏高，无肌肉酸痛',
    sourceType: 'manual',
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
    course: '按需退热',
    efficacyNote: '服后约1小时体温下降，出汗后需补水',
    sourceType: 'manual',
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

// ---------------------------------------------------------------------------
// V4 富化种子：全部使用 seed-v4-* 固定主键，缺失才写入，绝不覆盖用户记录
// ---------------------------------------------------------------------------

const v4Medications: MedicationRecord[] = [
  // 奶奶：5 种在用药（each with startDate/course/efficacyNote）
  {
    id: 'seed-v4-med-gran-aspirin',
    memberId: 'm_grandma',
    brandName: '拜阿司匹灵',
    genericName: '阿司匹林肠溶片',
    activeIngredients: ['阿司匹林'],
    dosage: '100mg 每次1片',
    frequency: '每日1次',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2021-06-15',
    course: '长期维持（支架术后抗栓）',
    efficacyNote: '支架术后规律抗栓，近3月无胸痛，偶有刷牙牙龈轻度出血',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDates),
  },
  {
    id: 'seed-v4-med-gran-clopidogrel',
    memberId: 'm_grandma',
    brandName: '波立维',
    genericName: '硫酸氢氯吡格雷片',
    activeIngredients: ['氯吡格雷'],
    dosage: '75mg 每次1片',
    frequency: '每日1次',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2021-06-15',
    course: '长期维持（双联抗栓）',
    efficacyNote: '联用耐受良好，无皮下大片瘀斑',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDates),
  },
  {
    id: 'seed-v4-med-gran-rosuvastatin',
    memberId: 'm_grandma',
    brandName: '可定',
    genericName: '瑞舒伐他汀钙片',
    activeIngredients: ['瑞舒伐他汀'],
    dosage: '10mg 每次1片',
    frequency: '每日1次 晚间',
    scheduleType: 'regular',
    timeSlots: ['bedtime'],
    startDate: '2021-07-01',
    course: '长期维持',
    efficacyNote: 'LDL-C 由 3.40 降至 1.72 mmol/L，无肌肉酸痛',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['bedtime'], recentDates),
  },
  {
    id: 'seed-v4-med-gran-metformin',
    memberId: 'm_grandma',
    brandName: '二甲双胍缓释片',
    genericName: '盐酸二甲双胍缓释片',
    activeIngredients: ['二甲双胍'],
    dosage: '500mg 每次1片',
    frequency: '每日2次 早晚餐随餐',
    scheduleType: 'regular',
    timeSlots: ['morning', 'evening'],
    startDate: '2022-03-01',
    course: '长期维持',
    efficacyNote: '空腹血糖稳定在 6.5 左右，餐后偶波动',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning', 'evening'], recentDates),
  },
  {
    id: 'seed-v4-med-gran-caltrate',
    memberId: 'm_grandma',
    brandName: '钙尔奇D',
    genericName: '碳酸钙D3片',
    activeIngredients: ['碳酸钙'],
    dosage: '600mg 每次1片',
    frequency: '每日1次 晚餐后',
    scheduleType: 'regular',
    timeSlots: ['evening'],
    startDate: '2023-09-01',
    course: '长期补充',
    efficacyNote: '规律补钙，夜间小腿抽筋明显减少',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['evening'], recentDates),
  },
  // 爸爸：第 4 种在用药
  {
    id: 'seed-v4-med-dad-aspirin',
    memberId: 'm_dad',
    brandName: '拜阿司匹灵',
    genericName: '阿司匹林肠溶片',
    activeIngredients: ['阿司匹林'],
    dosage: '100mg 每次1片',
    frequency: '每日1次',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2024-02-01',
    course: '长期维持',
    efficacyNote: '规律服用，无胃痛黑便，血压血糖随访中',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDates),
  },
  // 妈妈：甲减随访 + 调脂 + 维生素D3
  {
    id: 'seed-v4-med-mom-levothyroxine',
    memberId: 'm_mom',
    brandName: '优甲乐',
    genericName: '左甲状腺素钠片',
    activeIngredients: ['左甲状腺素'],
    dosage: '50μg 每次1片',
    frequency: '每日1次 早餐前空腹',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2025-11-20',
    course: '长期替代治疗',
    efficacyNote: '晨起空腹服用，TSH 从 6.8 逐步回落',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDates),
  },
  {
    id: 'seed-v4-med-mom-atorvastatin',
    memberId: 'm_mom',
    brandName: '立普妥',
    genericName: '阿托伐他汀钙片',
    activeIngredients: ['阿托伐他汀'],
    dosage: '10mg 每次1片',
    frequency: '每日1次 晚间',
    scheduleType: 'regular',
    timeSlots: ['bedtime'],
    startDate: '2026-06-20',
    course: '长期维持',
    efficacyNote: 'LDL-C 3.85 仍偏高，继续他汀并饮食控制',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['bedtime'], recentDates),
  },
  {
    id: 'seed-v4-med-mom-vitd3',
    memberId: 'm_mom',
    brandName: '维生素D3软胶囊',
    genericName: '维生素D3软胶囊',
    activeIngredients: ['维生素D'],
    dosage: '400IU 每次1粒',
    frequency: '每日1次 随餐',
    scheduleType: 'regular',
    timeSlots: ['morning'],
    startDate: '2026-06-20',
    course: '长期补充',
    efficacyNote: '配合日照与饮食，乏力畏寒随访观察',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning'], recentDatesAlt),
  },
  // 宝宝：鼻腔护理
  {
    id: 'seed-v4-med-baby-saline',
    memberId: 'm_baby',
    brandName: '生理性海盐水鼻喷雾剂',
    genericName: '生理性海盐水鼻喷雾剂',
    activeIngredients: ['生理性海盐水'],
    dosage: '每侧鼻孔1喷',
    frequency: '每日2次 早晚鼻腔护理',
    scheduleType: 'regular',
    timeSlots: ['morning', 'evening'],
    startDate: '2026-11-28',
    course: '鼻腔护理',
    efficacyNote: '喷鼻后鼻塞减轻，夜间睡眠改善',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['morning', 'evening'], recentDatesAlt),
  },
  // 我：鼻炎 + 皮肤科外用
  {
    id: 'seed-v4-med-me-loratadine',
    memberId: 'm_me',
    brandName: '氯雷他定片',
    genericName: '氯雷他定片',
    activeIngredients: ['氯雷他定'],
    dosage: '10mg 每次1片',
    frequency: '每日1次 晚间',
    scheduleType: 'regular',
    timeSlots: ['bedtime'],
    startDate: '2026-11-18',
    course: '按需维持（鼻炎季）',
    efficacyNote: '晨起喷嚏流涕明显减少，无嗜睡',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['bedtime'], recentDates),
  },
  {
    id: 'seed-v4-med-me-tacrolimus',
    memberId: 'm_me',
    brandName: '他克莫司软膏',
    genericName: '他克莫司软膏',
    activeIngredients: ['他克莫司'],
    dosage: '适量薄涂患处',
    frequency: '每晚1次 外用',
    scheduleType: 'regular',
    timeSlots: ['bedtime'],
    startDate: '2026-10-12',
    course: '14天疗程后按需维持',
    efficacyNote: 'T区泛红脱屑较前减轻，无灼热刺痛',
    sourceType: 'manual',
    isActive: true,
    checkInLogs: checkInLogs(['bedtime'], recentDatesAlt),
  },
];

const v4Visits: VisitRecord[] = [
  // 奶奶 4 次纵贯就诊
  {
    id: 'seed-v4-v-gran-cardio',
    memberId: 'm_grandma',
    visitDate: '2026-03-12',
    hospital: '市第一人民医院',
    department: '心内科',
    chiefComplaint: '冠心病支架术后复查',
    presentIllness:
      '2021年前降支支架植入术后，规律双联抗血小板+他汀治疗；近3月无胸痛，偶有刷牙牙龈轻度出血。阵发性房颤病史。',
    diagnosis: '冠心病（支架术后）；阵发性房颤',
    doctorAdvice:
      '继续阿司匹林+氯吡格雷+瑞舒伐他汀；监测出血征象（瘀斑/黑便）；复查血脂、心电图。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-gran-1'],
    linkedMedIds: [
      'seed-v4-med-gran-aspirin',
      'seed-v4-med-gran-clopidogrel',
      'seed-v4-med-gran-rosuvastatin',
    ],
  },
  {
    id: 'seed-v4-v-gran-endo',
    memberId: 'm_grandma',
    visitDate: '2026-07-08',
    hospital: '市第一人民医院',
    department: '内分泌科',
    chiefComplaint: '血糖调整随访',
    presentIllness: '2型糖尿病，二甲双胍缓释片治疗中，空腹血糖 6.5 左右，餐后偶波动。',
    diagnosis: '2型糖尿病',
    doctorAdvice:
      '二甲双胍缓释片500mg每日2次随餐；监测空腹与餐后血糖；3个月复查糖化血红蛋白。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-gran-2'],
    linkedMedIds: ['seed-v4-med-gran-metformin'],
  },
  {
    id: 'seed-v4-v-gran-ortho',
    memberId: 'm_grandma',
    visitDate: '2026-09-18',
    hospital: '市第二人民医院',
    department: '骨科',
    chiefComplaint: '骨密度评估与补钙随访',
    presentIllness: '骨质疏松症，规律补钙后夜间小腿抽筋明显减少；高龄注意防跌倒。',
    diagnosis: '骨质疏松症',
    doctorAdvice:
      '碳酸钙D3 600mg每日1次餐后；适度日照与平衡训练；起身动作放缓防体位性低血压。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-gran-3'],
    linkedMedIds: ['seed-v4-med-gran-caltrate'],
  },
  {
    id: 'seed-v4-v-gran-eye',
    memberId: 'm_grandma',
    visitDate: '2026-11-05',
    hospital: '市第一人民医院',
    department: '眼科',
    chiefComplaint: '白内障术后复查',
    presentIllness: '2023年右眼白内障超声乳化联合人工晶体植入术后，视物较前清晰。',
    diagnosis: '右眼白内障术后（人工晶体眼）',
    doctorAdvice: '人工晶体位置良好；继续常规随访，避免揉眼；轻度贫血建议营养科随访。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-gran-4'],
    linkedMedIds: [],
  },
  // 爸爸：体检中心年检 + 社区医院续方（与既有 2 次心内科就诊合计 4 次）
  {
    id: 'seed-v4-v-dad-annual',
    memberId: 'm_dad',
    visitDate: '2026-06-10',
    hospital: '市体检中心',
    department: '体检中心',
    chiefComplaint: '年度体检',
    presentIllness: '高血压、2型糖尿病随访中；本次体检发现尿酸与甘油三酯偏高。',
    diagnosis: '原发性高血压；2型糖尿病；尿酸偏高；甘油三酯偏高',
    doctorAdvice:
      '低嘌呤低脂饮食，限酒；复查尿酸血脂；继续降压降糖方案，3个月后内分泌科随访血糖边界。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-dad-metabolic'],
    linkedMedIds: ['med_dad_amlodipine', 'med_dad_metformin'],
  },
  {
    id: 'seed-v4-v-dad-community',
    memberId: 'm_dad',
    visitDate: '2026-11-20',
    hospital: '社区卫生服务中心',
    department: '全科',
    chiefComplaint: '慢病续方',
    presentIllness: '血压血糖总体平稳，空腹血糖接近参考上限，需生活方式干预。',
    diagnosis: '原发性高血压；2型糖尿病',
    doctorAdvice:
      '续方络活喜/格华止/立普妥/阿司匹林；家庭血压监测，晨起动作放缓；晚餐清淡少油腻。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: [
      'med_dad_amlodipine',
      'med_dad_metformin',
      'med_dad_atorvastatin',
      'seed-v4-med-dad-aspirin',
    ],
  },
  // 妈妈 3 次就诊
  {
    id: 'seed-v4-v-mom-endo',
    memberId: 'm_mom',
    visitDate: '2026-04-16',
    hospital: '市第一人民医院',
    department: '内分泌科',
    chiefComplaint: '甲功复查',
    presentIllness: '甲状腺功能减退，优甲乐50μg替代治疗中，TSH 由 6.8 降至 5.1。',
    diagnosis: '甲状腺功能减退症',
    doctorAdvice:
      '优甲乐50μg每日1次晨起空腹；与牛奶/钙片/铁剂间隔4小时；6-8周复查TSH。',
    attachments: [],
    linkedLabIds: ['seed-v4-l-mom-tsh-2'],
    linkedMedIds: ['seed-v4-med-mom-levothyroxine'],
  },
  {
    id: 'seed-v4-v-mom-annual',
    memberId: 'm_mom',
    visitDate: '2026-06-18',
    hospital: '市体检中心',
    department: '体检中心',
    chiefComplaint: '年度体检随访',
    presentIllness: '总胆固醇较前下降但仍偏高，LDL-C 3.85；甲减替代治疗中。',
    diagnosis: '血脂偏高；甲状腺功能减退症',
    doctorAdvice:
      'LDL-C 3.85 偏高，启动立普妥10mg每晚；补充维生素D3；3个月复查血脂与甲功。',
    attachments: [],
    linkedLabIds: ['l_mom_2', 'seed-v4-l-mom-lipid'],
    linkedMedIds: ['seed-v4-med-mom-atorvastatin', 'seed-v4-med-mom-vitd3'],
  },
  {
    id: 'seed-v4-v-mom-derm',
    memberId: 'm_mom',
    visitDate: '2026-11-22',
    hospital: '市第一人民医院',
    department: '皮肤科',
    chiefComplaint: '季节性面部湿疹复诊',
    presentIllness: '换季后面颊及鼻翼泛红脱屑伴轻度瘙痒，既往每年秋冬类似发作。',
    diagnosis: '面部湿疹（季节性）',
    doctorAdvice:
      '温和清洁保湿，避免搔抓与热水烫洗；换季注意防护；必要时短期外用药，记录三阶段对比照片。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: [],
  },
  // 宝宝：过敏性鼻炎复查 + 支原体肺炎康复随访（与本次发热就诊合计 3 次）
  {
    id: 'seed-v4-v-baby-rhinitis',
    memberId: 'm_baby',
    visitDate: '2026-06-05',
    hospital: '市儿童医院',
    department: '耳鼻喉科',
    chiefComplaint: '过敏性鼻炎复查',
    presentIllness: '晨起喷嚏流清涕，鼻痒揉鼻，夜间偶有鼻塞。',
    diagnosis: '过敏性鼻炎',
    doctorAdvice: '生理性海盐水喷鼻护理；回避尘螨；必要时抗过敏治疗。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: ['seed-v4-med-baby-saline'],
  },
  {
    id: 'seed-v4-v-baby-mycoplasma',
    memberId: 'm_baby',
    visitDate: '2025-12-10',
    hospital: '市儿童医院',
    department: '儿科',
    chiefComplaint: '支原体肺炎康复随访',
    presentIllness: '支原体肺炎治疗后咳嗽消失，精神食欲恢复。',
    diagnosis: '支原体肺炎（恢复期）',
    doctorAdvice: '复查影像吸收良好；注意手卫生与通风；按时接种疫苗。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: [],
  },
  // 我 2 次就诊
  {
    id: 'seed-v4-v-me-derm',
    memberId: 'm_me',
    visitDate: '2026-10-12',
    hospital: '市第一人民医院',
    department: '皮肤科',
    chiefComplaint: '面部脂溢性皮炎初诊',
    presentIllness: 'T区泛红脱屑伴轻度瘙痒，熬夜后加重。',
    diagnosis: '脂溢性皮炎（T区）',
    doctorAdvice: '他克莫司软膏每晚薄涂；温和清洁，规律作息少熬夜；2-4周复诊。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: ['seed-v4-med-me-tacrolimus'],
  },
  {
    id: 'seed-v4-v-me-rhinitis',
    memberId: 'm_me',
    visitDate: '2026-11-18',
    hospital: '校医院',
    department: '全科',
    chiefComplaint: '过敏性鼻炎复查',
    presentIllness: '晨起打喷嚏流清涕，遇冷空气加重。',
    diagnosis: '过敏性鼻炎',
    doctorAdvice: '氯雷他定10mg每晚；晨起注意保暖，避免冷空气刺激；可配合生理盐水洗鼻。',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: ['seed-v4-med-me-loratadine'],
  },
];

const v4LabRecords: LabRecord[] = [
  // 奶奶：LDL-C 3 点 + HbA1c 3 点 + 空腹血糖 + 血红蛋白
  {
    id: 'seed-v4-l-gran-1',
    memberId: 'm_grandma',
    testDate: '2026-01-20',
    hospital: '市第一人民医院',
    title: '心内科复查化验',
    items: [
      { rawName: 'LDL-C', value: 3.4, unit: 'mmol/L' },
      { rawName: '糖化血红蛋白', value: 7.8, unit: '%' },
    ],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-gran-2',
    memberId: 'm_grandma',
    testDate: '2026-05-14',
    hospital: '市第一人民医院',
    title: '心内科随访化验',
    items: [
      { rawName: 'LDL-C', value: 2.15, unit: 'mmol/L' },
      { rawName: '糖化血红蛋白', value: 7.1, unit: '%' },
    ],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-gran-3',
    memberId: 'm_grandma',
    testDate: '2026-09-18',
    hospital: '市第二人民医院',
    title: '复查化验',
    items: [
      { rawName: 'LDL-C', value: 1.72, unit: 'mmol/L' },
      { rawName: '糖化血红蛋白', value: 6.8, unit: '%' },
    ],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-gran-4',
    memberId: 'm_grandma',
    testDate: '2026-11-05',
    hospital: '市第一人民医院',
    title: '术后复查化验',
    items: [
      { rawName: '空腹血糖', value: 6.6, unit: 'mmol/L' },
      { rawName: '血红蛋白', value: 112, unit: 'g/L' },
    ],
    isDemo: true,
  },
  // 爸爸：尿酸 + 甘油三酯
  {
    id: 'seed-v4-l-dad-metabolic',
    memberId: 'm_dad',
    testDate: '2026-06-10',
    hospital: '市体检中心',
    title: '年度体检生化',
    items: [
      { rawName: '尿酸', value: 452, unit: 'μmol/L' },
      { rawName: '甘油三酯', value: 2.15, unit: 'mmol/L' },
    ],
    isDemo: true,
  },
  // 妈妈：TSH 3 点 + LDL-C
  {
    id: 'seed-v4-l-mom-tsh-1',
    memberId: 'm_mom',
    testDate: '2026-01-10',
    hospital: '市第一人民医院',
    title: '甲功复查',
    items: [{ rawName: 'TSH', value: 6.8, unit: 'mIU/L' }],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-mom-tsh-2',
    memberId: 'm_mom',
    testDate: '2026-04-16',
    hospital: '市第一人民医院',
    title: '甲功复查',
    items: [{ rawName: 'TSH', value: 5.1, unit: 'mIU/L' }],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-mom-tsh-3',
    memberId: 'm_mom',
    testDate: '2026-08-20',
    hospital: '市第一人民医院',
    title: '甲功复查',
    items: [{ rawName: 'TSH', value: 4.6, unit: 'mIU/L' }],
    isDemo: true,
  },
  {
    id: 'seed-v4-l-mom-lipid',
    memberId: 'm_mom',
    testDate: '2026-06-18',
    hospital: '市体检中心',
    title: '血脂复查',
    items: [{ rawName: 'LDL-C', value: 3.85, unit: 'mmol/L' }],
    isDemo: true,
  },
  // 我：1 套干净年度体检
  {
    id: 'seed-v4-l-me-physical',
    memberId: 'm_me',
    testDate: '2026-09-05',
    hospital: '校医院',
    title: '年度体检',
    items: [
      { rawName: '空腹血糖', value: 5.0, unit: 'mmol/L' },
      { rawName: '血红蛋白', value: 152, unit: 'g/L' },
      { rawName: '总胆固醇', value: 4.2, unit: 'mmol/L' },
      { rawName: '尿酸', value: 380, unit: 'μmol/L' },
    ],
    isDemo: true,
  },
];

/** V4 症状种子：hoursAgo 相对当前时间，note='演示样例' 支持过期重锚。 */
const v4SymptomSeeds: Array<{
  id: string;
  memberId: string;
  hoursAgo: number;
  symptomName: string;
  severity: number;
  temperature?: number;
  trigger?: string;
}> = [
  { id: 'seed-v4-sym-gran-dizzy', memberId: 'm_grandma', hoursAgo: 48, symptomName: '清晨起床短暂头晕', severity: 4, trigger: '起身过快' },
  { id: 'seed-v4-sym-gran-palp', memberId: 'm_grandma', hoursAgo: 20, symptomName: '夜间偶发轻微心悸', severity: 3, trigger: '睡眠欠佳' },
  { id: 'seed-v4-sym-dad-neck', memberId: 'm_dad', hoursAgo: 50, symptomName: '晨起后颈发紧伴轻微头胀', severity: 4, trigger: '熬夜/早起未测血压' },
  { id: 'seed-v4-sym-dad-reflux', memberId: 'm_dad', hoursAgo: 18, symptomName: '晚餐后轻微泛酸', severity: 2, trigger: '饮食偏油腻' },
  { id: 'seed-v4-sym-mom-derm', memberId: 'm_mom', hoursAgo: 46, symptomName: '双颊及鼻翼季节性泛红脱屑伴轻度瘙痒', severity: 4, trigger: '换季干燥' },
  { id: 'seed-v4-sym-mom-fatigue', memberId: 'm_mom', hoursAgo: 22, symptomName: '午后轻度乏力畏寒', severity: 3, trigger: '劳累' },
  { id: 'seed-v4-sym-baby-fever-high', memberId: 'm_baby', hoursAgo: 48, symptomName: '发热', severity: 7, temperature: 38.9, trigger: '受凉' },
  { id: 'seed-v4-sym-baby-fever-down', memberId: 'm_baby', hoursAgo: 24, symptomName: '发热', severity: 4, temperature: 37.4, trigger: '退热后波动' },
  { id: 'seed-v4-sym-me-derm', memberId: 'm_me', hoursAgo: 44, symptomName: 'T区泛红脱屑伴轻度瘙痒', severity: 3, trigger: '熬夜/换季' },
  { id: 'seed-v4-sym-me-rhinitis', memberId: 'm_me', hoursAgo: 16, symptomName: '晨起打喷嚏流清涕', severity: 3, trigger: '晨起冷空气' },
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
  db.followUpPhotos,
  db.medReconciliations,
  db.followUpDrafts,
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

/** 缺失才写入（固定主键幂等 upsert），绝不覆盖用户已编辑/新增的记录。 */
async function putIfAbsent<T extends { id: string }>(
  table: Table<T, string, InsertType<T, 'id'>>,
  record: T,
): Promise<void> {
  if (!(await table.get(record.id))) await table.put(record);
}

/**
 * V4 幂等富化（每次启动运行）：
 * - 新增奶奶（78岁）档案袋与 5 药/4 就诊/多点化验/症状/体征；
 * - 爸爸/妈妈/宝宝/我 按 seed-v4-* 固定 ID 补缺失记录；
 * - 演示成员缺失字段无损补齐（efficacyNote/course、妈妈过敏/手术史）；
 * - note='演示样例' 的过期症状/退烧日志重锚，保证 7 天窗口与冷却演示可见。
 */
async function enrichV4Data(): Promise<void> {  for (const member of demoMembers) await putIfAbsent(db.members, member);
  for (const med of v4Medications) await putIfAbsent(db.medications, med);
  for (const visit of v4Visits) await putIfAbsent(db.visits, visit);
  for (const lab of v4LabRecords) await putIfAbsent(db.labRecords, lab);

  // 妈妈演示档案：无损补齐过敏/手术/输血/甲减（仅演示成员且字段缺失时）
  const mom = await db.members.get('m_mom');
  if (mom?.isDemo) {
    const patch: Partial<MemberPouch> = {};
    if (!mom.allergies.length) patch.allergies = ['磺胺类药物'];
    if (!mom.surgeries?.length) patch.surgeries = ['2017年 腹腔镜子宫肌瘤剔除术'];
    if (!mom.transfusions?.length) patch.transfusions = ['无输血史'];
    if (!mom.chronicConditions.includes('甲状腺功能减退')) {
      patch.chronicConditions = [...mom.chronicConditions, '甲状腺功能减退'];
    }
    if (Object.keys(patch).length) await db.members.update('m_mom', patch);
  }

  // 爸爸既有 3 种在用药：仅补缺失的 course/efficacyNote（不覆盖用户编辑）
  const dadMedNotes: Record<string, { course: string; efficacyNote: string }> = {
    med_dad_amlodipine: {
      course: '长期维持',
      efficacyNote: '家庭血压多在 135-142/84-90mmHg，晨起偶有头胀',
    },
    med_dad_metformin: {
      course: '长期维持',
      efficacyNote: '空腹血糖 5.6→6.08 缓慢上升，无低血糖发作',
    },
    med_dad_atorvastatin: {
      course: '长期维持',
      efficacyNote: '启动调脂治疗，甘油三酯 2.15 偏高，无肌肉酸痛',
    },
  };
  const dad = await db.members.get('m_dad');
  if (dad?.isDemo) {
    for (const [medId, notes] of Object.entries(dadMedNotes)) {
      const med = await db.medications.get(medId);
      if (med && !med.efficacyNote) {
        await db.medications.update(medId, {
          course: med.course ?? notes.course,
          efficacyNote: notes.efficacyNote,
        });
      }
    }
  }

  // 症状：缺失写入；演示样例超过 5 天重锚到原相对时间
  const now = Date.now();
  for (const seed of v4SymptomSeeds) {
    const recordedAt = new Date(now - seed.hoursAgo * HOUR_MS).toISOString();
    const existing = await db.symptoms.get(seed.id);
    if (!existing) {
      const symptom: SymptomRecord = {
        id: seed.id,
        memberId: seed.memberId,
        recordedAt,
        symptomName: seed.symptomName,
        severity: seed.severity,
        temperature: seed.temperature,
        trigger: seed.trigger,
        note: '演示样例',
      };
      await db.symptoms.put(symptom);
    } else if (
      existing.note === '演示样例' &&
      now - Date.parse(existing.recordedAt) > 5 * 24 * HOUR_MS
    ) {
      await db.symptoms.update(seed.id, { recordedAt });
    }
  }

  // 宝宝：对乙酰氨基酚 8 小时前（冷却已过，绿色可服；与布洛芬 2h 红色锁对比）
  const apapId = 'seed-v4-fml-baby-apap';
  const apapTakenAt = new Date(now - 8 * HOUR_MS).toISOString();
  const existingApap = await db.feverMedLogs.get(apapId);
  if (!existingApap) {
    const apapLog: FeverMedLog = {
      id: apapId,
      memberId: 'm_baby',
      medClass: 'acetaminophen',
      medName: '泰诺林（对乙酰氨基酚混悬滴剂）',
      takenAt: apapTakenAt,
      note: '演示样例',
    };
    await db.feverMedLogs.put(apapLog);
  } else if (
    existingApap.note === '演示样例' &&
    now - Date.parse(existingApap.takenAt) > 16 * HOUR_MS
  ) {
    await db.feverMedLogs.update(apapId, { takenAt: apapTakenAt });
  }

  // 宝宝：布洛芬 2 小时前（红色冷却锁）。首载时 enrichV3Data 因成员尚未写入而早退，
  // 故在此同 id 幂等补种，保证封面「退烧药冷却中」徽章首屏即可见。
  const ibuId = 'fml_baby_ibu';
  const ibuTakenAt = new Date(now - 2 * HOUR_MS).toISOString();
  const existingIbu = await db.feverMedLogs.get(ibuId);
  if (!existingIbu) {
    await db.feverMedLogs.put({
      id: ibuId,
      memberId: 'm_baby',
      medClass: 'ibuprofen',
      medName: '美林（布洛芬混悬液）',
      takenAt: ibuTakenAt,
      note: '演示样例',
    });
  } else if (
    existingIbu.note === '演示样例' &&
    now - Date.parse(existingIbu.takenAt) > 4 * HOUR_MS
  ) {
    await db.feverMedLogs.update(ibuId, { takenAt: ibuTakenAt });
  }

  // 宝宝：补齐 6 剂 EPI（4 done + 2 upcoming：白破+7 天、四价流感+21 天）
  const today = localDateStr(new Date());
  const dueIn21 = localDateStr(daysFromNow(21));
  const v4Vaccines: VaccineRecord[] = [
    {
      id: 'seed-v4-vac-baby-hepb3',
      memberId: 'm_baby',
      vaccineName: '乙肝疫苗',
      doseLabel: '第3剂',
      dueDate: '2021-03-10',
      completedDate: '2021-03-10',
      status: 'done',
    },
    {
      id: 'seed-v4-vac-baby-varicella',
      memberId: 'm_baby',
      vaccineName: '水痘疫苗',
      doseLabel: '第1剂',
      dueDate: '2021-06-15',
      completedDate: '2021-06-15',
      status: 'done',
    },
    {
      id: 'seed-v4-vac-baby-flu',
      memberId: 'm_baby',
      vaccineName: '四价流感疫苗',
      doseLabel: '年度接种',
      dueDate: dueIn21,
      status: 'upcoming',
    },
  ];
  for (const seed of v4Vaccines) {
    const existing = await db.vaccines.get(seed.id);
    if (!existing) {
      await db.vaccines.put(seed);
    } else if (existing.status === 'upcoming' && existing.dueDate < today) {
      await db.vaccines.update(seed.id, { dueDate: dueIn21 });
    }
  }

  // 宝宝：6 点生长曲线（补 3.5y/4.0y/4.5y 三个早期点，与 V3 三点衔接）
  const earlyGrowth: [string, number, number][] = [
    ['2023-12-10', 99, 15.2],
    ['2024-06-10', 103, 16.3],
    ['2024-12-10', 107, 17.8],
  ];
  for (let i = 0; i < earlyGrowth.length; i += 1) {
    const [date, height, weight] = earlyGrowth[i];
    const measuredAt = `${date}T09:00:00+08:00`;
    await putIfAbsent(db.vitals, {
      id: `seed-v4-vital-baby-growth-${i + 1}_h`,
      memberId: 'm_baby',
      measuredAt,
      type: 'height',
      value1: height,
    });
    await putIfAbsent(db.vitals, {
      id: `seed-v4-vital-baby-growth-${i + 1}_w`,
      memberId: 'm_baby',
      measuredAt,
      type: 'weight',
      value1: weight,
    });
  }

  // 奶奶 4 条家庭体征 + 爸爸补 2 条家庭血压（合计 4 条）
  const v4Vitals: VitalRecord[] = [
    { id: 'seed-v4-vital-gran-bp-1', memberId: 'm_grandma', measuredAt: `${localDateStr(daysFromNow(-3))}T07:30:00+08:00`, type: 'bp', value1: 138, value2: 84 },
    { id: 'seed-v4-vital-gran-bp-2', memberId: 'm_grandma', measuredAt: `${localDateStr(daysFromNow(-1))}T07:40:00+08:00`, type: 'bp', value1: 142, value2: 86 },
    { id: 'seed-v4-vital-gran-glu-1', memberId: 'm_grandma', measuredAt: `${localDateStr(daysFromNow(-2))}T07:00:00+08:00`, type: 'glucose', value1: 6.5 },
    { id: 'seed-v4-vital-gran-glu-2', memberId: 'm_grandma', measuredAt: `${localDateStr(daysFromNow(-1))}T07:05:00+08:00`, type: 'glucose', value1: 6.7 },
    { id: 'seed-v4-vital-dad-bp-3', memberId: 'm_dad', measuredAt: `${localDateStr(daysFromNow(-5))}T07:20:00+08:00`, type: 'bp', value1: 136, value2: 84 },
    { id: 'seed-v4-vital-dad-bp-4', memberId: 'm_dad', measuredAt: `${localDateStr(daysFromNow(-1))}T07:35:00+08:00`, type: 'bp', value1: 142, value2: 88 },
  ];
  for (const vital of v4Vitals) await putIfAbsent(db.vitals, vital);

  // V6-M2：爸爸跨源用药差异演示——历史医保购药「压氏达」（非在服），
  // 与既有在服「络活喜」同含氨氯地平；初始 unconfirmed，由对账卡片确认。
  await putIfAbsent(db.medications, {
    id: 'seed-v6-med-dad-yashida',
    memberId: 'm_dad',
    brandName: '压氏达',
    genericName: '苯磺酸氨氯地平片',
    activeIngredients: ['氨氯地平'],
    dosage: '5mg×7片',
    frequency: '按医嘱（医保购药记录，未确认在服）',
    scheduleType: 'regular',
    timeSlots: [],
    startDate: '2026-11-20',
    course: '购药数量 2盒',
    sourceType: 'medicare_import',
    isActive: false,
    checkInLogs: [],
  });
  await putIfAbsent(db.visits, {
    id: 'seed-v6-visit-dad-yashida',
    memberId: 'm_dad',
    visitDate: '2026-11-20',
    hospital: '社区卫生服务中心',
    department: '',
    chiefComplaint: '医保购药：压氏达（苯磺酸氨氯地平片）',
    diagnosis: '医保购药记录（非诊疗诊断）',
    attachments: [],
    linkedLabIds: [],
    linkedMedIds: ['seed-v6-med-dad-yashida'],
  });
}

/**
 * 演示打卡日期重锚（幂等，每次启动运行）：
 * 旧版本把打卡日期写死，几天后即滑出「近 7 天窗口」→ 依从性显示 0%。
 * 修复：演示药品的打卡日期按当天重新锚定到最近 14 天（今天永不写入，
 * 今日待服基数不变），用户手动打卡（ISO Z 时间戳，非播种格式）原样保留。
 */
async function reanchorDemoCheckIns(): Promise<void> {
  const canonical = new Map<string, MedicationRecord>();
  for (const med of [...demoMedications, ...v4Medications]) {
    canonical.set(med.id, med);
  }
  await db.medications.toCollection().modify((med) => {
    const seed = canonical.get(med.id);
    if (!seed) return;
    const userLogs = (med.checkInLogs ?? []).filter(
      (log) => !SEED_LOG_TAKEN_AT_RE.test(log.takenAt ?? ''),
    );
    const next = [...seed.checkInLogs.map((log) => ({ ...log })), ...userLogs];
    const before = med.checkInLogs ?? [];
    const changed =
      before.length !== next.length ||
      next.some((log, index) => {
        const prev = before[index];
        return (
          !prev ||
          prev.date !== log.date ||
          prev.slot !== log.slot ||
          prev.takenAt !== log.takenAt
        );
      });
    if (changed) med.checkInLogs = next;
  });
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

/** 恢复默认五口三代示例家庭：先清空现有数据，再重新播种。 */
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
      await enrichV4Data();
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}

/**
 * 幂等播种：appSettings.seedVersion 防重复；V3→V4 升级仅补缺失记录（固定主键），
 * 用户新增/编辑的记录永不覆盖。V3/V4 富化每次启动都执行（幂等）。
 */
export async function seedDemoData(): Promise<void> {
  await db.transaction(
    'rw',
    [...DATA_TABLES, db.appSettings],
    async () => {
      // 旧演示数据迁移：宝宝档案袋奶黄 → 天空蓝（奶奶使用奶黄）
      const baby = await db.members.get('m_baby');
      if (baby?.isDemo && baby.themeColor === 'yellow') {
        await db.members.update('m_baby', { themeColor: 'sky' });
      }

      // V4.5：PIN 锁已全面移除，清除存量记录遗留的 pinHash（幂等）
      await db.members.toCollection().modify((member) => {
        delete (member as MemberPouch & { pinHash?: string }).pinHash;
      });

      await enrichV3Data();
      await enrichV4Data();

      // P0-3 存量迁移：频次「每日 N 次」但时段不足 N 的药补齐规范时段（幂等，不动打卡记录）
      await db.medications.toCollection().modify((med) => {
        const next = migrateMedSlots(med);
        if (next) med.timeSlots = next;
      });

      // 演示打卡日期重锚（幂等）：旧缓存写死的打卡日期已滑出近 7 天窗口 → 依从性 0%
      await reanchorDemoCheckIns();

      const current = await db.appSettings.get('seedVersion');
      if (current?.value === SEED_VERSION) return;

      // V4 升级：基础记录缺失才写入，不覆盖用户编辑
      for (const member of demoMembers) await putIfAbsent(db.members, member);
      for (const visit of demoVisits) await putIfAbsent(db.visits, visit);
      for (const lab of demoLabRecords) await putIfAbsent(db.labRecords, lab);
      for (const med of demoMedications) await putIfAbsent(db.medications, med);
      for (const vital of demoVitals) await putIfAbsent(db.vitals, vital);
      await db.appSettings.put({ key: 'seedVersion', value: SEED_VERSION });
    },
  );
}
