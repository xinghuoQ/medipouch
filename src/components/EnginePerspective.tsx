import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileJson,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  buildDeterministicSnapshot,
  computeMedStats,
  judgeLabInterpretation,
  LAB_INTERPRETATION_TEXT,
  type LabInterpretationState,
} from '../engine/snapshotBuilder';
import {
  GUIDELINE_POOL_SIZE,
  buildSnapshotQuery,
  retrieveGuidelines,
} from '../engine/ragRetriever';
import {
  getLatestRagTrace,
  subscribeRagEvidenceFocus,
  subscribeRagTraceForMember,
  type RagPipelineTrace,
  type RagTraceHit,
} from '../engine/ragEngine';
import { liveQuery } from 'dexie';
import { db } from '../db/dexieDb';
import {
  buildReconciliationHandover,
  deriveMedDiscrepancies,
} from '../engine/reconcileEngine';
import type {
  LabRecord,
  MedicationRecord,
  MedReconciliationRecord,
  MemberPouch,
  VisitRecord,
} from '../types';

interface EnginePerspectiveProps {
  member: MemberPouch | null;
}

const TREND_LABEL: Record<string, string> = {
  rising_toward_limit: '连续上行 · 逼近上限',
  falling_toward_limit: '连续下行 · 逼近下限',
  stable: '平稳',
};

const CHANNEL_LABELS: Record<RagTraceHit['matchChannel'], string> = {
  drug_entity: '药名实体',
  symptom_keyword: '症状关键词',
  profile_context: '画像关联',
  semantic_overlap: '语义重叠',
};

const CDSS_RULES = [
  { type: 'duplicate_ingredient', label: '重复成分检测' },
  { type: 'ddi', label: '药物相互作用（DDI）' },
  { type: 'allergy', label: '过敏禁忌拦截' },
] as const;

function StatusDot({ ok }: { ok: boolean }) {
  return (
    <span
      className={`inline-block h-2 w-2 rounded-full ${
        ok ? 'bg-emerald-500' : 'bg-red-500'
      }`}
    />
  );
}

export default function EnginePerspective({
  member,
}: EnginePerspectiveProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [labs, setLabs] = useState<LabRecord[]>([]);
  const [meds, setMeds] = useState<MedicationRecord[]>([]);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [reconRecords, setReconRecords] = useState<MedReconciliationRecord[]>([]);

  // P0-2：四表全部 liveQuery 订阅（含 V6-M2 对账表）——加药/停用/删除/恢复/打卡/
  // 导入备份/清空数据后不刷新即重算，与左侧页面读同一份 IndexedDB 状态、同一套重算函数。
  useEffect(() => {
    if (!member) {
      setLabs([]);
      setMeds([]);
      setVisits([]);
      setReconRecords([]);
      return;
    }
    const subscriptions = [
      liveQuery(() =>
        db.labRecords.where('memberId').equals(member.id).toArray(),
      ).subscribe({ next: setLabs, error: () => setLabs([]) }),
      liveQuery(() =>
        db.medications.where('memberId').equals(member.id).toArray(),
      ).subscribe({ next: setMeds, error: () => setMeds([]) }),
      liveQuery(() =>
        db.visits.where('memberId').equals(member.id).toArray(),
      ).subscribe({ next: setVisits, error: () => setVisits([]) }),
      liveQuery(() =>
        db.medReconciliations.where('memberId').equals(member.id).toArray(),
      ).subscribe({
        next: setReconRecords,
        error: () => setReconRecords([]),
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe();
    };
  }, [member]);

  const reconPairs = useMemo(
    () =>
      member
        ? deriveMedDiscrepancies(meds, visits, reconRecords, member.id)
        : [],
    [member, meds, visits, reconRecords],
  );

  const snapshot = useMemo(
    () => (member ? buildDeterministicSnapshot(member, labs, meds) : null),
    [member, labs, meds],
  );

  const takingBothPairs = useMemo(
    () => reconPairs.filter((pair) => pair.status === 'taking_both'),
    [reconPairs],
  );

  const medStats = useMemo(
    () => (snapshot ? computeMedStats(meds) : null),
    [snapshot, meds],
  );

  const ragHits = useMemo(
    () =>
      snapshot
        ? retrieveGuidelines(
            buildSnapshotQuery(snapshot),
            snapshot.member.age,
          )
        : [],
    [snapshot],
  );

  // V5-M3：订阅共享 RAG trace，左侧提问/成员画像召回 → 右栏三步追踪器实时联动
  // V6-M1：按当前成员隔离——切袋即清空，其他成员（含晚到）的 trace 一律丢弃
  const [liveTrace, setLiveTrace] = useState<RagPipelineTrace | null>(null);
  const [focusedHitId, setFocusedHitId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [pinnedHit, setPinnedHit] = useState<RagTraceHit | null>(null);
  const ragSectionRef = useRef<HTMLElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const memberIdRef = useRef<string | null>(null);

  useEffect(() => {
    memberIdRef.current = member?.id ?? null;
    if (!member) {
      setLiveTrace(null);
      return;
    }
    const latest = getLatestRagTrace();
    setLiveTrace(latest?.memberId === member.id ? latest : null);
    return subscribeRagTraceForMember(member.id, setLiveTrace);
  }, [member]);

  // 新一轮检索 → 移除上一轮兜底置顶的证据卡
  useEffect(() => {
    setPinnedHit(null);
  }, [liveTrace]);

  useEffect(
    () =>
      subscribeRagEvidenceFocus((hitId, hit) => {
        setFocusedHitId(hitId);
        // P0-3：聚焦即自动展开该证据卡的证据摘录
        setExpandedIds((prev) =>
          prev.includes(hitId) ? prev : [...prev, hitId],
        );
        const selector = `[data-evidence-card="${CSS.escape(hitId)}"]`;
        const scrollToCard = () => {
          ragSectionRef.current
            ?.querySelector(selector)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        };
        if (ragSectionRef.current?.querySelector(selector)) {
          scrollToCard();
        } else {
          // 引用不在当前 acceptedHits（被过滤/白名单兜底）→ 置顶渲染聚焦卡
          // V6-M1：兜底同样按当前成员过滤，避免展示其他成员的 trace
          const latest = getLatestRagTrace();
          const trace =
            latest?.memberId === memberIdRef.current ? latest : null;
          const resolved =
            hit ??
            trace?.acceptedHits.find((h) => h.id === hitId) ??
            trace?.filteredHits.find((h) => h.id === hitId) ??
            null;
          if (resolved) {
            setPinnedHit(resolved);
            window.setTimeout(scrollToCard, 60);
          }
        }
        if (focusTimerRef.current != null) window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = window.setTimeout(() => {
          setFocusedHitId(null);
          focusTimerRef.current = null;
        }, 2500);
      }),
    [],
  );

  useEffect(
    () => () => {
      if (focusTimerRef.current != null) window.clearTimeout(focusTimerRef.current);
    },
    [],
  );

  const abnormalLatest = useMemo(() => {
    if (!snapshot) return [];
    const seen = new Set<string>();
    return snapshot.labEvaluations
      .filter(
        (item) =>
          item.status === 'high' ||
          item.status === 'low' ||
          item.status === 'red_flag',
      )
      .sort((a, b) => b.testDate.localeCompare(a.testDate))
      .filter((item) => {
        const key = item.canonicalId ?? item.rawName;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 3);
  }, [snapshot]);

  const trends = useMemo(
    () =>
      (snapshot?.trendAlerts ?? []).filter(
        (trend) => trend.trendAlert !== 'stable',
      ),
    [snapshot],
  );

  /** 检验判读三态：零记录 / 无有效参考区间 / 均在参考范围内（与复诊摘要口径一致）。 */
  const labInterpretation: LabInterpretationState = useMemo(
    () =>
      snapshot
        ? judgeLabInterpretation(labs, snapshot.labEvaluations)
        : 'no_records',
    [snapshot, labs],
  );

  /** V5.1 P0-3：证据卡含可展开证据摘录；引用聚焦时自动展开。 */
  const renderEvidenceCard = (hit: RagTraceHit) => {
    const expanded = expandedIds.includes(hit.id);
    return (
      <div
        key={hit.id}
        data-evidence-card={hit.id}
        className={`rounded-lg p-2 ring-1 transition-all ${
          focusedHitId === hit.id
            ? 'bg-teal-50 ring-2 ring-teal-400'
            : 'bg-slate-50 ring-slate-200/60'
        }`}
      >
        <p className="truncate text-[10px] font-semibold text-slate-700">
          {hit.citationTag} {hit.title}
        </p>
        <p className="mt-0.5 flex items-center gap-1 text-[9px] text-slate-400">
          <span className="shrink-0 rounded-full bg-teal-50 px-1.5 py-0.5 text-teal-600 ring-1 ring-teal-100">
            {CHANNEL_LABELS[hit.matchChannel]}
          </span>
          <span className="truncate">{hit.sourceName}</span>
        </p>
        <div className="mt-1 flex items-center gap-1.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/70">
            <div
              className="h-full rounded-full bg-teal-500"
              style={{ width: `${Math.round(hit.score * 100)}%` }}
            />
          </div>
          <span className="text-[9px] font-bold tabular-nums text-slate-600">
            {hit.score.toFixed(2)}
          </span>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() =>
            setExpandedIds((prev) =>
              expanded ? prev.filter((id) => id !== hit.id) : [...prev, hit.id],
            )
          }
          className="mt-1 flex items-center gap-0.5 text-[9px] font-medium text-teal-600"
        >
          <ChevronDown
            size={10}
            className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
          证据摘录
        </button>
        {expanded && (
          <p
            data-evidence-excerpt
            className="mt-1 rounded-md bg-white p-1.5 text-[10px] leading-4 text-slate-600 ring-1 ring-slate-200/60"
          >
            {hit.excerpt}
          </p>
        )}
      </div>
    );
  };

  return (
    <aside
      data-engine-panel
      className="hidden w-[400px] shrink-0 lg:block"
      aria-label="确定性引擎实时透视台"
    >
      <div className="sticky top-6 overflow-hidden rounded-3xl bg-white shadow-[0_8px_40px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-600 text-white">
              <Cpu size={16} />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                确定性引擎实时透视台
              </h2>
              <p
                data-engine-subtitle
                className="text-[10px] font-semibold text-teal-700"
              >
                家医袋如何得出这个结论
              </p>
              <p className="text-[10px] font-medium text-slate-400">
                确定性规则前置 · 白名单证据约束
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开透视台' : '折叠透视台'}
            data-engine-collapse
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            {collapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </button>
        </div>

        {!collapsed && (
          <div className="max-h-[calc(100dvh-8.5rem)] overflow-y-auto p-4">
            <div
              data-engine-member
              className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70"
            >
              <span className="text-xs text-slate-500">当前联动成员</span>
              <span className="text-sm font-bold text-slate-900">
                {member ? `${member.name}（${member.relation}）` : '未选择'}
              </span>
            </div>

            {!member ? (
              <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-center text-xs text-slate-400">
                在左侧手机中打开档案袋或「去医院」页，即可实时透视引擎状态
              </p>
            ) : snapshot ? (
              <>
                <section className="mt-4">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Activity size={14} className="text-teal-600" />
                      当前档案分析
                    </h3>
                    <p className="mt-0.5 pl-5 text-[9.5px] font-semibold tracking-wide text-slate-400">
                      DeterministicSnapshot
                    </p>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/60">
                      <p className="text-[10px] text-slate-400">
                        近 7 天服药依从性
                      </p>
                      <p
                        className="mt-0.5 text-lg font-bold text-slate-900"
                        data-engine-adherence={snapshot.adherence7dPercent ?? ''}
                      >
                        {snapshot.adherence7dPercent != null
                          ? `${snapshot.adherence7dPercent}%`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/60">
                      <p className="text-[10px] text-slate-400">今日待服</p>
                      <p
                        className="mt-0.5 text-lg font-bold text-slate-900"
                        data-engine-pending={medStats?.pendingToday ?? 0}
                      >
                        {medStats?.pendingToday ?? 0}
                        <span className="ml-1 text-[10px] font-medium text-slate-400">
                          次
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {abnormalLatest.length > 0 ? (
                      abnormalLatest.map((item) => (
                        <div
                          key={`${item.canonicalId ?? item.rawName}-${item.testDate}`}
                          className="flex items-center justify-between rounded-xl bg-amber-50/70 px-3 py-2 ring-1 ring-amber-100"
                        >
                          <span className="text-[11px] font-medium text-slate-700">
                            {item.standardName}
                          </span>
                          <span className="text-[11px] font-bold text-amber-700">
                            {item.value} {item.unit}
                            <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px]">
                              {item.status === 'red_flag'
                                ? '红旗'
                                : item.status === 'high'
                                  ? '偏高'
                                  : '偏低'}
                            </span>
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="rounded-xl bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-700 ring-1 ring-emerald-100">
                        {LAB_INTERPRETATION_TEXT[labInterpretation]}
                      </p>
                    )}
                    {trends.map((trend) => (
                      <div
                        key={trend.canonicalId}
                        data-engine-trend={trend.canonicalId}
                        className="rounded-xl bg-amber-50/70 px-3 py-2 ring-1 ring-amber-100"
                      >
                        <p className="flex items-center justify-between text-[11px] font-medium text-slate-700">
                          {trend.standardName}趋势
                          <span className="text-[10px] font-bold text-amber-700">
                            {TREND_LABEL[trend.trendAlert]}
                          </span>
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {trend.points.map((point) => point.value).join(' → ')}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="mt-4">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <ShieldAlert size={14} className="text-teal-600" />
                      用药安全检查
                    </h3>
                    <p className="mt-0.5 pl-5 text-[9.5px] font-semibold tracking-wide text-slate-400">
                      CDSS
                    </p>
                  </div>
                  {takingBothPairs.length > 0 && (
                    <div
                      role="alert"
                      data-taking-both-alert
                      className="mt-2 rounded-xl bg-red-50 px-3 py-2 ring-1 ring-red-200"
                    >
                      <p className="text-[11px] font-bold text-red-700">
                        🔴 家属自述疑似重复用药，待医生核实
                      </p>
                      <p className="mt-0.5 text-[10px] leading-4 text-red-600">
                        {takingBothPairs
                          .map(
                            (pair) =>
                              `${pair.active.drugName} × ${pair.purchase.drugName}（同含${pair.activeIngredient}）`,
                          )
                          .join('；')}
                        ，原始记录未改动，请医生优先核对。
                      </p>
                    </div>
                  )}
                  <div className="mt-2 space-y-1.5">
                    {CDSS_RULES.map((rule) => {
                      const baseHits = snapshot.medicationSafetyAlerts.filter(
                        (alert) => alert.type === rule.type,
                      );
                      const ruleTakingBoth =
                        rule.type === 'duplicate_ingredient' &&
                        takingBothPairs.length > 0;
                      // P0-04：对账自述「两种都在吃」等价于重复成分命中，右侧不得再显示绿色无冲突
                      const hits = ruleTakingBoth
                        ? [
                            ...baseHits,
                            ...takingBothPairs.map((pair) => ({
                              type: 'duplicate_ingredient' as const,
                              severity: 'critical' as const,
                              title: '家属自述疑似重复用药，待医生核实',
                              detail: `${pair.active.drugName} × ${pair.purchase.drugName}（同含${pair.activeIngredient}）`,
                              conflictingDrugNames: [
                                pair.active.drugName,
                                pair.purchase.drugName,
                              ],
                              matchedIngredientOrClass: pair.activeIngredient,
                            })),
                          ]
                        : baseHits;
                      const ok = hits.length === 0;
                      return (
                        <div
                          key={rule.type}
                          data-cdss-rule={rule.type}
                          data-cdss-status={ok ? 'pass' : 'hit'}
                          data-cdss-taking-both={ruleTakingBoth ? 'true' : undefined}
                          className={`rounded-xl px-3 py-2 ring-1 ${
                            ok
                              ? 'bg-emerald-50/60 ring-emerald-100'
                              : 'bg-red-50/70 ring-red-100'
                          }`}
                        >
                          <p className="flex items-center justify-between text-[11px] font-medium text-slate-700">
                            <span className="flex items-center gap-1.5">
                              <StatusDot ok={ok} />
                              {rule.label}
                            </span>
                            <span
                              data-cdss-count={hits.length}
                              className={`text-[10px] font-bold ${
                                ok ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {ok ? '未检出高危冲突' : `命中 ${hits.length} 条`}
                            </span>
                          </p>
                          {!ok && (
                            <p className="mt-1 text-[10px] leading-4 text-red-600">
                              {hits[0].title}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {reconPairs.length > 0 && (
                  <section className="mt-4" data-recon-evidence>
                    <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <ShieldAlert size={14} className="text-teal-600" />
                      用药差异核对证据
                    </h3>
                    <div className="mt-2 space-y-2">
                      {reconPairs.map((pair) => {
                        const handover = buildReconciliationHandover(pair);
                        const toneCls =
                          handover.badgeTone === 'red'
                            ? 'bg-red-50 text-red-700 ring-red-200'
                            : handover.badgeTone === 'amber'
                              ? 'bg-amber-50 text-amber-800 ring-amber-200'
                              : 'bg-slate-100 text-slate-600 ring-slate-200';
                        return (
                          <div
                            key={pair.id}
                            className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/60"
                          >
                            {[pair.active, pair.purchase].map((source) => (
                              <p
                                key={source.recordId}
                                className="text-[10px] leading-4 text-slate-600"
                              >
                                <span className="font-semibold text-slate-700">
                                  {source.drugName}
                                </span>
                                <span className="text-slate-400">
                                  {' '}
                                  · {source.recordedDate} · {source.sourceLabel}
                                </span>
                              </p>
                            ))}
                            <p className="mt-1 text-[10px] text-teal-700">
                              成分匹配规则：{pair.activeIngredient}
                              （药品规则库成分精确相交，原始记录不可变）
                            </p>
                            <p className="mt-1 flex items-center gap-1.5">
                              <span
                                data-recon-status={pair.status}
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ring-1 ${toneCls}`}
                              >
                                {handover.badgeText}
                              </span>
                            </p>
                            <p className="mt-1 text-[10px] leading-4 text-slate-500">
                              {handover.summaryLine}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="mt-4" ref={ragSectionRef}>
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <BookOpenCheck size={14} className="text-teal-600" />
                      本地医学证据库
                    </h3>
                    <p className="mt-0.5 pl-5 text-[9.5px] font-semibold tracking-wide text-slate-400">
                      端侧 RAG
                    </p>
                  </div>
                  <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/60">
                    <p className="flex items-center justify-between text-[11px] text-slate-600">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck size={13} className="text-emerald-600" />
                        白名单指南库就绪
                      </span>
                      <span className="font-bold text-slate-900">
                        {GUIDELINE_POOL_SIZE} 条
                      </span>
                    </p>
                    <p
                      data-rag-hits
                      className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600"
                    >
                      <span>最近检索命中</span>
                      <span className="font-bold text-teal-700">
                        {liveTrace
                          ? liveTrace.acceptedHits.length
                          : ragHits.length}{' '}
                        条
                      </span>
                    </p>
                    {!liveTrace && ragHits.length > 0 && (
                      <ul className="mt-1.5 space-y-1 border-t border-slate-200/70 pt-1.5">
                        {ragHits.map((hit) => (
                          <li
                            key={hit.id}
                            className="truncate text-[10px] text-slate-500"
                          >
                            · {hit.title}
                            <span className="ml-1 text-slate-300">
                              {hit.sourceName}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {liveTrace && (
                    <div className="mt-2 space-y-2" data-rag-pipeline-tracker>
                      <p className="text-[10px] leading-4 text-slate-400">
                        {liveTrace.memberLabel} · 端侧耗时{' '}
                        {liveTrace.elapsedMs.toFixed(1)}ms（performance.now
                        实测）· 本步在本机完成
                      </p>

                      <div className="rounded-xl bg-white p-2.5 ring-1 ring-slate-200/60">
                        <p className="text-[11px] font-bold text-slate-700">
                          ① 画像增强改写
                        </p>
                        <p className="mt-1 break-all text-[10px] text-slate-500">
                          原始提问：{liveTrace.rawQuery}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {liveTrace.injectedProfileTags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[9px] text-teal-700 ring-1 ring-teal-100"
                            >
                              [{tag}]
                            </span>
                          ))}
                        </div>
                        <p className="mt-1 break-all text-[10px] text-slate-600">
                          实际检索词：{liveTrace.rewrittenQuery}
                        </p>
                      </div>

                      <div className="rounded-xl bg-white p-2.5 ring-1 ring-slate-200/60">
                        <p className="text-[11px] font-bold text-slate-700">
                          ② 双路召回与重排得分
                        </p>
                        {liveTrace.decision !== 'grounded_pass' && (
                          <p
                            data-rag-intercept
                            role="alert"
                            className="mt-1.5 rounded-lg bg-red-50 px-2 py-1.5 text-[10px] font-bold leading-4 text-red-700 ring-1 ring-red-200"
                          >
                            {liveTrace.decision === 'refused_prescription'
                              ? '命中处方安全红线 → 已本地拦截，未触发模型生成'
                              : liveTrace.decision === 'local_safety_template'
                                ? '命中高风险联用警示 → 本地确定性安全模板，未调用云端模型'
                                : `最高分 ${liveTrace.topScore.toFixed(2)} < 准入阈值 ${liveTrace.threshold.toFixed(2)} → 已拦截，未触发模型生成`}
                          </p>
                        )}
                        <div className="mt-1.5 space-y-1.5">
                          {pinnedHit &&
                            !liveTrace.acceptedHits.some(
                              (h) => h.id === pinnedHit.id,
                            ) &&
                            renderEvidenceCard(pinnedHit)}
                          {liveTrace.acceptedHits.map(renderEvidenceCard)}
                          {liveTrace.acceptedHits.length === 0 && (
                            <p className="text-[10px] text-slate-400">
                              无达到准入阈值（{liveTrace.threshold.toFixed(2)}
                              ）的片段
                            </p>
                          )}
                        </div>
                        {liveTrace.filteredHits.length > 0 && (
                          <details className="group mt-1.5">
                            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 text-[10px] text-slate-400 [&::-webkit-details-marker]:hidden">
                              <ChevronDown
                                size={12}
                                className="transition-transform group-open:rotate-180"
                              />
                              已过滤低相关片段（{liveTrace.filteredHits.length}{' '}
                              条）
                            </summary>
                            <div className="space-y-1 pb-1">
                              {liveTrace.filteredHits.map((hit) => (
                                <p
                                  key={hit.id}
                                  className="text-[9px] leading-4 text-slate-400"
                                >
                                  {hit.citationTag} {hit.title} · 匹配分{' '}
                                  {hit.score.toFixed(2)}
                                </p>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>

                      <details className="group rounded-xl bg-white ring-1 ring-slate-200/60">
                        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 px-2.5 text-[10px] font-medium text-slate-600 [&::-webkit-details-marker]:hidden">
                          <FileJson size={12} className="shrink-0" />
                          <span className="flex-1">
                            ③ 查看送入模型的循证上下文
                          </span>
                          <ChevronDown
                            size={12}
                            className="shrink-0 transition-transform group-open:rotate-180"
                          />
                        </summary>
                        {liveTrace.promptContextPreview ? (
                          <pre className="mx-2.5 mb-2.5 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-2 text-[9px] leading-4 text-slate-600 ring-1 ring-slate-200/60">
                            {liveTrace.promptContextPreview}
                          </pre>
                        ) : (
                          <p className="px-2.5 pb-2.5 text-[10px] text-red-500">
                            本次已拒答拦截，未构建也未发送任何模型上下文
                          </p>
                        )}
                      </details>
                    </div>
                  )}
                </section>

                <p className="mt-4 text-center text-[10px] leading-4 text-slate-300">
                  以上全部由本机规则引擎与白名单检索实时计算，不经过任何大模型生成
                </p>
              </>
            ) : (
              <p className="mt-4 rounded-2xl bg-slate-50 p-4 text-center text-xs text-slate-400">
                正在读取本机档案…
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}