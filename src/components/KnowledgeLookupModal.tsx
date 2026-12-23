import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronDown,
  Layers,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import drugDb from '../data/drugRulesDb.json';
import guidelineDb from '../data/guidelineRagDb.json';
import { db } from '../db/dexieDb';
import {
  checkMedicationSafety,
  parseDrugName,
  type DrugEntry,
} from '../engine/cdssChecker';
import { buildDeterministicSnapshot } from '../engine/snapshotBuilder';
import {
  buildSnapshotQuery,
  type GuidelineSnippet,
} from '../engine/ragRetriever';
import {
  isGuidelineEligibleForMember,
  memberHasAscvd,
  publishRagTrace,
  runTransparentRagPipeline,
  type RagPipelineTrace,
  type RagTraceHit,
} from '../engine/ragEngine';
import AiAssistantDrawer from './AiAssistantDrawer';
import type {
  DeterministicSnapshot,
  MemberPouch,
  SafetyAlert,
} from '../types';

interface LeafletEntry extends DrugEntry {
  category: string;
  defaultDosage: string;
  defaultFrequency: string;
  appearanceTag?: string;
  searchKeywords?: string[];
}

/** 索引视图：类别 → 绑定慢病/人群标签（端侧确定性映射）。 */
const CONDITION_TAGS: Record<string, string> = {
  降压药: '高血压',
  降糖药: '糖尿病',
  调脂药: '高血脂',
  抗血小板: '心脑血管病',
  抗凝药: '房颤/血栓',
  抗心绞痛: '冠心病',
  降尿酸药: '高尿酸/痛风',
  抗痛风药: '痛风',
  内分泌用药: '甲状腺功能减退',
  平喘药: '哮喘/慢阻肺',
  前列腺用药: '前列腺增生',
  抗抑郁药: '抑郁/焦虑',
  镇静催眠药: '失眠',
};

const allDrugs = (drugDb as unknown as { drugs: LeafletEntry[] }).drugs;
const allSnippets = (guidelineDb as { snippets: GuidelineSnippet[] }).snippets;

type LookupTab = 'drugs' | 'guidelines';
type GuideGroup = 'all' | 'elder' | 'adult' | 'child';

const GUIDE_GROUPS: { key: GuideGroup; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'elder', label: '长辈' },
  { key: 'adult', label: '成人' },
  { key: 'child', label: '儿童' },
];

interface CheckResult {
  drugLabel: string;
  memberName: string;
  alerts: SafetyAlert[];
}

interface AiRequest {
  snapshot: DeterministicSnapshot;
  question: string;
}

interface KnowledgeLookupModalProps {
  members: MemberPouch[];
  defaultMemberId?: string;
  onClose: () => void;
  /** 📷 拍照识药：跳转 CaptureFlow 药盒模式。 */
  onCaptureDrug?: (memberId?: string) => void;
  /** 从检验卡「端侧 RAG 指南依据」进入时预填指南检索词并直达指南 tab。 */
  initialGuideQuery?: string;
  /** V5.1 P1-1：成员切换回传 App，右栏透视台成员/CDSS/RAG 同步同一成员。 */
  onMemberChange?: (memberId: string) => void;
}

function matchesDrug(drug: LeafletEntry, query: string): boolean {
  const key = query.trim().toLowerCase();
  if (!key) return true;
  // P0-02：搜索词含规格/包装/括号时按规范化候选文本匹配
  const parsed = parseDrugName(query);
  const keys = [
    key,
    ...parsed.candidates.map((candidate) => candidate.toLowerCase()),
  ].filter((item) => item.length > 0);
  const haystacks = [
    drug.genericName,
    ...drug.brandNames,
    ...drug.activeIngredients,
    drug.category,
    drug.appearanceTag ?? '',
    drug.usageSummary,
    ...(drug.searchKeywords ?? []),
  ].map((item) => item.toLowerCase());
  return keys.some((candidate) =>
    haystacks.some(
      (haystack) =>
        haystack.includes(candidate) ||
        (candidate.length >= 3 && haystack.length >= 3 && candidate.includes(haystack)),
    ),
  );
}

function matchesSnippet(snippet: GuidelineSnippet, query: string): boolean {
  const key = query.trim().toLowerCase();
  if (!key) return true;
  return (
    snippet.title.toLowerCase().includes(key) ||
    snippet.content.toLowerCase().includes(key) ||
    snippet.keywords.some((keyword) => keyword.toLowerCase().includes(key))
  );
}

export default function KnowledgeLookupModal({
  members,
  defaultMemberId,
  onClose,
  onCaptureDrug,
  initialGuideQuery,
  onMemberChange,
}: KnowledgeLookupModalProps) {
  const [tab, setTab] = useState<LookupTab>(
    initialGuideQuery ? 'guidelines' : 'drugs',
  );
  const [drugQuery, setDrugQuery] = useState('');
  const [category, setCategory] = useState<string>('全部');
  const [selectedDrug, setSelectedDrug] = useState<LeafletEntry | null>(null);
  const [memberId, setMemberId] = useState<string>(
    defaultMemberId ?? members[0]?.id ?? '',
  );
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [guideQuery, setGuideQuery] = useState(initialGuideQuery ?? '');
  const [guideGroup, setGuideGroup] = useState<GuideGroup>('all');
  const [aiRequest, setAiRequest] = useState<AiRequest | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [indexView, setIndexView] = useState(false);
  // V5.1 P2：记录打开说明书时的搜索词，一键核对回显用户实际搜索的品牌
  const [openedQuery, setOpenedQuery] = useState('');
  const [memberRag, setMemberRag] = useState<{
    memberId: string;
    trace: RagPipelineTrace;
  } | null>(null);

  // V5-M3：选中成员即按「成员画像」端侧 RAG 召回并重排指南（0 网络等待）
  useEffect(() => {
    const member = members.find((m) => m.id === memberId);
    if (!member) {
      setMemberRag(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const [labs, meds, symptoms] = await Promise.all([
        db.labRecords.where('memberId').equals(member.id).toArray(),
        db.medications.where('memberId').equals(member.id).toArray(),
        db.symptoms.where('memberId').equals(member.id).toArray(),
      ]);
      if (cancelled) return;
      const snapshot = buildDeterministicSnapshot(
        member,
        labs,
        meds,
        new Date(),
        symptoms,
      );
      const trace = runTransparentRagPipeline(
        buildSnapshotQuery(snapshot),
        snapshot,
      );
      setMemberRag({ memberId: member.id, trace });
      publishRagTrace(trace);
      onMemberChange?.(member.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [memberId, members, onMemberChange]);

  const memberGuidelineHits = useMemo(() => {
    if (!memberRag || memberRag.memberId !== memberId) return null;
    const map = new Map<string, RagTraceHit>();
    for (const hit of [
      ...memberRag.trace.acceptedHits,
      ...memberRag.trace.filteredHits,
    ]) {
      if (hit.sourceType === 'guideline') map.set(hit.id, hit);
    }
    return map;
  }, [memberRag, memberId]);

  const categories = useMemo(
    () => ['全部', ...new Set(allDrugs.map((drug) => drug.category))],
    [],
  );

  const filteredDrugs = useMemo(
    () =>
      allDrugs.filter(
        (drug) =>
          (category === '全部' || drug.category === category) &&
          matchesDrug(drug, drugQuery),
      ),
    [drugQuery, category],
  );

  const filteredSnippets = useMemo(() => {
    const member = members.find((m) => m.id === memberId);
    const memberAge = member ? new Date().getFullYear() - member.birthYear : null;
    // V6-M1：浏览列表与召回共用同一门控（年龄组/儿科限定/ASCVD 一级预防）
    const hasAscvd = member
      ? memberHasAscvd(member.chronicConditions, member.surgeries ?? [])
      : false;
    const base = allSnippets.filter(
      (snippet) =>
        (guideGroup === 'all' || snippet.targetGroups.includes(guideGroup)) &&
        (memberAge == null ||
          isGuidelineEligibleForMember(snippet, memberAge, hasAscvd)) &&
        matchesSnippet(snippet, guideQuery),
    );
    if (!memberGuidelineHits || memberGuidelineHits.size === 0) return base;
    const byId = new Map(base.map((snippet) => [snippet.id, snippet]));
    const pinned: GuidelineSnippet[] = [];
    for (const id of memberGuidelineHits.keys()) {
      const snippet = byId.get(id);
      if (snippet) {
        pinned.push(snippet);
        byId.delete(id);
      }
    }
    return [...pinned, ...base.filter((snippet) => byId.has(snippet.id))];
  }, [guideQuery, guideGroup, memberGuidelineHits, members, memberId]);

  // 索引视图：performance.now() 实测端侧全量检索耗时（绝不硬编码）
  const indexData = useMemo(() => {
    if (!indexView) return null;
    const t0 = performance.now();
    const rows = allDrugs.filter(
      (drug) =>
        (category === '全部' || drug.category === category) &&
        matchesDrug(drug, drugQuery),
    );
    return { rows, ms: performance.now() - t0 };
  }, [indexView, category, drugQuery]);

  const selectedMember = members.find((member) => member.id === memberId);

  const openDrug = (drug: LeafletEntry) => {
    setSelectedDrug(drug);
    setOpenedQuery(drugQuery.trim());
    setCheckResult(null);
    setCheckError('');
  };

  const runSafetyCheck = async () => {
    if (!selectedDrug || !selectedMember || checking) return;
    setChecking(true);
    setCheckError('');
    try {
      const meds = await db.medications
        .where('memberId')
        .equals(selectedMember.id)
        .toArray();
      // V5.1 P2：回显用户搜索命中的品牌（如 压氏达），而非硬编码首个品牌别名
      const queryKey = openedQuery.toLowerCase();
      const matchedBrand = queryKey
        ? selectedDrug.brandNames.find((brand) =>
            brand.toLowerCase().includes(queryKey),
          )
        : undefined;
      const candidateBrand =
        matchedBrand ?? selectedDrug.brandNames[0] ?? selectedDrug.genericName;
      const drugLabel = matchedBrand
        ? `${matchedBrand}（通用名：${selectedDrug.genericName}）`
        : queryKey &&
            selectedDrug.genericName.toLowerCase().includes(queryKey)
          ? selectedDrug.genericName
          : candidateBrand;
      const alerts = checkMedicationSafety(
        {
          brandName: candidateBrand,
          genericName: selectedDrug.genericName,
          activeIngredients: selectedDrug.activeIngredients,
          allergyClass: selectedDrug.allergyClass ?? undefined,
        },
        meds,
        selectedMember.allergies,
      );
      setCheckResult({
        drugLabel,
        memberName: selectedMember.name,
        alerts,
      });
    } catch {
      setCheckError('核对失败，请重试');
    } finally {
      setChecking(false);
    }
  };

  const askAiWithGuideline = async (snippet: GuidelineSnippet) => {
    if (!selectedMember || aiLoading) return;
    setAiLoading(true);
    setCheckError('');
    try {
      const [labs, meds, symptoms] = await Promise.all([
        db.labRecords.where('memberId').equals(selectedMember.id).toArray(),
        db.medications.where('memberId').equals(selectedMember.id).toArray(),
        db.symptoms.where('memberId').equals(selectedMember.id).toArray(),
      ]);
      setAiRequest({
        snapshot: buildDeterministicSnapshot(
          selectedMember,
          labs,
          meds,
          new Date(),
          symptoms,
        ),
        question: `关于「${snippet.title}」，结合${selectedMember.name}的档案，我需要注意什么？`,
      });
    } catch {
      setCheckError('读取家人档案失败，请重试');
    } finally {
      setAiLoading(false);
    }
  };

  const memberSelector = selectedMember && (
    <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
      <span className="shrink-0 text-xs text-slate-500">家人</span>
      {members.map((member) => (
        <button
          key={member.id}
          type="button"
          onClick={() => {
            setMemberId(member.id);
            setCheckResult(null);
          }}
          aria-pressed={member.id === memberId}
          className={`h-11 shrink-0 rounded-full px-3.5 text-xs font-medium ring-1 ${
            member.id === memberId
              ? 'bg-teal-600 text-white ring-teal-600'
              : 'bg-white text-slate-600 ring-slate-200 active:bg-slate-100'
          }`}
        >
          {member.name}
        </button>
      ))}
    </div>
  );

  const renderDrugDetail = (drug: LeafletEntry) => (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => setSelectedDrug(null)}
        className="flex h-11 items-center gap-1 rounded-xl px-2 text-xs font-medium text-teal-700 active:bg-teal-50"
      >
        <ChevronLeft size={16} />
        返回药品列表
      </button>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900">
            {drug.genericName}
          </h3>
          <span className="shrink-0 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-700 ring-1 ring-teal-100">
            {drug.category}
          </span>
        </div>
        <div className="mt-2 space-y-2 text-sm leading-6 text-slate-700">
          <p>
            <span className="text-xs text-slate-400">常见商品名：</span>
            {drug.brandNames.join('、')}
          </p>
          <p>
            <span className="text-xs text-slate-400">核心活性成分：</span>
            {drug.activeIngredients.join('、')}
          </p>
          <p>
            <span className="text-xs text-slate-400">所属过敏大类：</span>
            {drug.allergyClass ? (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600 ring-1 ring-red-200">
                {drug.allergyClass}
              </span>
            ) : (
              '无已知专属过敏大类'
            )}
          </p>
        </div>
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
        <h4 className="text-sm font-semibold text-slate-800">参考用法说明</h4>
        <p className="mt-1 text-sm leading-6 text-slate-700">
          {drug.usageSummary}
        </p>
        <p className="mt-1.5 text-xs leading-5 text-slate-500">
          说明书常见用法：{drug.defaultDosage}，{drug.defaultFrequency}
        </p>
        <p className="mt-1 text-[10px] text-slate-400">
          仅为说明书科普信息，实际剂量与频次请遵医嘱
        </p>
      </div>

      {drug.dietaryWarnings.length > 0 && (
        <div
          data-dietary-warnings
          className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200"
        >
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-amber-800">
            <AlertTriangle size={15} />
            饮食与行为禁忌
          </h4>
          <ul className="mt-1.5 space-y-1 text-sm leading-6 text-amber-800">
            {drug.dietaryWarnings.map((warning) => (
              <li key={warning}>· {warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
        <h4 className="text-sm font-semibold text-slate-800">用药安全一键核对</h4>
        <div className="mt-2">{memberSelector}</div>
        <button
          type="button"
          data-safety-check
          onClick={() => void runSafetyCheck()}
          disabled={!selectedMember || checking}
          className="mt-2.5 flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 text-sm font-semibold text-white active:bg-teal-700 disabled:opacity-50"
        >
          <ShieldCheck size={17} />
          {checking
            ? '核对中…'
            : `一键核对：能不能给${selectedMember?.name ?? '家人'}吃？`}
        </button>

        {checkError && (
          <p role="alert" className="mt-2 text-xs text-red-600">
            {checkError}
          </p>
        )}

        {checkResult && checkResult.alerts.length === 0 && (
          <div
            data-check-green
            className="mt-2.5 rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200"
          >
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
              <ShieldCheck size={16} />
              未发现与当前在服药/过敏史冲突
            </p>
            <p className="mt-1 text-xs leading-5 text-emerald-700">
              规则库未检出 {checkResult.drugLabel} 与
              {checkResult.memberName}的在用药、过敏史冲突。用药前仍请咨询医生或药师。
            </p>
          </div>
        )}

        {checkResult && checkResult.alerts.length > 0 && (
          <div
            data-check-red
            className="mt-2.5 space-y-2 rounded-xl bg-red-50 p-3 ring-1 ring-red-200"
          >
            <p className="flex items-center gap-1.5 text-sm font-bold text-red-700">
              <AlertTriangle size={16} />
              拦截警告：不建议直接给{checkResult.memberName}服用
            </p>
            {checkResult.alerts.map((alert, index) => (
              <div
                key={`${alert.type}-${index}`}
                className="rounded-lg bg-white p-2.5 ring-1 ring-red-100"
              >
                <p className="text-xs font-semibold text-red-700">
                  {alert.title}
                </p>
                <p className="mt-0.5 text-xs leading-5 text-red-600">
                  {alert.detail}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label="查药与医学指南"
      data-knowledge-modal
    >
      <button
        type="button"
        aria-label="关闭查药抽屉"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/45"
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex h-[88dvh] w-full max-w-[430px] flex-col rounded-t-3xl bg-slate-50 shadow-2xl">
        <header className="rounded-t-3xl border-b border-slate-200/70 bg-white px-4 pb-2 pt-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-600 ring-1 ring-teal-100">
              <BookOpen size={16} />
            </span>
            <h2 className="min-w-0 flex-1 truncate text-base font-bold text-slate-900">
              常用药说明书与医学指南速查
            </h2>
            {tab === 'drugs' && !selectedDrug && (
              <button
                type="button"
                data-index-view-toggle
                aria-pressed={indexView}
                onClick={() => setIndexView((prev) => !prev)}
                className={`flex h-11 shrink-0 items-center gap-1 rounded-xl px-2 text-[11px] font-medium ${
                  indexView
                    ? 'bg-teal-50 text-teal-700 ring-1 ring-teal-200'
                    : 'text-slate-400 active:bg-slate-100'
                }`}
              >
                <Layers size={14} />
                索引视图
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 active:bg-slate-100"
            >
              <X size={20} />
            </button>
          </div>
          <p className="mt-0.5 truncate text-[10px] text-slate-400">
            本地说明书与白名单指南科普，不构成临床诊断或处方建议
          </p>
          <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { key: 'drugs', label: '常用药说明书' },
                { key: 'guidelines', label: '医学指南库' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                aria-pressed={tab === item.key}
                className={`h-11 rounded-lg text-xs font-medium transition-colors ${
                  tab === item.key
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-500 active:bg-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <div
          className="flex-1 overflow-y-auto px-4 py-3"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {tab === 'drugs' ? (
            selectedDrug ? (
              renderDrugDetail(selectedDrug)
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-teal-500">
                    <Search size={16} className="shrink-0 text-slate-400" />
                    <input
                      value={drugQuery}
                      onChange={(event) => setDrugQuery(event.target.value)}
                      placeholder="搜药名 / 外观 / 症状关键词"
                      aria-label="搜索药品"
                      data-drug-search
                      className="h-full min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                    />
                  </label>
                  {onCaptureDrug && (
                    <button
                      type="button"
                      data-capture-drug
                      onClick={() => onCaptureDrug(selectedMember?.id)}
                      className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-teal-600 px-3 text-xs font-semibold text-white active:bg-teal-700"
                    >
                      📷 拍照识药
                    </button>
                  )}
                </div>
                <div className="flex snap-x gap-1.5 overflow-x-auto pb-0.5 pr-4 no-scrollbar">
                  {categories.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setCategory(item)}
                      aria-pressed={category === item}
                      className={`h-11 shrink-0 snap-start rounded-full px-3 text-xs font-medium ring-1 ${
                        category === item
                          ? 'bg-teal-600 text-white ring-teal-600'
                          : 'bg-white text-slate-600 ring-slate-200 active:bg-slate-100'
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                  <span aria-hidden className="w-4 shrink-0" />
                </div>
                {indexView && indexData ? (
                  <>
                    <p
                      data-index-latency
                      className="text-[11px] font-medium text-teal-700"
                    >
                      端侧全量检索 {indexData.ms.toFixed(1)}ms · 本次检索未调用云端 · 共{' '}
                      {indexData.rows.length} 种
                    </p>
                    {indexData.rows.length === 0 ? (
                      <p className="py-8 text-center text-sm text-slate-400">
                        未找到匹配药品，试试通用名、外观或症状关键词
                      </p>
                    ) : (
                      indexData.rows.map((drug) => {
                        const tags = [
                          CONDITION_TAGS[drug.category] ?? null,
                          drug.usageSummary.includes('儿童') ||
                          drug.feverMedClass
                            ? '儿童相关'
                            : null,
                          drug.allergyClass
                            ? `过敏大类:${drug.allergyClass}`
                            : null,
                        ].filter((tag): tag is string => Boolean(tag));
                        return (
                          <div
                            key={drug.id}
                            data-index-chunk={drug.id}
                            className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200/70"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="min-w-0 truncate text-sm font-semibold text-slate-800">
                                {drug.genericName}
                              </p>
                              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                                {drug.category}
                                {drug.appearanceTag
                                  ? ` · ${drug.appearanceTag}`
                                  : ''}
                              </span>
                            </div>
                            <div className="mt-2 space-y-1.5 text-xs leading-5">
                              <p className="text-slate-600">
                                <span className="font-semibold text-teal-700">
                                  适应症
                                </span>{' '}
                                {drug.usageSummary}
                              </p>
                              <p className="text-slate-600">
                                <span className="font-semibold text-red-600">
                                  禁忌
                                </span>{' '}
                                {drug.allergyClass
                                  ? `${drug.allergyClass}过敏者禁用`
                                  : '无已知专属过敏大类，详见说明书'}
                              </p>
                              <div className="text-slate-600">
                                <span className="font-semibold text-amber-700">
                                  药物相互作用 · 饮食红线
                                </span>
                                <ul className="mt-0.5 space-y-0.5">
                                  {drug.dietaryWarnings.map((warning) => (
                                    <li key={warning}>· {warning}</li>
                                  ))}
                                </ul>
                              </div>
                              {tags.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] text-teal-700 ring-1 ring-teal-100"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-400">
                      共 {filteredDrugs.length} 种药品 · 点击查看说明书与一键核对
                    </p>
                    {filteredDrugs.length === 0 ? (
                      <p className="py-8 text-center text-sm text-slate-400">
                        未找到匹配药品，试试通用名、外观或症状关键词
                      </p>
                    ) : (
                      filteredDrugs.map((drug) => (
                        <button
                          key={drug.id}
                          type="button"
                          data-drug-item={drug.id}
                          onClick={() => openDrug(drug)}
                          className="flex w-full items-center gap-2 rounded-2xl bg-white p-3 text-left shadow-sm ring-1 ring-slate-200/70 active:bg-slate-50"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-slate-800">
                              {drug.brandNames[0] ?? drug.genericName}
                              <span className="ml-1.5 text-xs font-normal text-slate-400">
                                {drug.genericName}
                              </span>
                            </p>
                            <p className="mt-0.5 truncate text-xs text-slate-500">
                              {drug.activeIngredients.join('、')} ·{' '}
                              {drug.category}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {drug.appearanceTag && (
                              <span className="max-w-[120px] truncate rounded-full bg-teal-50 px-2 py-0.5 text-[10px] text-teal-600 ring-1 ring-teal-100">
                                {drug.appearanceTag}
                              </span>
                            )}
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                              说明书
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </>
                )}
              </div>
            )
          ) : (
            <div className="space-y-2.5">
              <label className="flex h-11 items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-teal-500">
                <Search size={16} className="shrink-0 text-slate-400" />
                <input
                  value={guideQuery}
                  onChange={(event) => setGuideQuery(event.target.value)}
                  placeholder="搜指南主题 / 关键词"
                  aria-label="搜索医学指南"
                  data-guide-search
                  className="h-full min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
                />
              </label>
              <div className="flex gap-1.5">
                {GUIDE_GROUPS.map((group) => (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => setGuideGroup(group.key)}
                    aria-pressed={guideGroup === group.key}
                    className={`h-11 flex-1 rounded-full text-xs font-medium ring-1 ${
                      guideGroup === group.key
                        ? 'bg-teal-600 text-white ring-teal-600'
                        : 'bg-white text-slate-600 ring-slate-200 active:bg-slate-100'
                    }`}
                  >
                    {group.label}
                  </button>
                ))}
              </div>
              <div className="px-4">{memberSelector}</div>
              {memberRag && memberRag.memberId === memberId && selectedMember && (
                <p
                  data-rag-member-banner
                  className="rounded-xl bg-teal-50 px-3 py-2 text-[11px] font-medium leading-4 text-teal-800 ring-1 ring-teal-100"
                >
                  ⚡ 端侧 RAG 已按「{selectedMember.name} · 成员画像」本地召回{' '}
                  {
                    memberRag.trace.acceptedHits.filter(
                      (hit) => hit.sourceType === 'guideline',
                    ).length
                  }{' '}
                  条高相关指南（{memberRag.trace.elapsedMs.toFixed(1)}ms · 0
                  数据出域）
                </p>
              )}
              {checkError && (
                <p role="alert" className="text-xs text-red-600">
                  {checkError}
                </p>
              )}
              <p data-guide-count className="text-[11px] text-slate-400">
                按当前规则筛选 {filteredSnippets.length} 条 / 全库{' '}
                {guidelineDb.snippets.length} 条白名单指南 · 点开看全文与出处
              </p>
              {filteredSnippets.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">
                  未找到匹配指南，换个关键词试试
                </p>
              ) : (
                filteredSnippets.map((snippet) => {
                  const ragHit = memberGuidelineHits?.get(snippet.id);
                  return (
                  <details
                    key={snippet.id}
                    data-guide-item={snippet.id}
                    className={`group rounded-2xl bg-white shadow-sm ring-1 ${
                      ragHit?.passedThreshold
                        ? 'ring-emerald-200'
                        : 'ring-slate-200/70'
                    }`}
                  >
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold leading-5 text-slate-800">
                          {snippet.title}
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-teal-700">
                          {snippet.sourceName}
                        </p>
                        {ragHit && selectedMember && (
                          <span className="mt-1 flex flex-wrap items-center gap-1">
                            {ragHit.passedThreshold && (
                              <span
                                data-guide-member-badge
                                className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200"
                              >
                                与{selectedMember.name}相关 ·{' '}
                                {ragHit.score.toFixed(2)}
                              </span>
                            )}
                            {ragHit.matchedTerms.slice(0, 4).map((term) => (
                              <span
                                key={term}
                                className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-500"
                              >
                                {term}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                      <ChevronDown
                        size={16}
                        className="shrink-0 text-slate-400 transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <div className="border-t border-slate-100 px-3 pb-3 pt-2">
                      <p className="text-sm leading-6 text-slate-700">
                        {snippet.content}
                      </p>
                      <button
                        type="button"
                        onClick={() => void askAiWithGuideline(snippet)}
                        disabled={!selectedMember || aiLoading}
                        className="mt-2 flex h-11 items-center gap-1.5 rounded-xl bg-teal-50 px-3 text-xs font-semibold text-teal-700 ring-1 ring-teal-200 active:bg-teal-100 disabled:opacity-50"
                      >
                        <Sparkles size={14} />
                        {aiLoading
                          ? '正在读取档案…'
                          : `结合${selectedMember?.name ?? '家人'}档案问 AI`}
                      </button>
                    </div>
                  </details>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {aiRequest && (
        <AiAssistantDrawer
          snapshot={aiRequest.snapshot}
          initialQuestion={aiRequest.question}
          onClose={() => setAiRequest(null)}
        />
      )}
    </div>
  );
}