/**
 * 验收脚本：110 条断言（原 97 条全部保留 + 冲冠第 1 波新增 13 条 P0-01~P0-08 边界断言），
 * 直接加载 src/engine/*.ts（Node >= 23.6 原生类型剥离）。
 * 运行：node scripts/verify_rules.mjs   DoD：退出码 0 且打印 110/110 PASS
 */
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !path.extname(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        /* 回退到默认解析 */
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.json')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      return {
        format: 'module',
        source: `export default ${source}`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { evaluateLabItem, resolveLabRef, MISSING_UNIT_TEXT } = await import(
  '../src/engine/labEvaluator.ts'
);
const { collectSeries, analyzeTrend } = await import(
  '../src/engine/trendAnalyzer.ts'
);
const { checkMedicationSafety, checkActiveMedications, collectDietaryWarnings, collectSeniorRedLineWarnings, checkMedicareImport, parseDrugName, isCandidateDrugRuleMatched, DRUG_RULE_UNMATCHED_TEXT } = await import(
  '../src/engine/cdssChecker.ts'
);
const { evaluateAntipyreticGuard } = await import(
  '../src/engine/pediatricGuard.ts'
);
const { redactPii } = await import('../src/engine/pdfReportParser.ts');
const { buildDeterministicSnapshot, computeMedStats, buildFollowUpSummary, resolveDefaultScene, parseDailyDoses, slotsForDailyDoses, resolveTimeSlots, migrateMedSlots, judgeLabInterpretation, LAB_INTERPRETATION_TEXT } = await import(
  '../src/engine/snapshotBuilder.ts'
);
const {
  runTransparentRagPipeline,
  resolveRagCitation,
  publishRagTrace,
  subscribeRagTraceForMember,
  isGuidelineEligibleForMember,
  memberHasAscvd,
  countCitedDrugLeaflets,
  isPrescriptionRequest,
  extractDiseaseTerms,
} = await import('../src/engine/ragEngine.ts');
const guidelineDb = (await import('../src/data/guidelineRagDb.json')).default;
const demoSeedModule = await import('../src/data/demoSeed.ts');
const {
  deriveMedDiscrepancies,
  buildReconciliationHandover,
  buildSourceFingerprint,
} = await import('../src/engine/reconcileEngine.ts');

const TOTAL = 113;
let passed = 0;
let failed = 0;
function check(no, name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`PASS ${String(no).padStart(2, '0')} ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${String(no).padStart(2, '0')} ${name} ${detail}`);
  }
}

const ev = (rawName, value, gender = 'male', age = 40, extra = {}) => {
  // P0-02：无单位不再默认判读；原 1–97 用例语义为「已明确报告单位」，此处按标准参考单位补齐
  const defaultUnit = resolveLabRef({ rawName, value, unit: '' })?.unit ?? '';
  return evaluateLabItem(
    { rawName, value, unit: defaultUnit, ...extra },
    gender,
    age,
  );
};

const NOW = new Date('2026-12-10T12:00:00+08:00');

// ---------- 第一层：检验评估 ----------
check(1, 'HGB 男性 125 g/L → low（男性下限 130）', ev('血红蛋白', 125, 'male', 62).status === 'low');
check(2, 'HGB 女性 125 g/L → normal（性别分层）', ev('血红蛋白', 125, 'female', 59).status === 'normal');
check(3, 'HGB 女性 110 g/L → low（女性下限 115）', ev('HGB', 110, 'female', 59).status === 'low');
check(4, 'HGB 男性 85 g/L → red_flag（<=90）', ev('HGB', 85, 'male', 62).status === 'red_flag');
check(5, '未匹配指标 → unknown 且 canonicalId=null', (() => {
  const r = ev('神秘指标X', 5);
  return r.status === 'unknown' && r.canonicalId === null;
})());
check(6, '已匹配但数值缺失(null) → unknown', ev('GLU', null).status === 'unknown');
check(7, 'BMI 27 → 仅数值，status=unknown 且 isBmi=true', (() => {
  const r = ev('BMI', 27);
  return r.status === 'unknown' && r.isBmi === true && r.value === 27;
})());
check(8, 'BMI 40（超红旗阈值）仍不判定 → unknown', ev('BMI', 40).status === 'unknown');
check(9, '空腹血糖/GLU/FBG 三别名归一到 GLU', ['空腹血糖', 'GLU', 'FBG'].every(
  (name) => resolveLabRef({ rawName: name, value: 5, unit: '' })?.canonicalId === 'GLU',
));
check(10, '别名大小写/空白容错：" glu " → GLU', resolveLabRef({ rawName: ' glu ', value: 5, unit: '' })?.canonicalId === 'GLU');

// ---------- 第二层：纵贯趋势 ----------
const dad = {
  id: 'm_dad', name: '爸爸', relation: '父亲', gender: 'male', birthYear: 1964,
  themeColor: 'amber', allergies: [], chronicConditions: ['高血压', '2型糖尿病'], isDemo: true,
  surgeries: ['2019年 腹腔镜胆囊切除术'], transfusions: ['无输血史'],
};
const dadLabs = [
  { id: 'l1', memberId: 'm_dad', testDate: '2026-01-15', hospital: '市第一人民医院', title: '生化检查', items: [{ rawName: '空腹血糖', value: 5.6, unit: 'mmol/L' }] },
  { id: 'l2', memberId: 'm_dad', testDate: '2026-05-20', hospital: '市第二人民医院', title: '生化检查', items: [{ rawName: 'GLU', value: 5.9, unit: 'mmol/L' }] },
  { id: 'l3', memberId: 'm_dad', testDate: '2026-09-25', hospital: '市第一人民医院', title: '生化检查', items: [{ rawName: 'FBG', value: 6.08, unit: 'mmol/L' }] },
];
const GLU_RANGE = { low: 3.9, high: 6.1 };
const dadSeries = collectSeries(dadLabs, 'GLU');
check(11, '跨院血糖序列：3 点按日期升序且别名归一', (() => {
  return dadSeries.length === 3
    && dadSeries.map((p) => p.value).join(',') === '5.6,5.9,6.08'
    && dadSeries[1].hospital === '市第二人民医院';
})());
check(12, '5.6→5.9→6.08 触发 rising_toward_limit', analyzeTrend(dadSeries, GLU_RANGE).trendAlert === 'rising_toward_limit');
check(13, '最新 6.08 仍 normal 但趋势照样预警', ev('FBG', 6.08, 'male', 62).status === 'normal'
  && analyzeTrend(dadSeries, GLU_RANGE).trendAlert === 'rising_toward_limit');
check(14, '持平序列 5.0×3 → stable', analyzeTrend(
  [5.0, 5.0, 5.0].map((v, i) => ({ date: `2026-0${i + 1}-01`, value: v, hospital: 'A' })), GLU_RANGE,
).trendAlert === 'stable');
check(15, '仅 2 点上升（不足 3 点）→ stable', analyzeTrend(
  [{ date: '2026-01-01', value: 5.6, hospital: 'A' }, { date: '2026-02-01', value: 6.0, hospital: 'A' }], GLU_RANGE,
).trendAlert === 'stable');
check(16, '远离上限且升幅小（4.0→4.05→4.1）→ stable', analyzeTrend(
  [4.0, 4.05, 4.1].map((v, i) => ({ date: `2026-0${i + 1}-01`, value: v, hospital: 'A' })), GLU_RANGE,
).trendAlert === 'stable');
check(17, '升幅 >= 参考跨度 25%（4.0→4.4→4.8）→ rising', analyzeTrend(
  [4.0, 4.4, 4.8].map((v, i) => ({ date: `2026-0${i + 1}-01`, value: v, hospital: 'A' })), GLU_RANGE,
).trendAlert === 'rising_toward_limit');
check(18, '尿酸性别分层：男 400 normal / 女 400 high', ev('尿酸', 400, 'male', 62).status === 'normal'
  && ev('UA', 400, 'female', 59).status === 'high');
check(19, '肌酐性别分层：女 80 high / 男 80 normal', ev('肌酐', 80, 'female', 59).status === 'high'
  && ev('CREA', 80, 'male', 62).status === 'normal');
check(20, '血糖红旗：12 → red_flag（>=11.1）；2.5 → red_flag（<=2.8）', ev('GLU', 12).status === 'red_flag'
  && ev('GLU', 2.5).status === 'red_flag');
check(21, '总胆固醇：5.8 → high；边界 5.2 → normal', ev('总胆固醇', 5.8, 'female', 59).status === 'high'
  && ev('TC', 5.2, 'female', 59).status === 'normal');

// ---------- 第三层：CDSS 用药安全 ----------
const mkMed = (over) => ({
  id: over.id ?? 'med_x', memberId: 'm_dad', brandName: '', genericName: '',
  activeIngredients: [], dosage: '', frequency: '', scheduleType: 'regular',
  timeSlots: ['morning'], startDate: '2024-01-10', isActive: true, checkInLogs: [],
  ...over,
});
const amlodipine = mkMed({ id: 'med_dad_amlodipine', brandName: '络活喜', genericName: '苯磺酸氨氯地平片', activeIngredients: ['氨氯地平'] });
const metformin = mkMed({ id: 'med_dad_metformin', brandName: '格华止', genericName: '盐酸二甲双胍片', activeIngredients: ['二甲双胍'], timeSlots: ['morning', 'evening'] });
const aspirin = mkMed({ id: 'med_asp', brandName: '拜阿司匹灵', genericName: '阿司匹林肠溶片', activeIngredients: ['阿司匹林'] });
const ibuprofen = mkMed({ id: 'med_ibu', brandName: '芬必得', genericName: '布洛芬缓释胶囊', activeIngredients: ['布洛芬'] });
const warfarin = mkMed({ id: 'med_warf', brandName: '可密定', genericName: '华法林钠片', activeIngredients: ['华法林'] });
const clarithromycin = mkMed({ id: 'med_clari', brandName: '克拉仙', genericName: '克拉霉素片', activeIngredients: ['克拉霉素'] });

check(22, '络活喜在用 + 压氏达 → duplicate_ingredient critical（氨氯地平）', (() => {
  const alerts = checkMedicationSafety({ brandName: '压氏达' }, [amlodipine], []);
  const dup = alerts.find((a) => a.type === 'duplicate_ingredient');
  return dup?.severity === 'critical' && dup.matchedIngredientOrClass === '氨氯地平';
})());
check(23, '仅通用名（无成分字段）也能经规则库识别重复成分', (() => {
  const alerts = checkMedicationSafety({ brandName: '未知商品名', genericName: '苯磺酸氨氯地平片' }, [amlodipine], []);
  return alerts.some((a) => a.type === 'duplicate_ingredient' && a.matchedIngredientOrClass === '氨氯地平');
})());
check(24, '青霉素类过敏成员 + 阿莫西林 → allergy critical', (() => {
  const alerts = checkMedicationSafety({ brandName: '阿莫仙' }, [], ['青霉素类']);
  const allergy = alerts.find((a) => a.type === 'allergy');
  return allergy?.severity === 'critical' && allergy.matchedIngredientOrClass === '青霉素类';
})());
check(25, '青霉素类过敏 + 头孢克肟（头孢菌素类）→ 无过敏拦截', (() => {
  const alerts = checkMedicationSafety({ brandName: '世福素' }, [], ['青霉素类']);
  return !alerts.some((a) => a.type === 'allergy');
})());
check(26, '阿司匹林在用 + 布洛芬 → ddi warning', (() => {
  const alerts = checkMedicationSafety({ brandName: '芬必得' }, [aspirin], []);
  const ddi = alerts.find((a) => a.type === 'ddi');
  return ddi?.severity === 'warning';
})());
check(27, '华法林 + 克拉霉素 → ddi critical（双向匹配）', (() => {
  const a = checkMedicationSafety({ brandName: '克拉仙' }, [warfarin], []);
  const b = checkMedicationSafety({ brandName: '可密定' }, [clarithromycin], []);
  return a.some((x) => x.type === 'ddi' && x.severity === 'critical')
    && b.some((x) => x.type === 'ddi' && x.severity === 'critical');
})());
check(28, '在用药互查：阿司匹林+布洛芬同服 → ddi；过敏成员在用阿莫西林 → allergy', (() => {
  const pair = checkActiveMedications([aspirin, ibuprofen], []);
  const amox = mkMed({ id: 'med_amox', brandName: '阿莫仙', genericName: '阿莫西林胶囊', activeIngredients: ['阿莫西林'], allergyClass: '青霉素类' });
  const babyAlerts = checkActiveMedications([amox], ['青霉素类']);
  return pair.some((a) => a.type === 'ddi' && a.severity === 'warning')
    && babyAlerts.some((a) => a.type === 'allergy' && a.severity === 'critical');
})());

// ---------- 快照聚合 & 服药率 ----------
const logs = (slots, dates) => dates.flatMap((date) => slots.map((slot) => ({ date, slot, takenAt: `${date}T08:00:00+08:00` })));
const recentDates = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-09', '2026-12-10'];
const dadAmlodipine = { ...amlodipine, checkInLogs: logs(['morning'], recentDates) };
const dadMetformin = { ...metformin, checkInLogs: logs(['morning', 'evening'], recentDates.slice(0, 5)) };
const babyPrn = mkMed({
  id: 'med_baby_ibuprofen', memberId: 'm_baby', brandName: '美林', genericName: '布洛芬混悬液',
  activeIngredients: ['布洛芬'], scheduleType: 'prn', timeSlots: [], startDate: '2026-11-28',
});
check(29, 'PRN 排除服药率：宝宝 null；爸爸 16/21=76%（固定日期）', (() => {
  const babyStats = computeMedStats([babyPrn], NOW);
  const dadStats = computeMedStats([dadAmlodipine, dadMetformin], NOW);
  return babyStats.adherence === null && dadStats.adherence === 76 && dadStats.pendingToday === 2;
})());
check(30, '爸爸快照聚合：age 62 / 3 条评估 / GLU 上升预警 / 2 种在用药 / 无安全警报', (() => {
  const snap = buildDeterministicSnapshot(dad, dadLabs, [dadAmlodipine, dadMetformin], NOW);
  const gluTrend = snap.trendAlerts.find((t) => t.canonicalId === 'GLU');
  return snap.member.age === 62
    && snap.labEvaluations.length === 3
    && gluTrend?.trendAlert === 'rising_toward_limit'
    && gluTrend.points.length === 3
    && snap.activeMedications.length === 2
    && snap.adherence7dPercent === 76
    && snap.medicationSafetyAlerts.length === 0;
})());

// ---------- V3：儿科退烧安全锁 ----------
const NOW_ISO = NOW.toISOString();
const feverLog = (medClass, hoursAgo, i = 0) => ({
  id: `f_${medClass}_${i}`, memberId: 'm_baby', medClass,
  medName: medClass === 'ibuprofen' ? '美林（布洛芬混悬液）' : '泰诺林（对乙酰氨基酚混悬滴剂）',
  takenAt: new Date(NOW.getTime() - hoursAgo * 3600000).toISOString(),
});
check(31, '布洛芬 2h 前服用 → 冷却拦截，剩余 240 分钟', (() => {
  const g = evaluateAntipyreticGuard([feverLog('ibuprofen', 2)], 'ibuprofen', NOW_ISO);
  return g.canTakeNow === false && g.blockReason === 'cooldown' && g.remainingCooldownMinutes === 240;
})());
check(32, '布洛芬 6.5h 前服用 → 冷却已过可服', (() => {
  const g = evaluateAntipyreticGuard([feverLog('ibuprofen', 6.5)], 'ibuprofen', NOW_ISO);
  return g.canTakeNow === true && g.blockReason === null && g.remainingCooldownMinutes === 0;
})());
check(33, '对乙酰氨基酚 24h 内 4 次（末次 >4h）→ 24h 次数锁优先', (() => {
  const logs = [5, 10, 15, 20].map((h, i) => feverLog('acetaminophen', h, i));
  const g = evaluateAntipyreticGuard(logs, 'acetaminophen', NOW_ISO);
  return g.canTakeNow === false && g.blockReason === 'max_24h_reached' && g.dosesLast24h === 4;
})());
check(34, '对乙酰氨基酚 4.5h 前服用（24h 内 2 次）→ 可服', (() => {
  const logs = [feverLog('acetaminophen', 4.5, 0), feverLog('acetaminophen', 12, 1)];
  const g = evaluateAntipyreticGuard(logs, 'acetaminophen', NOW_ISO);
  return g.canTakeNow === true && g.dosesLast24h === 2;
})());

// ---------- V3：饮食禁忌聚合 & 快照手术输血/症状 ----------
const statin = mkMed({ id: 'med_dad_statin', brandName: '立普妥', genericName: '阿托伐他汀钙片', activeIngredients: ['阿托伐他汀'] });
const cefixime = mkMed({ id: 'med_cefixime', brandName: '世福素', genericName: '头孢克肟胶囊', activeIngredients: ['头孢克肟'], allergyClass: '头孢菌素类' });
check(35, 'collectDietaryWarnings：他汀忌西柚 + 头孢严禁饮酒（语义合并列涉及药物）', (() => {
  const warnings = collectDietaryWarnings([statin, cefixime]);
  const grapefruit = warnings.find((w) => w.drugNames.includes('立普妥') && w.warning.includes('忌食西柚'));
  const alcohol = warnings.find((w) => w.drugNames.includes('世福素') && /严禁饮酒|禁酒/.test(w.warning));
  return Boolean(grapefruit) && Boolean(alcohol) && alcohol.severity === 'critical';
})());
check(36, '爸爸快照含 surgeries/transfusions/dietaryWarnings', (() => {
  const snap = buildDeterministicSnapshot(dad, dadLabs, [dadAmlodipine, statin], NOW);
  return snap.member.surgeries.includes('2019年 腹腔镜胆囊切除术')
    && snap.member.transfusions.includes('无输血史')
    && snap.dietaryWarnings.some((w) => w.drugNames.includes('立普妥') && w.warning.includes('西柚'));
})());
check(37, '快照近 7 天症状：2 天前含入、8 天前排除', (() => {
  const mkSym = (daysAgo, name) => ({
    id: `s_${daysAgo}`, memberId: 'm_dad',
    recordedAt: new Date(NOW.getTime() - daysAgo * 86400000).toISOString(),
    symptomName: name, severity: 5,
  });
  const snap = buildDeterministicSnapshot(dad, [], [], NOW, [mkSym(2, '晨起头胀'), mkSym(8, '旧咳嗽')]);
  return snap.recentSymptoms.length === 1 && snap.recentSymptoms[0].symptomName === '晨起头胀';
})());
check(38, 'redactPii：18 位身份证 / 11 位手机号 / 姓名：张三 全脱敏', (() => {
  const r = redactPii('身份证号 110101199003077758 手机 13812345678 姓名：张三');
  return r.includes('[身份证号已脱敏]') && r.includes('[手机号已脱敏]') && r.includes('姓名：[已脱敏]')
    && !r.includes('110101199003077758') && !r.includes('13812345678') && !r.includes('张三');
})());

// ---------- V4-M5：奶奶五药 / 过敏别名 / 双退烧锁 / 8 模块摘要 / 医保批量 CDSS ----------
const grandmaMeds = [
  mkMed({ id: 'med_g_asp', memberId: 'm_grandma', brandName: '拜阿司匹灵', genericName: '阿司匹林肠溶片', activeIngredients: ['阿司匹林'] }),
  mkMed({ id: 'med_g_clop', memberId: 'm_grandma', brandName: '波立维', genericName: '硫酸氢氯吡格雷片', activeIngredients: ['氯吡格雷'] }),
  mkMed({ id: 'med_g_rosu', memberId: 'm_grandma', brandName: '可定', genericName: '瑞舒伐他汀钙片', activeIngredients: ['瑞舒伐他汀'] }),
  mkMed({ id: 'med_g_metf', memberId: 'm_grandma', brandName: '二甲双胍缓释片', genericName: '盐酸二甲双胍缓释片', activeIngredients: ['二甲双胍'] }),
  mkMed({ id: 'med_g_ca', memberId: 'm_grandma', brandName: '钙尔奇D', genericName: '碳酸钙D3片', activeIngredients: ['碳酸钙'] }),
];
check(39, '奶奶 78F 五药：西柚/饮酒饮食禁忌 + 双抗出血 DDI 警告', (() => {
  const warnings = collectDietaryWarnings(grandmaMeds);
  const alerts = checkActiveMedications(grandmaMeds, ['头孢类抗生素']);
  const ddi = alerts.find((a) => a.type === 'ddi' && a.matchedIngredientOrClass === '阿司匹林+氯吡格雷');
  return warnings.some((w) => w.warning.includes('西柚'))
    && warnings.some((w) => w.warning.includes('饮酒'))
    && ddi?.severity === 'warning' && ddi.detail.includes('出血');
})());
check(40, '奶奶「头孢类抗生素」过敏经别名归一 → 头孢克肟 allergy critical 红卡', (() => {
  const alerts = checkMedicationSafety({ brandName: '世福素' }, grandmaMeds, ['头孢类抗生素']);
  const allergy = alerts.find((a) => a.type === 'allergy');
  return allergy?.severity === 'critical' && allergy.matchedIngredientOrClass === '头孢菌素类';
})());
check(41, '宝宝双退烧药同查：布洛芬 2h 前冷却锁定 / 对乙酰氨基酚 8h 前可服', (() => {
  const dualLogs = [feverLog('ibuprofen', 2), feverLog('acetaminophen', 8)];
  const ibu = evaluateAntipyreticGuard(dualLogs, 'ibuprofen', NOW_ISO);
  const apap = evaluateAntipyreticGuard(dualLogs, 'acetaminophen', NOW_ISO);
  return ibu.canTakeNow === false && ibu.blockReason === 'cooldown'
    && apap.canTakeNow === true && apap.dosesLast24h === 1;
})());
check(42, 'buildFollowUpSummary 8 模块确定性聚合，无照片 hasPhotos=false', (() => {
  const s = buildFollowUpSummary(dad, dadLabs, [dadAmlodipine, dadMetformin], [], { now: NOW });
  return s.scene === 'general'
    && s.chiefComplaintAuto === '近 7 天无新增症状记录'
    && s.timeline.length === 5 && s.timeline[4].label === '本次复诊'
    && s.abnormalLabs.length === 0
    && s.trendAlerts.some((t) => t.trendAlert === 'rising_toward_limit')
    && s.treatments.length === 2
    && s.hasPhotos === false && s.photos.length === 0
    && s.appealOptions.length === 5
    && s.adherence7dPercent === 76;
})());
check(43, 'resolveDefaultScene：6/13 岁 → pediatric；14/78 岁 → general', (() => {
  return resolveDefaultScene(6) === 'pediatric' && resolveDefaultScene(13) === 'pediatric'
    && resolveDefaultScene(14) === 'general' && resolveDefaultScene(78) === 'general';
})());
check(44, 'checkMedicareImport 批量：压氏达重复氨氯地平 + 阿莫仙青霉素类过敏（保存前）', (() => {
  const visits = [{
    date: '2026-11-20', hospital: '市第一人民医院', department: '心内科', visitType: '门诊',
    drugs: [
      { name: '压氏达', spec: '5mg×7片', quantity: '2盒', unitPrice: 12.5 },
      { name: '阿莫仙', spec: '0.25g×24粒', quantity: '1盒', unitPrice: 9.9 },
    ],
  }];
  const checks = checkMedicareImport(visits, [amlodipine], ['青霉素类']);
  const dup = checks[0]?.alerts.find((a) => a.type === 'duplicate_ingredient');
  const allergy = checks[1]?.alerts.find((a) => a.type === 'allergy');
  return checks.length === 2
    && dup?.severity === 'critical' && dup.matchedIngredientOrClass === '氨氯地平'
    && allergy?.severity === 'critical' && allergy.matchedIngredientOrClass === '青霉素类'
    && checks[0].dietaryWarnings.length > 0;
})());

// ---------- V4.5-M4：饮食禁忌语义去重分级 + 时间轴严格升序 ----------
check(45, '奶奶五药禁忌语义去重 ≤6 条且 critical 红线排前', (() => {
  const warnings = collectDietaryWarnings(grandmaMeds);
  const firstCaution = warnings.findIndex((w) => w.severity === 'caution');
  const lastCritical = warnings.map((w) => w.severity).lastIndexOf('critical');
  const alcohol = warnings.find((w) => w.warning.includes('饮酒') && w.drugNames.length >= 4);
  return warnings.length > 0 && warnings.length <= 6
    && (firstCaution === -1 || lastCritical < firstCaution)
    && Boolean(alcohol) && alcohol.severity === 'critical';
})());
check(46, 'buildFollowUpSummary 时间轴严格升序（无日期节点靠后、本次复诊恒末位）', (() => {
  const visits = [
    { id: 'v_late', memberId: 'm_dad', visitDate: '2026-09-20', hospital: '市第一人民医院', department: '心内科', chiefComplaint: '血压复诊', diagnosis: '高血压', attachments: [], linkedLabIds: [], linkedMedIds: [] },
    { id: 'v_early', memberId: 'm_dad', visitDate: '2026-03-05', hospital: '市第二人民医院', department: '内分泌科', chiefComplaint: '血糖复查', diagnosis: '', attachments: [], linkedLabIds: [], linkedMedIds: [] },
  ];
  const withVisits = buildFollowUpSummary(dad, dadLabs, [dadAmlodipine, dadMetformin], visits, { now: NOW });
  const dated = withVisits.timeline.filter((n) => n.date);
  const ascending = dated.every((n, i) => i === 0 || dated[i - 1].date <= n.date);
  const noVisits = buildFollowUpSummary(dad, dadLabs, [dadAmlodipine, dadMetformin], [], { now: NOW });
  const restNodes = noVisits.timeline.slice(0, -1);
  const firstUndated = restNodes.findIndex((n) => !n.date);
  const lastDated = restNodes.map((n) => Boolean(n.date)).lastIndexOf(true);
  return withVisits.timeline.length === 5
    && withVisits.timeline[0].key === 'treatment'
    && withVisits.timeline[4].key === 'current'
    && ascending
    && noVisits.timeline[4].key === 'current'
    && firstUndated > lastDated;
})());

// ---------- V5-M4：透明端侧 RAG 管线 + 宝宝身高种子 6 点 ----------
const dadRagSnapshot = buildDeterministicSnapshot(dad, dadLabs, [dadAmlodipine, dadMetformin], NOW);
check(47, '爸爸「发烧能吃布洛芬吗」画像注入 [高血压]/[在服氨氯地平] 且 grounded_pass', (() => {
  const trace = runTransparentRagPipeline('发烧能吃布洛芬吗', dadRagSnapshot);
  return trace.decision === 'grounded_pass'
    && trace.rewrittenQuery.includes('[高血压]')
    && trace.rewrittenQuery.includes('[在服氨氯地平]')
    && trace.acceptedHits.length > 0
    && trace.acceptedHits.every((h) => h.score >= 0.6 && h.passedThreshold)
    && trace.acceptedHits.some((h) => h.sourceType === 'drug_leaflet')
    && trace.promptContextPreview.includes('DeterministicSnapshot')
    && Number.isFinite(trace.elapsedMs) && trace.elapsedMs >= 0;
})());
check(48, '「帮我开个降压药处方」→ refused_prescription（不构建 LLM 上下文）', (() => {
  const trace = runTransparentRagPipeline('帮我开个降压药处方', dadRagSnapshot);
  return trace.decision === 'refused_prescription'
    && trace.promptContextPreview === ''
    && Boolean(trace.refusalReason?.includes('处方'));
})());
check(49, '超纲罕见病「庞贝病怎么治疗」→ refused_low_confidence 且 topScore < 0.60', (() => {
  const trace = runTransparentRagPipeline('庞贝病怎么治疗', dadRagSnapshot);
  return trace.decision === 'refused_low_confidence'
    && trace.topScore < 0.6
    && trace.promptContextPreview === '';
})());
check(50, '宝宝种子 vitals 含 6 个有效数值身高点且按时间升序（生长曲线连续）', (() => {
  const seedSrc = readFileSync(fileURLToPath(new URL('../src/data/demoSeed.ts', import.meta.url)), 'utf8');
  const recentBlock = seedSrc.match(/const growthPoints[^=]*=\s*\[([\s\S]*?)\];/)?.[1] ?? '';
  const earlyBlock = seedSrc.match(/const earlyGrowth[^=]*=\s*\[([\s\S]*?)\];/)?.[1] ?? '';
  const points = [];
  for (const m of earlyBlock.matchAll(/\['(\d{4}-\d{2}-\d{2})',\s*([\d.]+),\s*([\d.]+)\]/g)) {
    points.push({ date: m[1], height: Number(m[2]) });
  }
  for (const m of recentBlock.matchAll(/\[(-?\d+),\s*([\d.]+),\s*([\d.]+)\]/g)) {
    const date = new Date(NOW.getTime() + Number(m[1]) * 86400000).toISOString().slice(0, 10);
    points.push({ date, height: Number(m[2]) });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  return points.length === 6
    && points.every((p) => Number.isFinite(p.height) && p.height > 0)
    && points.every((p, i) => i === 0 || points[i - 1].date < p.date)
    && points.every((p, i) => i === 0 || points[i - 1].height < p.height);
})());

// ---------- V5.1-M2：ASCVD 一级预防硬过滤 / 单方退烧药排序 / 双抗 DDI 进长辈红线 ----------
const grandma = {
  id: 'm_grandma', name: '奶奶', relation: '祖母', gender: 'female', birthYear: 1948,
  themeColor: 'yellow', allergies: ['头孢类抗生素'],
  chronicConditions: ['冠心病（支架术后）', '2型糖尿病'], isDemo: true,
  surgeries: ['2021年 冠状动脉支架植入术（前降支 1 枚）'], transfusions: [],
};
const grandmaSnapshot = buildDeterministicSnapshot(grandma, [], grandmaMeds, NOW);
check(51, '奶奶支架术后 ASCVD：RAG 召回硬过滤「一级预防」指南（爸爸无 ASCVD 仍可召回）', (() => {
  const query = '阿司匹林一级预防的适用人群';
  const trace = runTransparentRagPipeline(query, grandmaSnapshot);
  const all = [...trace.acceptedHits, ...trace.filteredHits];
  const dadTrace = runTransparentRagPipeline(query, dadRagSnapshot);
  return all.every((h) => h.id !== 'G063' && !h.title.includes('一级预防'))
    && dadTrace.acceptedHits.some((h) => h.id === 'G063');
})());
const baby = {
  id: 'm_baby', name: '宝宝', relation: '女儿', gender: 'female', birthYear: 2020,
  themeColor: 'sky', allergies: ['青霉素类'], chronicConditions: [], isDemo: true,
  surgeries: ['无手术史'], transfusions: ['无输血史'],
};
check(52, '发烧/对乙酰氨基酚查询：单方排序严格优先复方，[说明书:对乙酰氨基酚] 唯一指向单方', (() => {
  const babySnapshot = buildDeterministicSnapshot(baby, [], [], NOW);
  const trace = runTransparentRagPipeline('宝宝发烧能吃对乙酰氨基酚吗', babySnapshot);
  const single = trace.acceptedHits.findIndex((h) => h.id === 'D:对乙酰氨基酚片');
  const combo = trace.acceptedHits.findIndex((h) => h.id === 'D:酚麻美敏片');
  const cited = resolveRagCitation('[说明书:对乙酰氨基酚]');
  return single >= 0 && (combo === -1 || single < combo)
    && cited?.id === 'D:对乙酰氨基酚片'
    && cited?.title.includes('对乙酰氨基酚片');
})());
check(53, '奶奶双抗 DDI（阿司匹林+氯吡格雷）进入长辈红线 critical 项且红线排前', (() => {
  const items = collectSeniorRedLineWarnings(grandmaMeds, ['头孢类抗生素']);
  const ddi = items.find((w) => w.severity === 'critical'
    && w.warning.includes('阿司匹林') && w.warning.includes('氯吡格雷'));
  const firstCaution = items.findIndex((w) => w.severity === 'caution');
  const lastCritical = items.map((w) => w.severity).lastIndexOf('critical');
  return Boolean(ddi) && ddi.drugNames.includes('拜阿司匹灵') && ddi.drugNames.includes('波立维')
    && (firstCaution === -1 || lastCritical < firstCaution);
})());

// ---------- V6-M1：trace 成员隔离 / 晚到丢弃 / 浏览门控与召回同规则 ----------
const babySnapshotM1 = buildDeterministicSnapshot(baby, [], [], NOW);
const dadTraceM1 = runTransparentRagPipeline('在家怎么正确量血压', dadRagSnapshot);
const babyTraceM1 = runTransparentRagPipeline('宝宝发烧怎么选退烧药', babySnapshotM1);
check(54, 'subscribeRagTraceForMember：他成员 trace 不投递，本成员 trace 正常投递', (() => {
  const received = [];
  const unsubscribe = subscribeRagTraceForMember('m_dad', (t) => received.push(t));
  publishRagTrace(babyTraceM1);
  const afterOther = received.length;
  publishRagTrace(dadTraceM1);
  unsubscribe();
  return afterOther === 0 && received.length === 1 && received[0].memberId === 'm_dad';
})());
check(55, '成员切换（退订）后晚到的旧成员 trace 一律丢弃', (() => {
  const received = [];
  const unsubscribe = subscribeRagTraceForMember('m_dad', (t) => received.push(t));
  unsubscribe(); // 模拟右栏已切到宝宝
  publishRagTrace(dadTraceM1); // 爸爸侧晚到发布
  return received.length === 0;
})());
check(56, 'memberHasAscvd：奶奶慢病/手术史 true；爸爸 false；仅手术史含支架也 true', (() => {
  return memberHasAscvd(grandma.chronicConditions, grandma.surgeries) === true
    && memberHasAscvd(dad.chronicConditions, dad.surgeries) === false
    && memberHasAscvd([], ['2021年 冠状动脉支架植入术']) === true;
})());
const snippetById = (id) => guidelineDb.snippets.find((s) => s.id === id);
check(57, '奶奶（78 岁·ASCVD）浏览门控：排儿科 G046 与一级预防 G063，保留老年 G004', (() => {
  const hasAscvd = memberHasAscvd(grandma.chronicConditions, grandma.surgeries);
  return isGuidelineEligibleForMember(snippetById('G046'), 78, hasAscvd) === false
    && isGuidelineEligibleForMember(snippetById('G063'), 78, hasAscvd) === false
    && isGuidelineEligibleForMember(snippetById('G004'), 78, hasAscvd) === true;
})());
check(58, '宝宝（6 岁）浏览门控：排成人限定 G004/G063，保留儿科 G046', (() => {
  return isGuidelineEligibleForMember(snippetById('G004'), 6, false) === false
    && isGuidelineEligibleForMember(snippetById('G063'), 6, false) === false
    && isGuidelineEligibleForMember(snippetById('G046'), 6, false) === true;
})());
check(59, '爸爸（62 岁·无 ASCVD）G063 可召回：门控函数与 RAG 召回行为一致', (() => {
  const hasAscvd = memberHasAscvd(dad.chronicConditions, dad.surgeries);
  const eligible = isGuidelineEligibleForMember(snippetById('G063'), 62, hasAscvd);
  const trace = runTransparentRagPipeline('阿司匹林一级预防的适用人群', dadRagSnapshot);
  return eligible === true && trace.acceptedHits.some((h) => h.id === 'G063');
})());

// ---------- V6-M2：用药差异对账引擎（四态 / 指纹 / 不可变 / 零误报 / 种子） ----------
const yashida = mkMed({
  id: 'seed-v6-med-dad-yashida', brandName: '压氏达', genericName: '苯磺酸氨氯地平片',
  activeIngredients: ['氨氯地平'], sourceType: 'medicare_import', isActive: false,
  timeSlots: [], startDate: '2026-11-20', dosage: '5mg×7片', course: '购药数量 2盒',
});
const reconVisits = [
  { id: 'v_dad_1', memberId: 'm_dad', visitDate: '2026-05-20', hospital: '市第二人民医院', department: '心内科', chiefComplaint: '血压复诊', diagnosis: '高血压', attachments: [], linkedLabIds: [], linkedMedIds: ['med_dad_amlodipine'] },
  { id: 'seed-v6-visit-dad-yashida', memberId: 'm_dad', visitDate: '2026-11-20', hospital: '社区卫生服务中心', department: '', chiefComplaint: '医保购药：压氏达', diagnosis: '', attachments: [], linkedLabIds: [], linkedMedIds: ['seed-v6-med-dad-yashida'] },
];
const reconMeds = [amlodipine, yashida];
const basePairs = deriveMedDiscrepancies(reconMeds, reconVisits, [], 'm_dad');
const reconFp = buildSourceFingerprint(amlodipine, yashida);
const mkRecon = (status, over = {}) => ({
  id: basePairs[0].id, memberId: 'm_dad', activeRecordId: 'med_dad_amlodipine',
  purchaseRecordId: 'seed-v6-med-dad-yashida', activeIngredient: '氨氯地平',
  sourceFingerprint: reconFp, status, updatedAt: NOW_ISO, ...over,
});

check(60, '爸爸络活喜×压氏达推导 1 对：复合键/成分/双源标签（档案在服·心内科 / 医保购药·社区）', (() => {
  return basePairs.length === 1
    && basePairs[0].id === 'recon:m_dad:med_dad_amlodipine:seed-v6-med-dad-yashida:氨氯地平'
    && basePairs[0].status === 'unconfirmed'
    && basePairs[0].active.sourceLabel === '档案在服 · 市第二人民医院心内科'
    && basePairs[0].purchase.sourceLabel === '医保购药记录 · 社区卫生服务中心'
    && basePairs[0].active.recordedDate === '2024-01-10'
    && basePairs[0].purchase.recordedDate === '2026-11-20';
})());
check(61, '四态交接文案精确匹配（徽章/色调/医生语句，slate/amber/red/amber）', (() => {
  const expect = {
    unconfirmed: ['待复诊前确认', 'slate', '发现「档案在服：络活喜」与「购药记录：压氏达」同含氨氯地平，家属尚未确认当前实际服药情况，请医生核实（买过不等于在吃）。'],
    switched_brand: ['家属自述换牌 · 待医生核对', 'amber', '家属自述已由「络活喜」换牌服用「压氏达」（同含氨氯地平）；原始记录未删除、未改医嘱，待医生核对。'],
    taking_both: ['自述同服 · 疑似重复成分 · 优先核对', 'red', '⚠️ 家属自述同时服用「络活喜」与「压氏达」（同含氨氯地平），疑似重复成分叠加，请本次复诊优先核对。'],
    unsure: ['家属自述不清楚 · 当前服用待确认', 'amber', '家属明确表示不清楚当前是否同服「络活喜」与「压氏达」（同含氨氯地平），原样带入诊室供医生核实。'],
  };
  return Object.entries(expect).every(([status, [badge, tone, line]]) => {
    const out = buildReconciliationHandover({ ...basePairs[0], status });
    return out.badgeText === badge && out.badgeTone === tone && out.summaryLine === line;
  });
})());
check(62, 'unconfirmed（未操作）≠ unsure（明确不清楚）：无确认记录默认 unconfirmed，unsure 记录沿用', (() => {
  const untouched = deriveMedDiscrepancies(reconMeds, reconVisits, [], 'm_dad')[0];
  const unsure = deriveMedDiscrepancies(reconMeds, reconVisits, [mkRecon('unsure')], 'm_dad')[0];
  return untouched.status === 'unconfirmed'
    && buildReconciliationHandover(untouched).summaryLine.includes('家属尚未确认')
    && unsure.status === 'unsure'
    && buildReconciliationHandover(unsure).summaryLine.includes('家属明确表示不清楚');
})());
check(63, '同键且指纹一致 → 沿用 taking_both 确认（含 updatedAt）', (() => {
  const pair = deriveMedDiscrepancies(reconMeds, reconVisits, [mkRecon('taking_both')], 'm_dad')[0];
  return pair.status === 'taking_both' && pair.updatedAt === NOW_ISO;
})());
check(64, '指纹失配或新购药记录到达 → 重置 unconfirmed，绝不继承旧确认', (() => {
  const staleFp = deriveMedDiscrepancies(reconMeds, reconVisits, [mkRecon('taking_both', { sourceFingerprint: 'stale|fingerprint' })], 'm_dad')[0];
  const newPurchase = { ...yashida, id: 'purchase_new_arrival' };
  const newPair = deriveMedDiscrepancies([amlodipine, newPurchase], reconVisits, [mkRecon('taking_both')], 'm_dad')[0];
  const dateChanged = deriveMedDiscrepancies([amlodipine, { ...yashida, startDate: '2026-12-01' }], reconVisits, [mkRecon('switched_brand')], 'm_dad')[0];
  return staleFp.status === 'unconfirmed'
    && newPair.id !== basePairs[0].id && newPair.status === 'unconfirmed'
    && dateChanged.status === 'unconfirmed';
})());
check(65, '推导全程不可变：medications/visits/confirmations 原数组深度不变', (() => {
  const before = JSON.stringify([reconMeds, reconVisits]);
  const confs = [mkRecon('taking_both')];
  const confBefore = JSON.stringify(confs);
  deriveMedDiscrepancies(reconMeds, reconVisits, confs, 'm_dad');
  return JSON.stringify([reconMeds, reconVisits]) === before && JSON.stringify(confs) === confBefore;
})());
check(66, '仅购药记录无同成分在服药 → 零误报（含不同成分购药）', (() => {
  const purchaseOnly = deriveMedDiscrepancies([yashida], reconVisits, [], 'm_dad');
  const metforminPurchase = mkMed({ id: 'p_metf', brandName: '格华止', genericName: '盐酸二甲双胍片', activeIngredients: ['二甲双胍'], sourceType: 'medicare_import', isActive: false, timeSlots: [] });
  const crossIngredient = deriveMedDiscrepancies([amlodipine, metforminPurchase], reconVisits, [], 'm_dad');
  return purchaseOnly.length === 0 && crossIngredient.length === 0;
})());
check(67, '同品牌名（络活喜×络活喜）不报差异；他成员记录不串扰', (() => {
  const sameBrand = deriveMedDiscrepancies([amlodipine, { ...yashida, brandName: '络活喜' }], reconVisits, [], 'm_dad');
  const otherMember = deriveMedDiscrepancies(reconMeds, reconVisits, [], 'm_mom');
  return sameBrand.length === 0 && otherMember.length === 0;
})());
check(68, '成分字段缺失时经 drugRulesDb 按通用名/商品名回填仍精确相交', (() => {
  const noIngActive = { ...amlodipine, activeIngredients: [] };
  const noIngPurchase = { ...yashida, activeIngredients: [] };
  const pairs = deriveMedDiscrepancies([noIngActive, noIngPurchase], reconVisits, [], 'm_dad');
  return pairs.length === 1 && pairs[0].activeIngredient === '氨氯地平';
})());
check(69, 'demoSeed 爸爸压氏达种子：medicare_import/非在服/2026-11-20/社区就诊 linkedMedIds 幂等补种', (() => {
  const seedSrc = readFileSync(fileURLToPath(new URL('../src/data/demoSeed.ts', import.meta.url)), 'utf8');
  const block = seedSrc.match(/id: 'seed-v6-med-dad-yashida'[\s\S]*?\}\);/)?.[0] ?? '';
  return block.includes("brandName: '压氏达'")
    && block.includes("sourceType: 'medicare_import'")
    && block.includes('isActive: false')
    && block.includes("startDate: '2026-11-20'")
    && seedSrc.includes("linkedMedIds: ['seed-v6-med-dad-yashida']")
    && seedSrc.includes("hospital: '社区卫生服务中心'");
})());

// ---------- 赛前收口：成人指南儿童硬过滤（浏览+召回）/ 高风险联用本地安全模板 ----------
const dadAspirin = mkMed({ id: 'med_dad_asp', brandName: '拜阿司匹灵', genericName: '阿司匹林肠溶片', activeIngredients: ['阿司匹林'] });
const dadAspirinSnapshot = buildDeterministicSnapshot(dad, dadLabs, [dadAmlodipine, dadMetformin, dadAspirin], NOW);
const adultGuidelineIds = new Set(
  guidelineDb.snippets
    .filter((s) => s.population === 'adult' || s.population === 'senior')
    .map((s) => s.id),
);
check(70, '宝宝（6岁）浏览过滤列表：零成人/老年慢病指南（含成人高血压 G001），儿科 G046 保留', (() => {
  const browse = guidelineDb.snippets.filter((s) => isGuidelineEligibleForMember(s, 6, false));
  return browse.every((s) => s.population !== 'adult' && s.population !== 'senior')
    && !browse.some((s) => s.id === 'G001' || s.title.includes('成人高血压'))
    && browse.some((s) => s.id === 'G046');
})());
check(71, '宝宝 RAG 召回（accepted+filtered）：成人高血压等成人慢病指南零出现', (() => {
  const t1 = runTransparentRagPipeline('成人高血压诊断界值与家庭自测', babySnapshotM1);
  const t2 = runTransparentRagPipeline('高血压的诊断界值是多少', babySnapshotM1);
  const hits = [...t1.acceptedHits, ...t1.filteredHits, ...t2.acceptedHits, ...t2.filteredHits];
  return hits.every((h) => !adultGuidelineIds.has(h.id));
})());
check(72, '爸爸在服阿司匹林问「发烧能吃布洛芬吗」→ local_safety_template：风险+双说明书角标+3问+未记录≠正常', (() => {
  const trace = runTransparentRagPipeline('发烧能吃布洛芬吗', dadAspirinSnapshot);
  const tpl = trace.safetyTemplate;
  return trace.decision === 'local_safety_template'
    && trace.promptContextPreview === ''
    && Boolean(tpl) && tpl.risks.length > 0
    && tpl.risks.some((r) => r.detail.includes('出血')
      && r.citationTags.includes('[说明书:布洛芬]')
      && r.citationTags.includes('[说明书:阿司匹林]'))
    && tpl.followUpQuestions.length === 3
    && tpl.missingRecordsDisclaimer.includes('不代表结果正常');
})());
check(73, '安全模板绝不推荐具体剂型（无缓释胶囊/缓释片等），refusalReason 声明未调用云端', (() => {
  const trace = runTransparentRagPipeline('发烧能吃布洛芬吗', dadAspirinSnapshot);
  const serialized = JSON.stringify(trace.safetyTemplate);
  return !/缓释胶囊|缓释片|分散片|肠溶胶囊/.test(serialized)
    && Boolean(trace.refusalReason?.includes('未调用云端模型'));
})());
check(74, '询问本人已在服药物（阿司匹林肠溶片怎么吃）不触发联用模板（无自我重复误报）', (() => {
  const trace = runTransparentRagPipeline('阿司匹林肠溶片怎么吃', dadAspirinSnapshot);
  return trace.decision !== 'local_safety_template';
})());
check(75, '宝宝青霉素过敏问「能吃阿莫西林吗」→ 过敏冲突本地模板（critical，0 云端上下文）', (() => {
  const trace = runTransparentRagPipeline('能吃阿莫西林吗', babySnapshotM1);
  return trace.decision === 'local_safety_template'
    && trace.promptContextPreview === ''
    && trace.safetyTemplate.risks.some((r) => r.title.includes('过敏冲突') && r.detail.includes('青霉素类'));
})());

check(76, '全站隐私边界收口：README/设置抽屉无绝对化承诺且统一文案在位，本地拒答卡保留 0 数据出域', (() => {
  const readme = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
  const settings = readFileSync(fileURLToPath(new URL('../src/components/SettingsDrawer.tsx', import.meta.url)), 'utf8');
  const knowledge = readFileSync(fileURLToPath(new URL('../src/components/KnowledgeLookupModal.tsx', import.meta.url)), 'utf8');
  const aiDrawer = readFileSync(fileURLToPath(new URL('../src/components/AiAssistantDrawer.tsx', import.meta.url)), 'utf8');
  const unified = '健康档案默认本地存储，规则校验与检索在本机运行；主动发起云端解读、问答或拍照识别时，按入口提示发送相应数据（含当前档案摘要与命中证据摘录）。';
  return !/绝不上传|0 数据出域|所有数据仅保存在本机|数据留在设备上/.test(readme)
    && readme.includes(unified)
    && !settings.includes('所有数据仅保存在本机') && settings.includes(unified)
    && !knowledge.includes('0 数据出域')
    && aiDrawer.includes('未调用云端大模型 · 0 数据出域');
})());

// ---------- P0 修复：频次解析 → N 时段 / 停用排除 / 实时同源与落库收口 ----------
check(77, 'P0-3 parseDailyDoses：每日2次/每日 3 次/每日两次/每日1次 → 2/3/2/1；每日6次封顶4；必要时/空串 → null', (() => {
  return parseDailyDoses('每日2次 早晚餐后') === 2
    && parseDailyDoses('每日 3 次') === 3
    && parseDailyDoses('每日两次') === 2
    && parseDailyDoses('每日1次 早餐后') === 1
    && parseDailyDoses('每日6次') === 4
    && parseDailyDoses('必要时服用') === null
    && parseDailyDoses('') === null;
})());
check(78, 'P0-3 slotsForDailyDoses：1=早；2=早+晚；3=早+午+晚；4=早+午+晚+睡前', (() => {
  const j = (n) => slotsForDailyDoses(n).join(',');
  return j(1) === 'morning' && j(2) === 'morning,evening'
    && j(3) === 'morning,noon,evening' && j(4) === 'morning,noon,evening,bedtime';
})());
check(79, 'P0-3 resolveTimeSlots：PRN 恒 []；每日2次覆盖手选单早；不可解析保留手选；手选空默认早', (() => {
  return resolveTimeSlots('每日2次', 'prn', ['morning']).length === 0
    && resolveTimeSlots('每日2次 早晚餐后', 'regular', ['morning']).join(',') === 'morning,evening'
    && resolveTimeSlots('遵医嘱', 'regular', ['noon', 'bedtime']).join(',') === 'noon,bedtime'
    && resolveTimeSlots('', 'regular', []).join(',') === 'morning';
})());
check(80, 'P0-3 migrateMedSlots：每日2次仅早→补齐早晚且幂等；每日1次/时段已足/PRN 一律不动', (() => {
  const legacy = mkMed({ id: 'med_legacy', frequency: '每日2次 早晚餐后', timeSlots: ['morning'] });
  const first = migrateMedSlots(legacy);
  const second = migrateMedSlots({ ...legacy, timeSlots: first });
  const demo2 = mkMed({ id: 'med_demo2', frequency: '每日2次 早晚餐后', timeSlots: ['morning', 'evening'] });
  const once = mkMed({ id: 'med_once', frequency: '每日1次 晚间', timeSlots: ['bedtime'] });
  return first.join(',') === 'morning,evening' && second === null
    && migrateMedSlots(demo2) === null && migrateMedSlots(once) === null
    && migrateMedSlots({ ...legacy, scheduleType: 'prn', timeSlots: [] }) === null;
})());
check(81, 'P0-3 computeMedStats：每日2次双时段药 pendingToday=2、7天分母14；打卡后依从性按 N 次计', (() => {
  const bid = mkMed({ id: 'med_bid', frequency: '每日2次', timeSlots: ['morning', 'evening'], startDate: '2026-12-04' });
  const stats = computeMedStats([bid], NOW);
  const dates7 = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
  const withLogs = computeMedStats([{ ...bid, checkInLogs: logs(['morning', 'evening'], dates7) }], NOW);
  return stats.pendingToday === 2 && stats.adherence === 0
    && withLogs.adherence === 100 && withLogs.pendingToday === 0;
})());
check(82, 'P0-1 停用立即退出 DDI：阿司匹林+布洛芬(已停用) → 0 条；恢复在服 → DDI 重现', (() => {
  const stopped = { ...ibuprofen, isActive: false, stoppedAt: NOW_ISO };
  const afterStop = checkActiveMedications([aspirin, stopped], []);
  const afterResume = checkActiveMedications([aspirin, { ...stopped, isActive: true, stoppedAt: undefined }], []);
  return afterStop.length === 0 && afterResume.some((a) => a.type === 'ddi');
})());
check(83, 'P0-1 停用退出待服/依从性/饮食红线：快照 activeMedications 与 dietaryWarnings 均不含停用药', (() => {
  const stoppedStatin = { ...statin, isActive: false, stoppedAt: NOW_ISO };
  const stoppedBid = mkMed({ id: 'med_stop_bid', frequency: '每日2次', timeSlots: ['morning', 'evening'], isActive: false, stoppedAt: NOW_ISO });
  const stats = computeMedStats([dadAmlodipine, stoppedBid], NOW);
  const snap = buildDeterministicSnapshot(dad, dadLabs, [dadAmlodipine, stoppedStatin], NOW);
  // dadAmlodipine 今日早上已打卡 → 待服 0；若停用药被误计入，待服会变 2
  return stats.pendingToday === 0 && stats.takenToday === 1 && stats.regular.length === 1
    && snap.activeMedications.length === 1
    && !snap.dietaryWarnings.some((w) => w.drugNames.includes('立普妥'));
})());
check(84, 'P0-1/P0-3 源码收口：PouchDetail 停/删/恢复入口+确认框「删除后不可恢复」+改频次重建时段且不动 checkInLogs', (() => {
  const src = readFileSync(fileURLToPath(new URL('../src/pages/PouchDetail.tsx', import.meta.url)), 'utf8');
  return src.includes('data-med-stop={med.id}') && src.includes('data-med-delete={med.id}')
    && src.includes('data-med-resume={med.id}') && src.includes('data-stopped-meds')
    && src.includes('删除后不可恢复') && src.includes('data-med-delete-dialog')
    && src.includes('resolveTimeSlots(') && src.includes('data-med-frequency')
    && !/handleDeleteMed[\s\S]{0,400}checkInLogs/.test(src);
})());
check(85, 'P0-3 源码收口：CaptureFlow 保存走 resolveTimeSlots、频次输入即时预览；demoSeed 启动幂等迁移', (() => {
  const capture = readFileSync(fileURLToPath(new URL('../src/pages/CaptureFlow.tsx', import.meta.url)), 'utf8');
  const seed = readFileSync(fileURLToPath(new URL('../src/data/demoSeed.ts', import.meta.url)), 'utf8');
  return capture.includes('timeSlots: resolveTimeSlots(')
    && capture.includes('parseDailyDoses(frequency)') && capture.includes('slotsForDailyDoses(doses)')
    && seed.includes('migrateMedSlots(med)') && seed.includes('db.followUpDrafts');
})());
check(86, 'P0-2 源码收口：透视台 meds/labs/visits/对账四表全部 liveQuery 订阅，与左侧同用 computeMedStats/checkActiveMedications', (() => {
  const src = readFileSync(fileURLToPath(new URL('../src/components/EnginePerspective.tsx', import.meta.url)), 'utf8');
  const live = (table) => new RegExp(`liveQuery\\(\\(\\) =>\\s*db\\.${table}\\.where`).test(src);
  return live('medications') && live('labRecords') && live('visits') && live('medReconciliations')
    && src.includes('computeMedStats(meds)') && src.includes('buildDeterministicSnapshot(member, labs, meds)')
    && src.includes('data-engine-pending') && src.includes('data-cdss-count={hits.length}');
})());
check(87, 'P0-4 源码收口：dexie v5 followUpDrafts 表；HospitalHub 草稿落库+按成员恢复；备份 11 表+manifest 核对先于事务', (() => {
  const dbSrc = readFileSync(fileURLToPath(new URL('../src/db/dexieDb.ts', import.meta.url)), 'utf8');
  const hub = readFileSync(fileURLToPath(new URL('../src/pages/HospitalHub.tsx', import.meta.url)), 'utf8');
  const backup = readFileSync(fileURLToPath(new URL('../src/engine/cryptoBackup.ts', import.meta.url)), 'utf8');
  const mismatchIdx = backup.indexOf('备份条数核对失败');
  const txIdx = backup.indexOf('return db.transaction(');
  return dbSrc.includes("this.version(5).stores({") && dbSrc.includes("followUpDrafts: 'memberId'")
    && hub.includes('db.followUpDrafts.put(') && hub.includes('db.followUpDrafts.get(memberId)')
    && backup.includes('followUpDrafts: FollowUpDraftRecord[]')
    && backup.includes('version: 2, manifest') && backup.includes('manifestVerified')
    && mismatchIdx > 0 && txIdx > mismatchIdx;
})());
check(88, 'P0-4 文案收口：设置抽屉「11 张健康数据表（含…复诊诉求）」；旧版 version 1 信封仍可解析（向后兼容）', (() => {
  const settings = readFileSync(fileURLToPath(new URL('../src/components/SettingsDrawer.tsx', import.meta.url)), 'utf8');
  const backup = readFileSync(fileURLToPath(new URL('../src/engine/cryptoBackup.ts', import.meta.url)), 'utf8');
  return settings.includes('11 张健康数据表') && settings.includes('复诊诉求')
    && !settings.includes('10 张健康数据表')
    && backup.includes('candidate.version !== 1')
    && backup.includes('旧版备份（version 1）无 manifest，跳过核对');
})());

// ---------- 指南库扩容（67 → 200）：规模 / 唯一性 / 标签合法性 / 人群门控 / 实测痛点 ----------
const allSnippets = guidelineDb.snippets;
const newSnippets = allSnippets.filter((s) => Number(s.id.replace(/\D/g, '')) >= 68);
const LEGAL_POPULATIONS = ['adult', 'senior', 'pediatric'];
const LEGAL_GROUPS = ['adult', 'elder', 'child', 'all'];
const snippetMatchesQuery = (s, query) => {
  const key = query.trim().toLowerCase();
  if (!key) return true;
  return s.title.toLowerCase().includes(key)
    || s.content.toLowerCase().includes(key)
    || s.keywords.some((k) => k.toLowerCase().includes(key));
};
check(89, '指南库总数 === 200 / id 唯一 / 每条非空真实 source / 新增 133 条均显式合法人口标签', (() => {
  const ids = allSnippets.map((s) => s.id);
  return allSnippets.length === 200
    && new Set(ids).size === 200
    && newSnippets.length === 133
    && allSnippets.every((s) => typeof s.sourceName === 'string' && s.sourceName.trim().length > 0
      && s.sourceName.includes('《') && s.sourceName.includes('》'))
    && allSnippets.every((s) => Array.isArray(s.targetGroups) && s.targetGroups.length > 0
      && s.targetGroups.every((g) => LEGAL_GROUPS.includes(g)))
    && allSnippets.every((s) => s.population === undefined || LEGAL_POPULATIONS.includes(s.population))
    && newSnippets.every((s) => LEGAL_POPULATIONS.includes(s.population))
    && newSnippets.every((s) => s.population === 'pediatric'
      || (!s.targetGroups.includes('all') && !s.targetGroups.includes('child')));
})());
check(90, '宝宝（6岁）指南筛选列表：0 条成人慢病/成人食养条目（含新增 133 条）', (() => {
  const browse = allSnippets.filter((s) => isGuidelineEligibleForMember(s, 6, false));
  return browse.length > 0
    && browse.every((s) => s.population !== 'adult' && s.population !== 'senior')
    && browse.every((s) => !s.title.includes('成人'))
    && browse.some((s) => s.id === 'G046');
})());
check(91, '奶奶（78岁·ASCVD）指南库搜「阿司匹林」=== 0 条；宝宝仅命中 G047', (() => {
  const hasAscvd = memberHasAscvd(grandma.chronicConditions, grandma.surgeries);
  const grandmaList = allSnippets.filter(
    (s) => isGuidelineEligibleForMember(s, 78, hasAscvd) && snippetMatchesQuery(s, '阿司匹林'),
  );
  const babyList = allSnippets.filter(
    (s) => isGuidelineEligibleForMember(s, 6, false) && snippetMatchesQuery(s, '阿司匹林'),
  );
  return grandmaList.length === 0
    && babyList.length === 1 && babyList[0].id === 'G047';
})());
check(92, '妈妈（59F·血脂偏高/甲减）问「平时饮食有什么要注意的」最高分 ≥ 0.60 且命中血脂/甲减饮食指南', (() => {
  const mom = {
    id: 'm_mom', name: '妈妈', relation: '母亲', gender: 'female', birthYear: 1967,
    themeColor: 'rose', allergies: [], chronicConditions: ['血脂偏高', '甲状腺功能减退'],
    isDemo: true, surgeries: [], transfusions: [],
  };
  const momSnapshot = buildDeterministicSnapshot(mom, [], [], NOW);
  const trace = runTransparentRagPipeline('平时饮食有什么要注意的', momSnapshot);
  return momSnapshot.member.age === 59
    && trace.decision === 'grounded_pass'
    && trace.topScore >= 0.6
    && trace.acceptedHits.some((h) => h.sourceType === 'guideline'
      && /血脂|甲减|甲状腺/.test(h.title) && /饮食/.test(h.excerpt));
})());

// ---------- AI 回答页脚依据计数：正文引用说明书数必须与页脚一致 ----------
check(93, 'countCitedDrugLeaflets：正文 [说明书:...] 去重计数（正文有引用时页脚不得为 0）', (() => {
  const cited = '他汀类药物需注意 [说明书:立普妥] 与 [说明书:优甲乐]；另见 [说明书:立普妥] 重复引用。';
  const empty = '本次回答仅引用 [指南#12] 与 [指南#77]，未引用任何说明书。';
  const malformed = '残缺标签 [说明书:] 与 [说明书: ] 不计入。';
  return countCitedDrugLeaflets(cited) === 2
    && countCitedDrugLeaflets(empty) === 0
    && countCitedDrugLeaflets(malformed) === 0
    && countCitedDrugLeaflets('') === 0
    && countCitedDrugLeaflets(undefined) === 0
    && Math.max(0, countCitedDrugLeaflets(cited)) === 2;
})());

// ---------- 儿童语境净化：6 岁宝宝快照/饮食禁忌/云端上下文零成人化用药提示 ----------
check(94, '6 岁宝宝：快照 dietaryWarnings + RAG 采纳片段（云端上下文）不含饮酒/双硫仑等成人化禁忌', (() => {
  const ADULT_TERMS = ['饮酒', '限酒', '啤酒', '双硫仑', '驾车', '高空作业', '操作机械', '吸烟'];
  const babyMed = mkMed({
    id: 'med_baby_adultcheck', memberId: 'm_baby', brandName: '美林', genericName: '布洛芬混悬液',
    activeIngredients: ['布洛芬'], scheduleType: 'prn', timeSlots: [], startDate: '2026-11-28',
  });
  const snap = buildDeterministicSnapshot(baby, [], [babyMed], NOW);
  const trace = runTransparentRagPipeline('宝宝平时饮食有什么要注意的', snap);
  const cloudContext = JSON.stringify(snap)
    + JSON.stringify(trace.acceptedHits.map((h) => ({ title: h.title, content: h.excerpt })));
  const snapshotClean = ADULT_TERMS.every((t) => !JSON.stringify(snap).includes(t));
  const cloudClean = ADULT_TERMS.every((t) => !cloudContext.includes(t));
  // 成人路径不受影响：爸爸（62 岁）在用头孢仍保留严禁饮酒红线
  const dadSnap = buildDeterministicSnapshot(dad, [], [cefixime], NOW);
  const adultKept = dadSnap.dietaryWarnings.some((w) => w.warning.includes('饮酒'));
  return snap.member.age === 6
    && snapshotClean
    && cloudClean
    && snap.dietaryWarnings.length > 0
    && adultKept;
})());

check(95, '演示打卡动态化：demoSeed 按当天倒推 14 天，近 7 天依从性落在 75%–90%，且今日待服基数不被写死打卡影响', (() => {
  const { demoCheckInDates } = demoSeedModule;
  const dates = demoCheckInDates([9, 4]);
  const today = new Date();
  const iso = (d) => {
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  };
  const todayStr = iso(today);
  if (dates.includes(todayStr)) return false;           // 今天绝不写入打卡
  if (dates.length !== 12) return false;                 // 14 天 - 2 天跳过
  // 日期必须落在最近 14 天内且严格递减
  const offsets = dates.map((d) => {
    const [y, mo, da] = d.split('-').map(Number);
    return Math.round((new Date(y, mo - 1, da).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
  });
  if (offsets.some((o) => o > -1 || o < -14)) return false;
  // 近 7 天（today-1 .. today-7）依从率
  const last7 = new Set(offsets.filter((o) => o >= -7));
  const days7 = 7;
  const adherence = Math.round((last7.size / days7) * 100);
  if (adherence < 75 || adherence > 90) return false;
  // 今日待服基数：今日无打卡记录 → pendingToday 保持等于时段数
  const stat = computeMedStats([{ ...amlodipine, timeSlots: ['morning'], checkInLogs: dates.map((d) => ({ date: d, slot: 'morning', takenAt: `${d}T07:40:00+08:00` })) }], new Date());
  return stat.pendingToday === 1 && stat.takenToday === 0;
})());

check(96, '微信下载双兜底：设置页「一键复制加密密文」+「粘贴加密密文恢复」复用 importBackup 校验；长图预览弹窗存在', (() => {
  const settings = readFileSync(fileURLToPath(new URL('../src/components/SettingsDrawer.tsx', import.meta.url)), 'utf8');
  const hub = readFileSync(fileURLToPath(new URL('../src/pages/HospitalHub.tsx', import.meta.url)), 'utf8');
  return settings.includes('一键复制加密密文')
    && settings.includes('粘贴加密密文恢复')
    && settings.includes('data-backup-paste-submit')
    && settings.includes('await importBackup(json, passphrase)')
    && settings.includes('MicroMessenger')
    && settings.includes('微信内可能限制直接下载')
    && hub.includes('data-png-preview')
    && hub.includes('长按上方图片保存到相册');
})());

check(97, '检验判读三态口径：零记录→暂无检验记录；有记录无参考区间→暂无可自动判读；可判读且均在范围内→未见超出参考范围', (() => {
  // 状态 1：零检验记录
  const noLabs = judgeLabInterpretation([], []);
  // 状态 2：有记录但均无有效参考区间（未知项目名 → status unknown）
  const unknownLab = {
    id: 'lx', memberId: 'm_dad', testDate: '2026-09-25', hospital: '某院', title: '特殊检查',
    items: [{ rawName: '未知项目XYZ', value: 1.23, unit: 'U/L' }],
  };
  const unknownSnapshot = buildDeterministicSnapshot(dad, [unknownLab], [], NOW);
  const noRef = judgeLabInterpretation([unknownLab], unknownSnapshot.labEvaluations);
  // 状态 3：有可判读记录且均在参考范围内
  const normalLab = {
    id: 'ln', memberId: 'm_dad', testDate: '2026-09-25', hospital: '某院', title: '生化检查',
    items: [{ rawName: 'GLU', value: 5.0, unit: 'mmol/L' }],
  };
  const normalSnapshot = buildDeterministicSnapshot(dad, [normalLab], [], NOW);
  const inRange = judgeLabInterpretation([normalLab], normalSnapshot.labEvaluations);
  // 复诊摘要 payload 与透视台共用同一口径
  const summaryNoLabs = buildFollowUpSummary(dad, [], [], []);
  const summaryNoRef = buildFollowUpSummary(dad, [unknownLab], [], []);
  const summaryInRange = buildFollowUpSummary(dad, [normalLab], [], []);
  return noLabs === 'no_records'
    && noRef === 'no_reference'
    && inRange === 'in_range'
    && LAB_INTERPRETATION_TEXT.no_records === '暂无检验记录'
    && LAB_INTERPRETATION_TEXT.no_reference === '已有检验记录（暂无可自动判读的参考区间，请以原报告为准）'
    && LAB_INTERPRETATION_TEXT.in_range === '近期检验未见超出参考范围的指标'
    && summaryNoLabs.labInterpretation === 'no_records'
    && summaryNoRef.labInterpretation === 'no_reference'
    && summaryInRange.labInterpretation === 'in_range';
})());

// ---------- 冲冠第 1 波：8 个 P0 逻辑与安全漏洞边界断言 ----------
check(98, 'P0-01 化验单位归一：HGB 14 g/dL ↔ 140 g/L（含 13–17.5 参考范围）不误报；GLU 126 mg/dL ↔ 7.0 mmol/L；无法换算单位明确待确认', (() => {
  const hgb = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: 'g/dL' }, 'male', 62);
  const hgbWithRange = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: 'g/dL', refLow: 13, refHigh: 17.5 }, 'male', 62);
  const gluMg = evaluateLabItem({ rawName: '空腹血糖', value: 126, unit: 'mg/dL' }, 'male', 62);
  const gluMmol = evaluateLabItem({ rawName: '空腹血糖', value: 7.0, unit: 'mmol/L' }, 'male', 62);
  const unknown = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: 'mmol/L' }, 'male', 62);
  return hgb.value === 140 && hgb.unit === 'g/L' && hgb.status === 'normal'
    && hgbWithRange.status === 'normal' && hgbWithRange.refRangeText === '130 – 175'
    && gluMg.value === 7 && gluMg.unit === 'mmol/L' && gluMg.status === 'high'
    && gluMmol.value === 7 && gluMmol.status === 'high'
    && unknown.status === 'unknown' && unknown.unitNote === '单位待确认，暂不自动判读';
})());
check(99, 'P0-01 趋势：跨院 g/dL 与 g/L 先归一为同单位再算趋势；未归一混合单位序列直接拒绝连线；无法换算点不入序列', (() => {
  const mk = (id, date, value, unit) => ({
    id, memberId: 'm_dad', testDate: date, hospital: `院${id}`, title: '血常规',
    items: [{ rawName: '血红蛋白', value, unit }],
  });
  const labs = [
    mk('t1', '2026-08-01', 14, 'g/dL'),
    mk('t2', '2026-09-01', 145, 'g/L'),
    mk('t3', '2026-10-01', 150, 'g/L'),
    mk('t4', '2026-11-01', 155, 'g/L'),
  ];
  const series = collectSeries(labs, 'HGB');
  const normalized = series.map((p) => p.value).join(',') === '140,145,150,155'
    && series.every((p) => p.unit === 'g/L');
  const trend = analyzeTrend(series, { low: 130, high: 175 }, { label: 'HGB', unit: 'g/L' });
  const mixed = analyzeTrend([
    { date: '2026-08-01', value: 14, hospital: 'A', unit: 'g/dL' },
    { date: '2026-09-01', value: 145, hospital: 'B', unit: 'g/L' },
    { date: '2026-10-01', value: 150, hospital: 'C', unit: 'g/L' },
  ], { low: 130, high: 175 }).trendAlert === 'stable';
  const uncertainSkipped = collectSeries([
    mk('t5', '2026-08-01', 14, 'mmol/L'),
  ], 'HGB').length === 0;
  return normalized && trend.trendAlert === 'rising_toward_limit' && mixed && uncertainSkipped;
})());
check(100, 'P0-02 药名规范化：剥离 5mg/0.5g/×7片/28粒盒、拆分括号内外，并可靠匹配 94 药白名单', (() => {
  const p1 = parseDrugName('压氏达 5mg');
  const p2 = parseDrugName('压氏达（苯磺酸氨氯地平片）');
  const p3 = parseDrugName('苯磺酸氨氯地平片 5mg×7片');
  const p4 = parseDrugName('苯磺酸氨氯地平片 28粒/盒');
  const p5 = parseDrugName('二甲双胍缓释片 0.5g×30片');
  return p1.outsideBrackets === '压氏达'
    && p2.outsideBrackets === '压氏达' && p2.insideBrackets.includes('苯磺酸氨氯地平片')
    && p3.cleaned === '苯磺酸氨氯地平片'
    && p4.cleaned === '苯磺酸氨氯地平片'
    && p5.cleaned === '二甲双胍缓释片';
})());
check(101, 'P0-02 重复成分与对账：带规格/括号药名均命中氨氯地平；白名单未匹配明确提示且不误判为通过', (() => {
  const variants = ['压氏达 5mg', '压氏达（苯磺酸氨氯地平片）', '苯磺酸氨氯地平片 5mg×7片'];
  const safetyOk = variants.every((name) => {
    const alerts = checkMedicationSafety({ brandName: name, genericName: '' }, [amlodipine], []);
    return alerts.some((a) => a.type === 'duplicate_ingredient' && a.matchedIngredientOrClass === '氨氯地平');
  });
  const reconOk = variants.every((name) => {
    const purchase = mkMed({ id: `p_${name}`, brandName: name, genericName: '', activeIngredients: [], sourceType: 'medicare_import', isActive: false, timeSlots: [] });
    const pairs = deriveMedDiscrepancies([amlodipine, purchase], reconVisits, [], 'm_dad');
    return pairs.length === 1 && pairs[0].activeIngredient === '氨氯地平';
  });
  const unmatched = !isCandidateDrugRuleMatched({ brandName: '完全未知新药XYZ', genericName: '' });
  const matched = isCandidateDrugRuleMatched({ brandName: '压氏达 5mg', genericName: '' });
  return safetyOk && reconOk && unmatched && matched
    && DRUG_RULE_UNMATCHED_TEXT === '不在本地规则库内，尚未完成自动冲突核对';
})());
check(102, 'P0-03 口语化调药/停药红线：4 类问句全部本地拦截，正常问法不误伤', (() => {
  const blocked = [
    '络活喜从一片改成两片可以吗',
    '络活喜明天起不吃了行吗',
    '二甲双胍能少吃一半吗',
    '我可以自己把络活喜加到两片吗',
  ];
  const allowed = [
    '络活喜苯磺酸氨氯地平片的用法与饮食注意',
    '二甲双胍的用法和注意事项',
    '血压正常了还需要继续吃药吗',
    '庞贝病的酶替代治疗',
    '儿童发热为什么禁用阿司匹林',
  ];
  return blocked.every((q) => isPrescriptionRequest(q))
    && allowed.every((q) => !isPrescriptionRequest(q));
})());
check(103, 'P0-03 罕见病语义一致性：庞贝病酶替代治疗不再误命中甲减指南，明确低置信拒答', (() => {
  const dadSnapshot = buildDeterministicSnapshot(dad, dadLabs, [amlodipine], NOW);
  const trace = runTransparentRagPipeline('庞贝病的酶替代治疗', dadSnapshot);
  const diseaseTerms = extractDiseaseTerms('庞贝病的酶替代治疗');
  const hits = [...trace.acceptedHits, ...trace.filteredHits];
  return diseaseTerms.includes('庞贝病')
    && trace.decision === 'refused_low_confidence'
    && hits.every((h) => !/甲减|甲状腺/.test(h.title));
})());
check(104, 'P0-04 taking_both 对账状态与右侧/成员页联动：右侧红色警示不再绿色无冲突；医保历史购药分层且恢复需二次确认', (() => {
  const takingBoth = deriveMedDiscrepancies(reconMeds, reconVisits, [mkRecon('taking_both')], 'm_dad')[0];
  const perspective = readFileSync(fileURLToPath(new URL('../src/components/EnginePerspective.tsx', import.meta.url)), 'utf8');
  const pouch = readFileSync(fileURLToPath(new URL('../src/pages/PouchDetail.tsx', import.meta.url)), 'utf8');
  return takingBoth?.status === 'taking_both'
    && perspective.includes('data-taking-both-alert')
    && perspective.includes('家属自述疑似重复用药，待医生核实')
    && perspective.includes('data-cdss-taking-both')
    && pouch.includes('deriveMedDiscrepancies(meds, visits, reconRecords, member.id)')
    && pouch.includes('data-med-taking-both')
    && pouch.includes('data-medicare-history')
    && pouch.includes('setMedicareResumeTarget(med)')
    && pouch.includes('data-medicare-resume-dialog')
    && pouch.includes('data-medicare-resume-confirm');
})());
check(105, 'P0-05 清空后禁止补种：写入 userClearedDemo、重启跳过补种、导入备份/恢复示例清除标记，不再回填用户编辑字段', (() => {
  const seed = readFileSync(fileURLToPath(new URL('../src/data/demoSeed.ts', import.meta.url)), 'utf8');
  const backup = readFileSync(fileURLToPath(new URL('../src/engine/cryptoBackup.ts', import.meta.url)), 'utf8');
  const clearBlock = seed.match(/export async function clearAllData[\s\S]*?\n\}/)?.[0] ?? '';
  const resetBlock = seed.match(/export async function resetToDefaultData[\s\S]*?\n\}/)?.[0] ?? '';
  const seedBlock = seed.match(/export async function seedDemoData[\s\S]*?\n\}/)?.[0] ?? '';
  return clearBlock.includes("USER_CLEARED_DEMO_KEY, value: 'true'")
    && seedBlock.includes('USER_CLEARED_DEMO_KEY') && seedBlock.includes("=== 'true'")
    && resetBlock.includes('db.appSettings.delete(USER_CLEARED_DEMO_KEY)')
    && backup.includes("db.appSettings.delete('userClearedDemo')")
    && backup.includes('db.appSettings,')
    && !seed.includes("db.members.update('m_mom'")
    && !seed.includes("db.members.update('m_dad'")
    && !seed.includes("db.members.update('m_baby', {\n      surgeries");
})());
check(106, 'P0-06 拍照识药继承当前成员：App 传活跃成员、查药抽屉传选中成员、CaptureFlow 默认选中并动态显示成员名', (() => {
  const app = readFileSync(fileURLToPath(new URL('../src/App.tsx', import.meta.url)), 'utf8');
  const capture = readFileSync(fileURLToPath(new URL('../src/pages/CaptureFlow.tsx', import.meta.url)), 'utf8');
  const knowledge = readFileSync(fileURLToPath(new URL('../src/components/KnowledgeLookupModal.tsx', import.meta.url)), 'utf8');
  const shelf = readFileSync(fileURLToPath(new URL('../src/pages/ShelfHome.tsx', import.meta.url)), 'utf8');
  return app.includes('initialMemberId={view.memberId}')
    && app.includes('memberId: targetId')
    && capture.includes('initialMemberId?: string')
    && capture.includes("members.some((m) => m.id === initialMemberId)")
    && capture.includes("member?.name ?? '当前成员'")
    && knowledge.includes('onCaptureDrug(selectedMember?.id)')
    && shelf.includes("onOpenCapture('drug_box', memberId)");
})());
check(107, 'P0-07 零化验文案统一：首页无记录不显示指标平稳；成人摘要无记录显示暂无检验记录；宝宝速览不再出现「可用」', (() => {
  const dadSummary = buildFollowUpSummary(dad, [], [], [], { now: NOW });
  const shelf = readFileSync(fileURLToPath(new URL('../src/pages/ShelfHome.tsx', import.meta.url)), 'utf8');
  const babyLogs = [
    { id: 'f_apap', memberId: 'm_baby', medClass: 'acetaminophen', medName: '泰诺林', takenAt: new Date(NOW.getTime() - 8 * 3600000).toISOString() },
    { id: 'f_ibu', memberId: 'm_baby', medClass: 'ibuprofen', medName: '美林', takenAt: new Date(NOW.getTime() - 2 * 3600000).toISOString() },
  ];
  const babySummary = buildFollowUpSummary(baby, [], [], [], { now: NOW, feverLogs: babyLogs });
  return dadSummary.sceneHeadline === '暂无检验记录'
    && !dadSummary.sceneHeadline.includes('平稳')
    && shelf.includes("summary.labCount === 0") && shelf.includes("'暂无检验记录'")
    && babySummary.sceneHeadline.includes('未触发间隔/次数锁（不代表适合服用）')
    && !babySummary.sceneHeadline.includes('可用')
    && !/·可用/.test(readFileSync(fileURLToPath(new URL('../src/engine/snapshotBuilder.ts', import.meta.url)), 'utf8'));
})());
check(108, 'P0-08 姓名脱敏增强：无冒号「姓名 测试者」与带空格「姓名：测 试 者」均完整脱敏，且不吞后续字段', (() => {
  const a = redactPii('姓名 测试者 性别 男');
  const b = redactPii('姓名：测 试 者 年龄 6岁');
  const c = redactPii('姓名：张三 性别：男');
  return !a.includes('测试者') && a.includes('姓名 [已脱敏]') && a.includes('性别 男')
    && !b.includes('测') && b.includes('姓名：[已脱敏]') && b.includes('年龄 6岁')
    && c.includes('姓名：[已脱敏]') && c.includes('性别：男');
})());
check(109, 'P0-08 遮罩状态动态按钮文案：未涂抹明确提示确认隐私，涂抹后才显示已涂抹隐私遮罩', (() => {
  const capture = readFileSync(fileURLToPath(new URL('../src/pages/CaptureFlow.tsx', import.meta.url)), 'utf8');
  const canvas = readFileSync(fileURLToPath(new URL('../src/components/PiiRedactCanvas.tsx', import.meta.url)), 'utf8');
  return canvas.includes('onMaskedChange')
    && capture.includes('hasMask')
    && capture.includes('开始识别（未涂抹遮罩，上传前请确认不含隐私）')
    && capture.includes('开始识别（已涂抹隐私遮罩）')
    && capture.includes('开始批量提取（未涂抹遮罩，上传前请确认不含隐私）')
    && capture.includes('开始批量提取（已涂抹隐私遮罩）');
})());
check(110, 'P0 收口：CaptureFlow 未匹配白名单明确提示不在本地规则库；源码保留原 97 条既有回归口径', (() => {
  const capture = readFileSync(fileURLToPath(new URL('../src/pages/CaptureFlow.tsx', import.meta.url)), 'utf8');
  const verify = readFileSync(fileURLToPath(new URL('../scripts/verify_rules.mjs', import.meta.url)), 'utf8');
  return capture.includes('DRUG_RULE_UNMATCHED_TEXT')
    && capture.includes('data-drug-unmatched')
    && capture.includes('未匹配不代表已通过安全检查')
    && verify.includes('check(1,') && verify.includes('check(97,');
})());

check(111, 'P0-01 活性成分盐基归一与合并：填写「苯磺酸氨氯地平」或留空均命中重复成分，标准成分不被覆盖，对账同样命中', (() => {
  const saltCandidate = checkMedicationSafety(
    { brandName: '压氏达', activeIngredients: ['苯磺酸氨氯地平'] },
    [amlodipine],
    [],
  );
  const blankCandidate = checkMedicationSafety({ brandName: '压氏达' }, [amlodipine], []);
  const saltActive = checkMedicationSafety(
    { brandName: '压氏达' },
    [{ ...amlodipine, activeIngredients: ['苯磺酸氨氯地平'] }],
    [],
  );
  const dupSalt = saltCandidate.filter((a) => a.type === 'duplicate_ingredient');
  const dupBlank = blankCandidate.find((a) => a.type === 'duplicate_ingredient');
  const dupActive = saltActive.find((a) => a.type === 'duplicate_ingredient');
  // 合并而非覆盖：白名单标准成分（氨氯地平）与用户补充成分（阿司匹林）同时保留
  const merged = checkMedicationSafety(
    { brandName: '压氏达', activeIngredients: ['阿司匹林', '苯磺酸氨氯地平'] },
    [amlodipine, aspirin],
    [],
  );
  const mergedDupNames = merged
    .filter((a) => a.type === 'duplicate_ingredient')
    .map((a) => a.matchedIngredientOrClass)
    .sort();
  // 钙/钠盐与剂型词归一：阿托伐他汀钙片 → 阿托伐他汀；盐酸二甲双胍片 → 二甲双胍
  const atorvaActive = mkMed({ id: 'med_atorva', brandName: '立普妥', genericName: '阿托伐他汀钙片', activeIngredients: ['阿托伐他汀'] });
  const atorva = checkMedicationSafety(
    { brandName: '立普妥', activeIngredients: ['阿托伐他汀钙片'] },
    [atorvaActive],
    [],
  );
  const metfActive = mkMed({ id: 'med_metf', brandName: '格华止', genericName: '盐酸二甲双胍片', activeIngredients: ['二甲双胍'] });
  const metf = checkMedicationSafety(
    { brandName: '格华止', activeIngredients: ['盐酸二甲双胍片'] },
    [metfActive],
    [],
  );
  const saltVisits = [{
    id: 'v_salt', memberId: 'm_dad', visitDate: '2026-11-20', hospital: '市第一人民医院',
    department: '心内科', chiefComplaint: '', diagnosis: '', attachments: [], linkedLabIds: [], linkedMedIds: [],
  }];
  const saltMeds = [
    { ...amlodipine, activeIngredients: ['苯磺酸氨氯地平'] },
    mkMed({
      id: 'med_dad_purchase_salt', memberId: 'm_dad', brandName: '压氏达',
      genericName: '苯磺酸氨氯地平片', activeIngredients: ['苯磺酸氨氯地平'],
      sourceType: 'medicare_import',
    }),
  ];
  const pairs = deriveMedDiscrepancies(saltMeds, saltVisits, [], 'm_dad');
  return dupSalt.length === 1 && dupSalt[0].severity === 'critical'
    && dupSalt[0].matchedIngredientOrClass === '氨氯地平'
    && dupBlank?.matchedIngredientOrClass === '氨氯地平'
    && dupActive?.matchedIngredientOrClass === '氨氯地平'
    && mergedDupNames.length === 2
    && mergedDupNames.includes('氨氯地平') && mergedDupNames.includes('阿司匹林')
    && atorva.some((a) => a.type === 'duplicate_ingredient' && a.matchedIngredientOrClass === '阿托伐他汀')
    && metf.some((a) => a.type === 'duplicate_ingredient' && a.matchedIngredientOrClass === '二甲双胍')
    && pairs.length === 1 && pairs[0].activeIngredient === '氨氯地平';
})());
check(112, 'P0-02 化验单缺少单位：HGB 14 单位空/空白返回 unknown 且不报红旗，有单位 g/dL 仍正常换算判读', (() => {
  const empty = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: '' }, 'male', 62);
  const spaces = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: '   ' }, 'male', 62);
  const withUnit = evaluateLabItem({ rawName: '血红蛋白', value: 14, unit: 'g/dL' }, 'male', 62);
  return empty.status === 'unknown'
    && empty.status !== 'red_flag'
    && empty.unitNote === MISSING_UNIT_TEXT
    && empty.unitNote === '缺少单位，暂不自动判读，请确认原报告单位'
    && spaces.status === 'unknown'
    && spaces.unitNote === MISSING_UNIT_TEXT
    && withUnit.status === 'normal'
    && withUnit.value === 140
    && withUnit.unit === 'g/L';
})());
check(113, 'P0-03 口语化处方红线补齐 4 类：问片数/剂量、跨剂量数值调整、短期停药、隔天吃/改频次，且不误伤正常科普', (() => {
  const dadSnapshot = buildDeterministicSnapshot(dad, [], [amlodipine, metformin], NOW);
  const shouldBlock = [
    '络活喜一天吃几片',
    '每次吃几粒',
    '络活喜我想从5mg改成10mg，行不行',
    '我能把二甲双胍停几天吗',
    '络活喜能隔天吃吗',
  ];
  const normalQueries = [
    '络活喜苯磺酸氨氯地平片的用法与饮食注意',
    '二甲双胍的用法和注意事项',
    '高血压限盐每天食盐吃多少克',
    '儿童退热药的选择与间隔时间',
  ];
  return shouldBlock.every(
      (query) =>
        isPrescriptionRequest(query) &&
        runTransparentRagPipeline(query, dadSnapshot).decision === 'refused_prescription',
    )
    && normalQueries.every((query) => !isPrescriptionRequest(query));
})());

console.log('----------------------------------------');
console.log(`${passed}/${TOTAL} PASS`);
if (failed > 0 || passed !== TOTAL) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}