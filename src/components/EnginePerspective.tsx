import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  Cpu,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  buildDeterministicSnapshot,
  computeMedStats,
} from '../engine/snapshotBuilder';
import {
  GUIDELINE_POOL_SIZE,
  buildSnapshotQuery,
  retrieveGuidelines,
} from '../engine/ragRetriever';
import { db } from '../db/dexieDb';
import type { LabRecord, MedicationRecord, MemberPouch } from '../types';

interface EnginePerspectiveProps {
  member: MemberPouch | null;
  locked: boolean;
}

const TREND_LABEL: Record<string, string> = {
  rising_toward_limit: '连续上行 · 逼近上限',
  falling_toward_limit: '连续下行 · 逼近下限',
  stable: '平稳',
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
  locked,
}: EnginePerspectiveProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [labs, setLabs] = useState<LabRecord[]>([]);
  const [meds, setMeds] = useState<MedicationRecord[]>([]);

  useEffect(() => {
    if (!member || locked) {
      setLabs([]);
      setMeds([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const [labList, medList] = await Promise.all([
        db.labRecords.where('memberId').equals(member.id).toArray(),
        db.medications.where('memberId').equals(member.id).toArray(),
      ]);
      if (cancelled) return;
      setLabs(labList);
      setMeds(medList);
    })();
    return () => {
      cancelled = true;
    };
  }, [member, locked]);

  const snapshot = useMemo(
    () =>
      member && !locked ? buildDeterministicSnapshot(member, labs, meds) : null,
    [member, locked, labs, meds],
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

  return (
    <aside
      data-engine-panel
      className="hidden w-[380px] shrink-0 lg:block"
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
              <p className="text-[10px] font-medium text-teal-700">
                本地确定性计算 · 0 大模型幻觉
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
            ) : locked ? (
              <div className="mt-4 rounded-2xl bg-slate-50 p-4 text-center ring-1 ring-slate-200/70">
                <LockKeyhole size={20} className="mx-auto text-slate-400" />
                <p className="mt-2 text-xs font-medium text-slate-600">
                  「{member.name}」档案已锁定
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  隐私保护：解锁前引擎数据不透视
                </p>
              </div>
            ) : snapshot ? (
              <>
                <section className="mt-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Activity size={14} className="text-teal-600" />
                    DeterministicSnapshot 关键指标
                  </h3>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/60">
                      <p className="text-[10px] text-slate-400">
                        近 7 天服药依从性
                      </p>
                      <p className="mt-0.5 text-lg font-bold text-slate-900">
                        {snapshot.adherence7dPercent != null
                          ? `${snapshot.adherence7dPercent}%`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 ring-1 ring-slate-200/60">
                      <p className="text-[10px] text-slate-400">今日待服</p>
                      <p className="mt-0.5 text-lg font-bold text-slate-900">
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
                        近期检验未见超出参考范围的指标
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
                  <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <ShieldAlert size={14} className="text-teal-600" />
                    CDSS 用药安全规则
                  </h3>
                  <div className="mt-2 space-y-1.5">
                    {CDSS_RULES.map((rule) => {
                      const hits = snapshot.medicationSafetyAlerts.filter(
                        (alert) => alert.type === rule.type,
                      );
                      const ok = hits.length === 0;
                      return (
                        <div
                          key={rule.type}
                          data-cdss-rule={rule.type}
                          data-cdss-status={ok ? 'pass' : 'hit'}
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
                              className={`text-[10px] font-bold ${
                                ok ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {ok ? '通过' : `命中 ${hits.length} 条`}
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

                <section className="mt-4">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <BookOpenCheck size={14} className="text-teal-600" />
                    端侧 RAG 指南库
                  </h3>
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
                        {ragHits.length} 条
                      </span>
                    </p>
                    {ragHits.length > 0 && (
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