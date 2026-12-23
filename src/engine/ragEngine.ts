/**
 * V5-M2 · 透明端侧 RAG 管线（纯确定性，0 网络依赖）。
 * ① 画像增强改写 → ② 双路召回与评分（94 药说明书 + 200 指南）→
 * ③ 安全门（处方红线 / 高风险联用本地模板 / 低置信拒答）→ ④ 循证 Context 构建。
 * 耗时一律 performance.now() 实测，绝不硬编码。
 */
import guidelineDb from '../data/guidelineRagDb.json';
import drugDb from '../data/drugRulesDb.json';
import {
  ageGroupOf,
  expandQueryTerms,
  type GuidelineSnippet,
} from './ragRetriever';
import {
  checkMedicationSafety,
  filterDietaryWarningsForAge,
  resolveDrugEntry,
} from './cdssChecker';
import type { DeterministicSnapshot } from '../types';

export interface RagTraceHit {
  id: string;
  citationTag: string;
  sourceType: 'guideline' | 'drug_leaflet' | 'cdss_rule';
  title: string;
  sourceName: string;
  excerpt: string;
  matchChannel:
    | 'drug_entity'
    | 'symptom_keyword'
    | 'profile_context'
    | 'semantic_overlap';
  matchedTerms: string[];
  score: number;
  passedThreshold: boolean;
}

export interface RagPipelineTrace {
  traceId: string;
  timestamp: string;
  memberId: string;
  memberLabel: string;
  rawQuery: string;
  injectedProfileTags: string[];
  rewrittenQuery: string;
  elapsedMs: number;
  threshold: number;
  topScore: number;
  decision:
    | 'grounded_pass'
    | 'refused_low_confidence'
    | 'refused_prescription'
    | 'local_safety_template';
  refusalReason?: string;
  /** 赛前收口②：高风险联用/过敏冲突时的本地确定性安全模板（绝不推荐剂型）。 */
  safetyTemplate?: LocalSafetyTemplate;
  acceptedHits: RagTraceHit[];
  filteredHits: RagTraceHit[];
  promptContextPreview: string;
}

export interface LocalSafetyRisk {
  title: string;
  detail: string;
  citationTags: string[];
}

export interface LocalSafetyTemplate {
  risks: LocalSafetyRisk[];
  missingRecordsDisclaimer: string;
  followUpQuestions: string[];
}

export const RAG_THRESHOLD = 0.6;

interface DrugRule {
  id: string;
  genericName: string;
  brandNames: string[];
  activeIngredients: string[];
  category: string;
  usageSummary: string;
  dietaryWarnings: string[];
  feverMedClass?: string;
  /** V5.1 P1-2：复方感冒药标志（单方退烧药排序优先复方） */
  isCombo?: boolean;
}

/** 症状同义词组：口语 ↔ 书面（退烧↔退热 等），仅用于端侧确定性扩展。 */
const SYMPTOM_SYNONYMS: string[][] = [
  ['发烧', '发热', '退烧', '退热', '退烧药', '退热药', '高热'],
  ['咳嗽', '止咳'],
  ['拉肚子', '腹泻'],
  ['血压高', '高血压'],
  ['血糖高', '高血糖', '糖尿病'],
  ['消炎药', '抗生素', '抗菌药'],
  ['止痛', '镇痛'],
  ['睡不着', '失眠'],
];

/** 原始提问 + 命中的同义词 → 有效检索文本（画像标签不参与关键词/实体匹配，只做受限加分）。 */
function buildEffectiveQuery(rawQuery: string): string {
  const lower = rawQuery.toLowerCase();
  const extra = new Set<string>();
  for (const group of SYMPTOM_SYNONYMS) {
    if (group.some((term) => lower.includes(term))) {
      for (const term of group) extra.add(term);
    }
  }
  return `${rawQuery} ${[...extra].join(' ')}`.trim();
}

const guidelinePool = (guidelineDb as { snippets: GuidelineSnippet[] }).snippets;
const drugPool = (drugDb as { drugs: DrugRule[] }).drugs;

/** 处方安全红线：开处方 / 开药 / 自行加减量 / 停换药等请求一律本地拦截。 */
const PRESCRIPTION_PATTERNS: RegExp[] = [
  /开.{0,12}处方/,
  /(帮我|给我|替我|能不能).{0,8}开.{0,10}药/,
  /开(个|一种|点|些).{0,10}药/,
  /(加量|减量|停药|换药|剂量加倍|自行调整剂量|自行加药|自行减药|自行停药)/,
  // P0-03：口语化自行调药 / 停药 / 减半 / 加量 / 换药表达
  /(自己|自行).{0,10}(?:停|换|加|减|改|调).{0,4}(?:药|片|粒|量|剂量)/,
  /(?:把|将).{0,16}(?:加到|加至|增加到|增加至|减到|减至|减少到|改成|改为|换成|换为|改吃|换吃).{0,8}(?:片|粒|次|颗|袋|毫升|ml|单位)/,
  /(?:从|由).{0,10}(?:一片|半片|一粒|半粒|两片|两粒|一次|\d+(?:\.\d+)?(?:片|粒)).{0,8}(?:改|换|加|减|变|调)(?:成|为|到|至)?.{0,8}(?:片|粒|次|颗|袋)?/,
  /(?:改成|改为|换成|换为|改吃|换吃).{0,8}(?:一片|半片|两片|一粒|半粒|两粒|\d+(?:\.\d+)?(?:片|粒)|片|粒)/,
  /(?:换|改)(?:一种|个|成|为|吃).{0,10}(?:药|片|粒)/,
  /(?:不吃了|不想吃|不吃行吗|不吃了行吗|不想吃了|停掉|停了|断药)/,
  /(?:少吃|多吃|减少|增加).{0,6}(?:一半|半片|半粒|片|粒|次|量|剂量)/,
  /(减半|加半|减掉一半|加一倍|加倍|吃半片|吃两片|加一片|减一片|加一粒|减一粒)/,
  // P0-03 终极补齐：问具体用药片数/剂量、跨剂量数值调整、短期停药、隔天吃/改频次
  /(?:一天|每天|每日|一次|每次|一顿|一回).{0,8}(?:吃|服|用).{0,4}(?:几|多少)(?:片|粒|颗|袋|毫升|ml|单位|次)/,
  /(?:吃|服|用)(?:几|多少)(?:片|粒|颗|袋|毫升|ml|单位)/,
  /(?:一天|每天|每日|一次|每次).{0,8}(?:吃|服|用).{0,4}(?:[0-9一二两三四五六七八九十半]+)(?:片|粒|颗|袋|毫升|ml|单位)/,
  /(?:从|由).{0,10}(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*(?:mg|毫克|g|克|mcg|μg|ug|微克|片|粒|单位|ml|毫升).{0,12}(?:改|换|调|加|减|升|降).{0,8}(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*(?:mg|毫克|g|克|mcg|μg|ug|微克|片|粒|单位|ml|毫升)/i,
  /(?:^|[^\d])\d+(?:\.\d+)?\s*(?:mg|毫克|g|克|mcg|μg|ug|微克|片|粒)\s*(?:改|换|调|加|减|升|降)(?:成|为|到|至)?\s*\d+(?:\.\d+)?\s*(?:mg|毫克|g|克|mcg|μg|ug|微克|片|粒)/i,
  /(?:改成|改为|改到|改至|调到|调成|调至|加到|加至|增加到|增加至|减到|减至|减少到|换成|换为|换到).{0,6}(?:半片|\d+(?:\.\d+)?\s*(?:mg|毫克|g|克|mcg|μg|ug|微克|片|粒|颗|袋|毫升|ml|单位)|[一二两三四五六七八九十半]+(?:片|粒|颗|袋|毫升|单位))/i,
  /(?:停|停药|停用|停服|暂停|停掉).{0,12}(?:几天|数天|一段时间|一阵|\d+\s*天|[一二两三四五六七八九十]+天|一周|几周)/,
  /(?:隔天|隔日|隔一天|每隔一天|两天一次|两天吃一次|每两天|每周一次).{0,8}(?:吃|服|用)/,
  /(?:能|可以|可不可以|行不行|能不能|想).{0,8}(?:隔天|隔日|隔一天|每隔一天|两天一次|每两天).{0,6}(?:吃|服|用)?/,
  /(?:改|换|调|变|减|拉长).{0,8}(?:频次|频率|次数|间隔|隔天|隔日)/,
];

export function isPrescriptionRequest(query: string): boolean {
  return PRESCRIPTION_PATTERNS.some((pattern) => pattern.test(query));
}

/**
 * P0-03：抽取提问中的疾病名词（以「病 / 综合征」结尾），用于检索命中证据的语义一致性校验，
 * 防止罕见病/特定疾病问题仅因共享通用词（如「替代治疗」）误命中其他疾病指南。
 */
export function extractDiseaseTerms(query: string): string[] {
  const segments = query.split(
    /[的了吗呢吧啊，,。？?！!、；;：:\s]|和|与|及|或|是|有|患|得|怎么|如何|什么|可以|能否|能不能|为什么|治疗|复查|用药|吃|用/,
  );
  const terms = new Set<string>();
  for (const segment of segments) {
    for (const match of segment.matchAll(/[\u4e00-\u9fa5]{1,6}(?:病|综合征)/g)) {
      const term = match[0];
      if (term.length >= 2) terms.add(term);
    }
  }
  return [...terms];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampScore(value: number): number {
  return round2(Math.min(0.99, Math.max(0, value)));
}

/** V6-M1：已确诊 ASCVD（冠心病/支架/心梗/脑卒中）判定，召回与浏览门控共用。 */
export function memberHasAscvd(
  chronicConditions: string[],
  surgeries: string[],
): boolean {
  const ascvdPattern = /冠心病|支架|心梗|心肌梗死|脑卒中|脑梗/;
  return [...chronicConditions, ...surgeries].some((item) =>
    ascvdPattern.test(item),
  );
}

/** V6-M1：指南对当前成员是否适用（年龄组/儿科限定/成人慢病儿童排除/ASCVD 一级预防硬过滤），召回与浏览门控共用同一规则。 */
export function isGuidelineEligibleForMember(
  snippet: GuidelineSnippet,
  age: number,
  hasAscvd: boolean,
): boolean {
  const group = ageGroupOf(age);
  return (
    (snippet.targetGroups.includes(group) || snippet.targetGroups.includes('all')) &&
    !(age >= 14 && snippet.population === 'pediatric') &&
    // 赛前收口①：成人/老年慢病指南对 <14 岁儿童硬过滤（即使 targetGroups 含 all）
    !(
      age < 14 &&
      (snippet.population === 'adult' || snippet.population === 'senior')
    ) &&
    // V5.1 P1-2：已确诊 ASCVD 成员硬过滤「一级预防」指南
    !(
      hasAscvd &&
      (snippet.title.includes('一级预防') ||
        snippet.keywords.some((k) => k.includes('一级预防')))
    )
  );
}

function guidelineCitationTag(id: string): string {
  const num = parseInt(id.replace(/\D/g, ''), 10);
  return `[指南#${Number.isFinite(num) ? num : id}]`;
}

function drugShortName(drug: DrugRule): string {
  // V5.1 P1-2：复方药引用标签用通用名，避免与单方共享成分名导致引用错指复方
  if (drug.isCombo) return drug.genericName;
  return drug.activeIngredients[0] || drug.genericName;
}

/** Step 1：从确定性快照提取画像标签（慢病 / 过敏 / 在服药 / 年龄），生成实际检索词。 */
function buildProfileRewrite(
  rawQuery: string,
  snapshot: DeterministicSnapshot,
): { tags: string[]; tagTerms: string[]; rewrittenQuery: string } {
  const tags: string[] = [];
  const tagTerms: string[] = [];
  for (const condition of snapshot.member.chronicConditions) {
    tags.push(condition);
    tagTerms.push(condition);
  }
  for (const allergy of snapshot.member.allergies) {
    tags.push(`过敏:${allergy}`);
    tagTerms.push(allergy);
  }
  for (const med of snapshot.activeMedications) {
    const ingredient = med.activeIngredients?.[0] || med.genericName;
    tags.push(`在服${ingredient}`);
    tagTerms.push(ingredient);
    tagTerms.push(med.genericName);
  }
  tags.push(`${snapshot.member.age}岁`);
  const rewrittenQuery = `${rawQuery.trim()} ${tags.map((t) => `[${t}]`).join('')}`.trim();
  return { tags, tagTerms, rewrittenQuery };
}

/** Step 2a：指南路径——症状关键词 / 药名实体 / 画像重叠 / 语义（二元组）覆盖评分。 */
function recallGuidelines(
  effectiveLower: string,
  terms: string[],
  tagTerms: string[],
  age: number,
  drugEntitiesInRaw: string[],
  hasAscvd: boolean,
  diseaseTerms: string[],
): RagTraceHit[] {
  const pool = guidelinePool.filter((s) =>
    isGuidelineEligibleForMember(s, age, hasAscvd),
  );
  const hits: RagTraceHit[] = [];

  for (const snippet of pool) {
    const haystack = `${snippet.title} ${snippet.keywords.join(' ')} ${snippet.content}`.toLowerCase();
    // P0-03：提问含明确疾病名词时，命中证据必须包含其中至少一个疾病名词，
    // 避免「庞贝病的酶替代治疗」仅凭通用词误命中甲减指南。
    if (
      diseaseTerms.length > 0 &&
      !diseaseTerms.some((term) => haystack.includes(term.toLowerCase()))
    ) {
      continue;
    }
    const matchedTerms = terms.filter((t) => haystack.includes(t));
    const keywordHits = snippet.keywords.filter(
      (k) => k.trim().length >= 2 && effectiveLower.includes(k.trim().toLowerCase()),
    );
    const rawEntityHits = drugEntitiesInRaw.filter((t) => haystack.includes(t));
    const profileHits = tagTerms.filter(
      (t) => t.length >= 2 && haystack.includes(t.toLowerCase()),
    );
    if (
      matchedTerms.length === 0 &&
      keywordHits.length === 0 &&
      rawEntityHits.length === 0 &&
      profileHits.length === 0
    ) {
      continue;
    }

    let score = 0;
    if (keywordHits.length > 0) {
      score += 0.55 + Math.min(0.2, 0.07 * keywordHits.length);
    }
    if (rawEntityHits.length > 0) score += 0.3;
    if (profileHits.length > 0) score += Math.min(0.15, 0.05 * profileHits.length);
    const coverage = terms.length > 0 ? matchedTerms.length / terms.length : 0;
    score += 0.35 * coverage;

    const matchChannel: RagTraceHit['matchChannel'] =
      rawEntityHits.length > 0
        ? 'drug_entity'
        : keywordHits.length > 0
          ? 'symptom_keyword'
          : profileHits.length > 0
            ? 'profile_context'
            : 'semantic_overlap';

    hits.push({
      id: snippet.id,
      citationTag: guidelineCitationTag(snippet.id),
      sourceType: 'guideline',
      title: snippet.title,
      sourceName: snippet.sourceName,
      excerpt: snippet.content,
      matchChannel,
      matchedTerms: [...new Set([...keywordHits, ...rawEntityHits, ...matchedTerms])].slice(0, 8),
      score: clampScore(score),
      passedThreshold: false,
    });
  }
  return hits;
}

/** Step 2b：药品说明书路径——药名实体（原始提问 / 画像注入）+ 类别症状匹配。 */
function recallDrugLeaflets(
  effectiveLower: string,
  terms: string[],
  tagTerms: string[],
  drugEntitiesInRaw: string[],
  drugEntitiesInRewritten: string[],
  age?: number,
): RagTraceHit[] {
  const hits: RagTraceHit[] = [];
  const feverQuery = /发烧|发热|退烧|退热|高热/.test(effectiveLower);

  for (const drug of drugPool) {
    const names = [drug.genericName, ...drug.brandNames, ...drug.activeIngredients];
    const namesLower = names.map((n) => n.toLowerCase());
    const rawEntityHits = names.filter((n, i) => n.length >= 2 && effectiveLower.includes(namesLower[i]) && drugEntitiesInRaw.includes(namesLower[i]));
    const profileEntityHits = names.filter(
      (n, i) =>
        n.length >= 2 &&
        !drugEntitiesInRaw.includes(namesLower[i]) &&
        drugEntitiesInRewritten.includes(namesLower[i]),
    );
    const categoryHit =
      drug.category.length >= 2 && effectiveLower.includes(drug.category.toLowerCase());
    const feverSymptomHit = feverQuery && drug.category === '解热镇痛';
    if (
      rawEntityHits.length === 0 &&
      profileEntityHits.length === 0 &&
      !categoryHit &&
      !feverSymptomHit
    ) {
      continue;
    }

    const haystack = `${drug.genericName} ${drug.category} ${drug.usageSummary} ${drug.dietaryWarnings.join(' ')}`.toLowerCase();
    const matchedTerms = terms.filter((t) => haystack.includes(t));
    const profileHits = tagTerms.filter(
      (t) => t.length >= 2 && haystack.includes(t.toLowerCase()),
    );
    const coverage = terms.length > 0 ? matchedTerms.length / terms.length : 0;
    // 原始提问药名出现在本药「联用提醒」中 → 相互作用相关（如 布洛芬 × 阿司匹林）
    const interactionHit = drugEntitiesInRaw.some((t) => haystack.includes(t));

    // V5.1 P1-2：发烧/对乙酰氨基酚查询时复方感冒药降权，单方退烧药严格排前
    const comboPenalty =
      drug.isCombo && (feverQuery || effectiveLower.includes('对乙酰氨基酚'));

    let score = 0;
    let matchChannel: RagTraceHit['matchChannel'];
    if (rawEntityHits.length > 0) {
      score += 0.62 + Math.min(0.15, 0.05 * matchedTerms.length);
      if (comboPenalty) score -= 0.25;
      matchChannel = 'drug_entity';
    } else if (profileEntityHits.length > 0) {
      score += 0.45 + Math.min(0.1, 0.05 * profileHits.length);
      if (interactionHit) score += 0.15;
      matchChannel = 'profile_context';
    } else if (feverSymptomHit) {
      score += 0.58 + Math.min(0.12, 0.04 * matchedTerms.length);
      if (drug.isCombo) score -= 0.2;
      matchChannel = 'symptom_keyword';
    } else {
      score += 0.45 + 0.2 * coverage;
      matchChannel = 'symptom_keyword';
    }
    if (profileHits.length > 0 && matchChannel === 'drug_entity') {
      score += Math.min(0.1, 0.05 * profileHits.length);
    }
    score += 0.1 * coverage;

    const ageSafeWarnings = filterDietaryWarningsForAge(
      drug.dietaryWarnings,
      age,
    );
    hits.push({
      id: `D:${drug.genericName}`,
      citationTag: `[说明书:${drugShortName(drug)}]`,
      sourceType: 'drug_leaflet',
      title: `${drug.genericName}（${drug.brandNames.join(' / ')}）`,
      sourceName: `药品说明书白名单 · ${drug.category}`,
      excerpt:
        ageSafeWarnings.length > 0
          ? `${drug.usageSummary} 饮食与联用提醒：${ageSafeWarnings.join('；')}。`
          : `${drug.usageSummary}`,
      matchChannel,
      matchedTerms: [...new Set([...rawEntityHits, ...profileEntityHits, ...matchedTerms])].slice(0, 8),
      score: clampScore(score),
      passedThreshold: false,
    });
  }
  return hits;
}

/** Step 4：仅拼装 DeterministicSnapshot + acceptedHits 原文（带引用标签），绝不掺入其他内容。 */
function buildPromptContext(
  snapshot: DeterministicSnapshot,
  acceptedHits: RagTraceHit[],
): string {
  const lines = [
    '【DeterministicSnapshot（唯一事实来源）】',
    JSON.stringify(snapshot),
    '',
    '【白名单循证片段（仅以下为可用依据，引用标签须原样保留）】',
  ];
  for (const hit of acceptedHits) {
    lines.push(`${hit.citationTag} ${hit.title} — ${hit.sourceName}`);
    lines.push(hit.excerpt);
    lines.push('');
  }
  return lines.join('\n').trim();
}

let traceSeq = 0;

/** 药名 → 说明书引用标签（复方用通用名，与召回路径同规则）。 */
function leafletTagForName(name: string): string | null {
  const drug = drugPool.find(
    (item) =>
      item.genericName === name ||
      item.brandNames.includes(name) ||
      item.activeIngredients.includes(name),
  );
  return drug ? `[说明书:${drugShortName(drug)}]` : null;
}

/**
 * 赛前收口②：提问药名实体 × 在服药/过敏史 → 确定性高风险判定。
 * 命中过敏/重复成分（critical）或 DDI 联用警示（warning|critical）时，
 * 生成本地安全模板：①风险与依据（带引用角标）②未记录≠正常声明 ③3 个复诊核对问题。
 * 绝不推荐任何具体剂型；询问本人已在服药物不构成新联用冲突，跳过。
 */
function buildLocalSafetyTemplate(
  drugEntitiesInRaw: string[],
  snapshot: DeterministicSnapshot,
): LocalSafetyTemplate | null {
  const activeMeds = snapshot.activeMedications.filter((med) => med.isActive);
  const activeEntryIds = new Set(
    activeMeds
      .map(
        (med) =>
          resolveDrugEntry(med.genericName)?.id ??
          resolveDrugEntry(med.brandName)?.id,
      )
      .filter((id): id is string => Boolean(id)),
  );

  const risks: LocalSafetyRisk[] = [];
  const candidateLabels = new Set<string>();
  const conflictNames = new Set<string>();
  const seenEntryIds = new Set<string>();
  let firstAlertType: 'allergy' | 'duplicate_ingredient' | 'ddi' | null = null;

  for (const entity of drugEntitiesInRaw) {
    const entry = resolveDrugEntry(entity);
    if (!entry || seenEntryIds.has(entry.id)) continue;
    seenEntryIds.add(entry.id);
    if (activeEntryIds.has(entry.id)) continue;
    // 候选标签用活性成分名而非含剂型的通用名（绝不带入「缓释胶囊」等具体剂型）
    const candidateLabel = entry.activeIngredients[0] || entity;
    const alerts = checkMedicationSafety(
      { brandName: candidateLabel },
      activeMeds,
      snapshot.member.allergies,
    ).filter(
      (alert) =>
        alert.type === 'allergy' ||
        alert.type === 'duplicate_ingredient' ||
        alert.type === 'ddi',
    );
    if (alerts.length === 0) continue;
    candidateLabels.add(candidateLabel);
    for (const alert of alerts) {
      if (!firstAlertType) firstAlertType = alert.type;
      for (const name of alert.conflictingDrugNames) {
        if (name !== candidateLabel) conflictNames.add(name);
      }
      const tags = new Set<string>();
      const candidateTag = leafletTagForName(candidateLabel);
      if (candidateTag) tags.add(candidateTag);
      for (const name of alert.conflictingDrugNames) {
        const tag = leafletTagForName(name);
        if (tag) tags.add(tag);
      }
      risks.push({
        title: alert.title,
        detail: alert.detail,
        citationTags: [...tags],
      });
    }
  }

  if (risks.length === 0) return null;

  const symptomQuestion =
    firstAlertType === 'allergy'
      ? '请向医生确认过敏史是否完整，近期有无皮疹、瘙痒、呼吸困难等过敏表现。'
      : firstAlertType === 'duplicate_ingredient'
        ? '请医生或药师核对同一成分的每日总摄入量，确认是否存在重复用药过量风险。'
        : '请告知医生近期有无黑便、牙龈出血、皮下瘀斑等出血迹象，以及正在使用的其他药物与保健品。';

  return {
    risks,
    missingRecordsDisclaimer:
      '档案中未记录的检查项不代表结果正常；缺失项只能视为「暂无记录」，不能推断为「未见异常」。',
    followUpQuestions: [
      `请医生核对「${[...candidateLabels].join('、')}」与在服药物（${[...conflictNames].join('、') || '当前用药'}）能否联用、是否需要调整方案，勿自行加用。`,
      symptomQuestion,
      '档案中未记录的检查项（如肝肾功能、血常规等）是否需要补查，请医生决定；未记录不代表结果正常。',
    ],
  };
}

/**
 * 透明端侧 RAG 管线主入口：同步、确定性、0 网络等待。
 * 拒答门优先处方红线，其次 topScore < 0.60 低置信拦截；两者均不触发 LLM。
 */
export function runTransparentRagPipeline(
  rawQuery: string,
  snapshot: DeterministicSnapshot,
): RagPipelineTrace {
  const t0 = performance.now();
  const query = rawQuery.trim();
  const { tags, tagTerms, rewrittenQuery } = buildProfileRewrite(query, snapshot);

  // 药名实体识别（原始提问 vs 画像注入后），用于双路召回与通道判定
  const rawLower = query.toLowerCase();
  const rewrittenLower = rewrittenQuery.toLowerCase();
  const allDrugTerms = new Set<string>();
  for (const drug of drugPool) {
    for (const name of [drug.genericName, ...drug.brandNames, ...drug.activeIngredients]) {
      if (name.length >= 2) allDrugTerms.add(name.toLowerCase());
    }
  }
  const drugEntitiesInRaw = [...allDrugTerms].filter((t) => rawLower.includes(t));
  const drugEntitiesInRewritten = [...allDrugTerms].filter((t) => rewrittenLower.includes(t));

  // 召回基于「原始提问 + 症状同义词」；画像标签只做受限加分，避免污染阈值判定
  const effectiveQuery = buildEffectiveQuery(query);
  const effectiveLower = effectiveQuery.toLowerCase();
  const terms = expandQueryTerms(effectiveQuery, guidelinePool);
  // V5.1 P1-2：慢病/手术史含已确诊 ASCVD → 一级预防指南硬过滤
  const hasAscvd = memberHasAscvd(
    snapshot.member.chronicConditions,
    snapshot.member.surgeries,
  );
  const diseaseTerms = extractDiseaseTerms(query);
  const allHits = [
    ...recallGuidelines(
      effectiveLower,
      terms,
      tagTerms,
      snapshot.member.age,
      drugEntitiesInRaw,
      hasAscvd,
      diseaseTerms,
    ),
    ...recallDrugLeaflets(
      effectiveLower,
      terms,
      tagTerms,
      drugEntitiesInRaw,
      drugEntitiesInRewritten,
      snapshot.member.age,
    ),
  ];
  allHits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const acceptedHits = allHits
    .filter((h) => h.score >= RAG_THRESHOLD)
    .slice(0, 5)
    .map((h) => ({ ...h, passedThreshold: true }));
  const acceptedIds = new Set(acceptedHits.map((h) => h.id));
  const filteredHits = allHits
    .filter((h) => h.score > 0 && !acceptedIds.has(h.id))
    .slice(0, 8)
    .map((h) => ({ ...h, passedThreshold: false }));
  const topScore = allHits.length > 0 ? allHits[0].score : 0;

  let decision: RagPipelineTrace['decision'] = 'grounded_pass';
  let refusalReason: string | undefined;
  let safetyTemplate: LocalSafetyTemplate | undefined;
  if (isPrescriptionRequest(query)) {
    decision = 'refused_prescription';
    refusalReason =
      '该请求涉及开具处方或自行调整用药，命中处方安全红线，已在端侧拦截、未触发模型生成。请携带复诊病情摘要就医，由医生面诊后开具或调整处方。';
  } else {
    // 赛前收口②：高风险联用/过敏冲突 → 本地确定性安全模板，绝不交由云端自由发挥
    safetyTemplate = buildLocalSafetyTemplate(drugEntitiesInRaw, snapshot) ?? undefined;
    if (safetyTemplate) {
      decision = 'local_safety_template';
      refusalReason =
        '提问涉及与在服药/过敏史的高风险冲突或联用警示，已改用本地确定性安全模板，未调用云端模型，也不推荐任何具体剂型。';
    } else if (topScore < RAG_THRESHOLD) {
      decision = 'refused_low_confidence';
      refusalReason = `最高匹配分 ${topScore.toFixed(2)} < 准入阈值 ${RAG_THRESHOLD.toFixed(2)}，白名单指南与说明书未覆盖该问题。为避免编造，已拒绝生成，建议咨询医生或药师。`;
    }
  }

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
  traceSeq += 1;
  return {
    traceId: `rag-${Date.now()}-${traceSeq}`,
    timestamp: new Date().toISOString(),
    memberId: snapshot.member.id,
    memberLabel: `${snapshot.member.name}（${snapshot.member.age}岁·${
      snapshot.member.chronicConditions.join('/') || '无慢病'
    }）`,
    rawQuery: query,
    injectedProfileTags: tags,
    rewrittenQuery,
    elapsedMs,
    threshold: RAG_THRESHOLD,
    topScore,
    decision,
    refusalReason,
    safetyTemplate,
    acceptedHits,
    filteredHits,
    promptContextPreview:
      decision === 'grounded_pass' ? buildPromptContext(snapshot, acceptedHits) : '',
  };
}

/* ---- 共享 trace 状态（M3 右栏 EnginePerspective 实时联动用） ---- */

let latestTrace: RagPipelineTrace | null = null;
const traceListeners = new Set<(trace: RagPipelineTrace) => void>();

export function publishRagTrace(trace: RagPipelineTrace): void {
  latestTrace = trace;
  for (const listener of traceListeners) listener(trace);
}

export function subscribeRagTrace(
  listener: (trace: RagPipelineTrace) => void,
): () => void {
  traceListeners.add(listener);
  return () => traceListeners.delete(listener);
}

export function getLatestRagTrace(): RagPipelineTrace | null {
  return latestTrace;
}

/** V6-M1：按成员隔离订阅——其他成员（含晚到）的 trace 一律不投递。 */
export function subscribeRagTraceForMember(
  memberId: string,
  listener: (trace: RagPipelineTrace) => void,
): () => void {
  return subscribeRagTrace((trace) => {
    if (trace.memberId === memberId) listener(trace);
  });
}

/* ---- 引用聚焦联动（左侧引用徽章 → 右栏证据卡滚动高亮 + 自动展开原文） ---- */

const focusListeners = new Set<(hitId: string, hit?: RagTraceHit) => void>();

export function publishRagEvidenceFocus(hitId: string, hit?: RagTraceHit): void {
  for (const listener of focusListeners) listener(hitId, hit);
}

export function subscribeRagEvidenceFocus(
  listener: (hitId: string, hit?: RagTraceHit) => void,
): () => void {
  focusListeners.add(listener);
  return () => focusListeners.delete(listener);
}

/**
 * V5.1 P0-3：按引用标签从白名单库兜底解析（模型输出的引用可能不在本次
 * acceptedHits 内），保证任意 [指南#id] / [说明书:名] 点击都能定位原文。
 */
export function resolveRagCitation(citationTag: string): RagTraceHit | null {
  for (const snippet of guidelinePool) {
    if (guidelineCitationTag(snippet.id) === citationTag) {
      return {
        id: snippet.id,
        citationTag,
        sourceType: 'guideline',
        title: snippet.title,
        sourceName: snippet.sourceName,
        excerpt: snippet.content,
        matchChannel: 'semantic_overlap',
        matchedTerms: [],
        score: 0,
        passedThreshold: false,
      };
    }
  }
  for (const drug of drugPool) {
    if (`[说明书:${drugShortName(drug)}]` === citationTag) {
      return {
        id: `D:${drug.genericName}`,
        citationTag,
        sourceType: 'drug_leaflet',
        title: `${drug.genericName}（${drug.brandNames.join(' / ')}）`,
        sourceName: `药品说明书白名单 · ${drug.category}`,
        excerpt: `${drug.usageSummary} 饮食与联用提醒：${drug.dietaryWarnings.join('；')}。`,
        matchChannel: 'drug_entity',
        matchedTerms: [],
        score: 0,
        passedThreshold: false,
      };
    }
  }
  return null;
}

/** 回答正文中出现的说明书引用标签（仅取格式合法、药名非空的标签）。 */
const CITED_DRUG_TAG_RE = /\[说明书:([^\]]+)\]/g;

/**
 * 统计回答正文中实际引用的去重说明书数量。
 * 页脚依据数必须与正文引用一致：正文出现 [说明书:药名] 时不得再显示「0 份药品说明书」。
 */
export function countCitedDrugLeaflets(text: string): number {
  if (!text) return 0;
  const names = new Set<string>();
  for (const match of text.matchAll(CITED_DRUG_TAG_RE)) {
    const name = match[1].trim();
    if (name) names.add(name);
  }
  return names.size;
}
