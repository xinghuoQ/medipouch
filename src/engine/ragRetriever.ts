import guidelineDb from '../data/guidelineRagDb.json';
import labDb from '../data/labReferenceDb.json';
import drugDb from '../data/drugRulesDb.json';
import type { DeterministicSnapshot } from '../types';

export type AgeGroup = 'child' | 'adult' | 'elder';

export interface GuidelineSnippet {
  id: string;
  title: string;
  sourceName: string;
  targetGroups: string[];
  /** 人群限定标记：pediatric 排除 ≥14 岁；adult/senior 排除 <14 岁儿童。 */
  population?: string;
  keywords: string[];
  content: string;
}

export interface ScoredSnippet {
  id: string;
  title: string;
  sourceName: string;
  content: string;
  score: number;
}

const snippets = (guidelineDb as { snippets: GuidelineSnippet[] }).snippets;

/** 端侧指南白名单总条数（供透视台展示就绪状态）。 */
export const GUIDELINE_POOL_SIZE = snippets.length;

/** 人群划分：child < 14，elder >= 60，其余 adult。 */
export function ageGroupOf(age: number): AgeGroup {
  if (age < 14) return 'child';
  if (age >= 60) return 'elder';
  return 'adult';
}

interface AliasGroup {
  terms: string[];
}

/** 医学别名组：检验指标（canonicalId/标准名/别名）与药品（通用名/商品名/活性成分）。 */
const aliasGroups: AliasGroup[] = [];
for (const item of (labDb as { items: Array<{ canonicalId: string; standardName: string; aliases: string[] }> }).items) {
  aliasGroups.push({
    terms: [item.standardName, item.canonicalId, ...item.aliases].map((t) =>
      t.trim().toLowerCase(),
    ),
  });
}
for (const drug of (drugDb as { drugs: Array<{ genericName: string; brandNames: string[]; activeIngredients: string[] }> }).drugs) {
  aliasGroups.push({
    terms: [drug.genericName, ...drug.brandNames, ...drug.activeIngredients].map(
      (t) => t.trim().toLowerCase(),
    ),
  });
}

function countOccurrences(text: string, term: string): number {
  if (!term) return 0;
  let count = 0;
  let index = text.indexOf(term);
  while (index >= 0) {
    count += 1;
    index = text.indexOf(term, index + term.length);
  }
  return count;
}

/**
 * 确定性查询扩展：
 * 1. 命中别名组任一词 → 扩展整组（如「络活喜」→ 氨氯地平/苯磺酸氨氯地平片/压氏达）；
 * 2. 命中白名单关键词词表 → 纳入该关键词；
 * 3. 均未命中 → 退化为查询的 CJK 二元组 + ASCII 词（保证任意查询可检索）。
 */
export function expandQueryTerms(query: string, pool: GuidelineSnippet[]): string[] {
  const lower = query.trim().toLowerCase();
  const terms = new Set<string>();

  for (const group of aliasGroups) {
    if (group.terms.some((term) => term.length >= 2 && lower.includes(term))) {
      for (const term of group.terms) {
        if (term.length >= 2) terms.add(term);
      }
    }
  }
  for (const snippet of pool) {
    for (const keyword of snippet.keywords) {
      const term = keyword.trim().toLowerCase();
      if (term.length >= 2 && lower.includes(term)) terms.add(term);
    }
  }

  if (terms.size === 0) {
    for (const run of lower.match(/[\u4e00-\u9fff]+|[a-z0-9]{2,}/g) ?? []) {
      if (/[\u4e00-\u9fff]/.test(run)) {
        for (let i = 0; i + 2 <= run.length; i += 1) terms.add(run.slice(i, i + 2));
        if (run.length === 1) terms.add(run);
      } else {
        terms.add(run);
      }
    }
  }
  return [...terms].sort();
}

const BM25_K1 = 1.5;
const BM25_B = 0.75;

/**
 * 本地 RAG 检索（纯确定性，无 LLM 参与）：
 * 人群过滤（targetGroups 含成员年龄组或 all）→ 别名扩展 → BM25 打分 → Top N。
 * 命中权重：标题 ×3、关键词 ×3、正文 ×1；同分按 id 升序保证可复现。
 */
export function retrieveGuidelines(
  query: string,
  age: number,
  limit = 3,
): ScoredSnippet[] {
  const group = ageGroupOf(age);
  const pool = snippets.filter(
    (snippet) =>
      (snippet.targetGroups.includes(group) || snippet.targetGroups.includes('all')) &&
      !(age >= 14 && snippet.population === 'pediatric') &&
      // 赛前收口①：成人/老年慢病指南对 <14 岁儿童硬过滤（与 ragEngine 门控同规则）
      !(age < 14 && (snippet.population === 'adult' || snippet.population === 'senior')),
  );
  if (pool.length === 0 || !query.trim()) return [];

  const terms = expandQueryTerms(query, pool);
  if (terms.length === 0) return [];

  const docs = pool.map((snippet) => {
    const title = snippet.title.toLowerCase();
    const keywords = snippet.keywords.join(' ').toLowerCase();
    const content = snippet.content.toLowerCase();
    return {
      snippet,
      title,
      keywords,
      content,
      len: snippet.title.length + snippet.content.length,
    };
  });
  const avgdl = docs.reduce((sum, doc) => sum + doc.len, 0) / docs.length;
  const n = docs.length;

  const scored: ScoredSnippet[] = [];
  for (const doc of docs) {
    let score = 0;
    for (const term of terms) {
      const tf =
        countOccurrences(doc.title, term) * 3 +
        countOccurrences(doc.keywords, term) * 3 +
        countOccurrences(doc.content, term);
      if (tf === 0) continue;
      let df = 0;
      for (const other of docs) {
        if (
          other.title.includes(term) ||
          other.keywords.includes(term) ||
          other.content.includes(term)
        ) {
          df += 1;
        }
      }
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score +=
        idf *
        ((tf * (BM25_K1 + 1)) /
          (tf + BM25_K1 * (1 - BM25_B + BM25_B * (doc.len / avgdl))));
    }
    if (score > 0) {
      scored.push({
        id: doc.snippet.id,
        title: doc.snippet.title,
        sourceName: doc.snippet.sourceName,
        content: doc.snippet.content,
        score: Math.round(score * 10000) / 10000,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, limit);
}

/** 模式 A 检索词：慢性病 + 异常/趋势指标标准名 + 在用药通用名/商品名（全部来自确定性快照）。 */
export function buildSnapshotQuery(snapshot: DeterministicSnapshot): string {
  const parts = new Set<string>();
  for (const condition of snapshot.member.chronicConditions) parts.add(condition);
  for (const item of snapshot.labEvaluations) {
    if (item.status === 'high' || item.status === 'low' || item.status === 'red_flag') {
      parts.add(item.standardName);
    }
  }
  for (const trend of snapshot.trendAlerts) {
    if (trend.trendAlert !== 'stable') parts.add(trend.standardName);
  }
  for (const med of snapshot.activeMedications) {
    parts.add(med.genericName);
    parts.add(med.brandName);
  }
  return [...parts].join(' ');
}