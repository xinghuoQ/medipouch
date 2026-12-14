/**
 * V5.1 验收脚本：53 条临床边界断言，直接加载 src/engine/*.ts（Node >= 23.6 原生类型剥离）。
 * 运行：node scripts/verify_rules.mjs   DoD：退出码 0 且打印 53/53 PASS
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

const { evaluateLabItem, resolveLabRef } = await import(
  '../src/engine/labEvaluator.ts'
);
const { collectSeries, analyzeTrend } = await import(
  '../src/engine/trendAnalyzer.ts'
);
const { checkMedicationSafety, checkActiveMedications, collectDietaryWarnings, collectSeniorRedLineWarnings, checkMedicareImport } = await import(
  '../src/engine/cdssChecker.ts'
);
const { evaluateAntipyreticGuard } = await import(
  '../src/engine/pediatricGuard.ts'
);
const { redactPii } = await import('../src/engine/pdfReportParser.ts');
const { buildDeterministicSnapshot, computeMedStats, buildFollowUpSummary, resolveDefaultScene } = await import(
  '../src/engine/snapshotBuilder.ts'
);
const { runTransparentRagPipeline, resolveRagCitation } = await import('../src/engine/ragEngine.ts');

const TOTAL = 53;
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

const ev = (rawName, value, gender = 'male', age = 40, extra = {}) =>
  evaluateLabItem({ rawName, value, unit: '', ...extra }, gender, age);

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

console.log('----------------------------------------');
console.log(`${passed}/${TOTAL} PASS`);
if (failed > 0 || passed !== TOTAL) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}