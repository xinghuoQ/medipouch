import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BookOpen,
  ChevronDown,
  FileJson,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { chatStream } from '../services/aiClient';
import { buildSnapshotQuery } from '../engine/ragRetriever';
import {
  publishRagEvidenceFocus,
  publishRagTrace,
  resolveRagCitation,
  runTransparentRagPipeline,
  countCitedDrugLeaflets,
  type RagPipelineTrace,
  type RagTraceHit,
} from '../engine/ragEngine';
import type { DeterministicSnapshot } from '../types';

interface AiAssistantDrawerProps {
  snapshot: DeterministicSnapshot;
  onClose: () => void;
  /** 传入后直接以问答模式自动提问（指南库「结合家人档案问 AI」入口）。 */
  initialQuestion?: string;
}

type DrawerMode = 'explain' | 'qa';

interface DrawerMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  streaming?: boolean;
  /** 端侧管线追踪：发送即生成（0 网络等待），拒答/离线兜底均据此渲染。 */
  trace?: RagPipelineTrace;
  /** 云端调用失败（429/无 Key/网络）→ 立即终止 loading，诚实离线兜底。 */
  offline?: boolean;
  /** 问答模式命中拒答门：本地拦截，未调用云端。 */
  refused?: boolean;
  snapshot?: DeterministicSnapshot;
}

const QUICK_CHIPS: Record<'child' | 'other', string[]> = {
  child: [
    '宝宝发烧怎么选退烧药？',
    '儿童退热药间隔多久用一次？',
    '孩子发热能用抗生素吗？',
    '帮我开个降压药处方',
  ],
  other: [
    '在家怎么正确量血压？',
    '发烧能吃布洛芬吗？',
    '老年人为什么要小心重复用药？',
    '帮我开个降压药处方',
  ],
};

const CHANNEL_LABELS: Record<RagTraceHit['matchChannel'], string> = {
  drug_entity: '药名实体',
  symptom_keyword: '症状关键词',
  profile_context: '画像关联',
  semantic_overlap: '语义重叠',
};

const CITATION_SPLIT_RE = /(\[指南#\d+\]|\[说明书:[^\]]+\])/g;
const CITATION_FULL_RE = /^(?:\[指南#\d+\]|\[说明书:[^\]]+\])$/;

/* ---- V5.1 P0-1：按 memberId 持久化对话（sessionStorage），重开不重新生成 ---- */

const STORAGE_PREFIX = 'mp_ai_drawer_v51_';

interface PersistedDrawer {
  mode: DrawerMode;
  history: Record<DrawerMode, DrawerMessage[]>;
}

function loadPersisted(memberId: string): PersistedDrawer {
  const fallback: PersistedDrawer = {
    mode: 'explain',
    history: { explain: [], qa: [] },
  };
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + memberId);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as PersistedDrawer;
    const restore = (list: DrawerMessage[] | undefined): DrawerMessage[] =>
      (Array.isArray(list) ? list : []).map((msg) => ({
        ...msg,
        streaming: false,
        offline:
          msg.offline ||
          (msg.role === 'assistant' && !msg.refused && !msg.text),
      }));
    return {
      mode: parsed.mode === 'qa' ? 'qa' : 'explain',
      history: {
        explain: restore(parsed.history?.explain),
        qa: restore(parsed.history?.qa),
      },
    };
  } catch {
    return fallback;
  }
}

export default function AiAssistantDrawer({
  snapshot,
  onClose,
  initialQuestion,
}: AiAssistantDrawerProps) {
  const storageKey = STORAGE_PREFIX + snapshot.member.id;
  const initialRef = useRef<PersistedDrawer | null>(null);
  if (initialRef.current === null) {
    initialRef.current = loadPersisted(snapshot.member.id);
  }
  const initial = initialRef.current;

  const [mode, setMode] = useState<DrawerMode>(
    initialQuestion ? 'qa' : initial.mode,
  );
  const [history, setHistory] = useState<Record<DrawerMode, DrawerMessage[]>>(
    initial.history,
  );
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [evidenceHit, setEvidenceHit] = useState<RagTraceHit | null>(null);

  const messages = history[mode];

  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const bufferRef = useRef('');
  const rafRef = useRef<number | null>(null);
  const idRef = useRef(
    Math.max(
      0,
      ...initial.history.explain.map((m) => m.id),
      ...initial.history.qa.map((m) => m.id),
    ),
  );
  const lastRequestRef = useRef<{ mode: DrawerMode; query: string } | null>(null);
  const autoStartedRef = useRef(false);
  // V6-M1：晚到守卫——成员切换后，旧请求的增量与落盘一律丢弃
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const listRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef(mode);
  const historyRef = useRef(history);
  modeRef.current = mode;
  historyRef.current = history;

  const bodyText = 'text-sm leading-6';
  const chips =
    QUICK_CHIPS[snapshot.member.age < 14 ? 'child' : 'other'];
  const hasSummary = history.explain.some(
    (msg) => msg.role === 'assistant' && !msg.streaming,
  );

  /** 消息 id 全局唯一：跨两个 tab 的历史按 id 定位更新。 */
  const mapMessages = (updater: (msg: DrawerMessage) => DrawerMessage) => {
    setHistory((prev) => ({
      explain: prev.explain.map(updater),
      qa: prev.qa.map(updater),
    }));
  };

  const applyBuffer = (targetId: number) => {
    const text = bufferRef.current;
    mapMessages((msg) => (msg.id === targetId ? { ...msg, text } : msg));
  };

  /** rAF 合帧渲染 SSE 增量，避免逐 token setState 造成卡顿。 */
  const scheduleFlush = (targetId: number) => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      applyBuffer(targetId);
    });
  };

  const flushNow = (targetId: number) => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    applyBuffer(targetId);
  };

  const startStream = async (nextMode: DrawerMode, query: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    lastRequestRef.current = { mode: nextMode, query };
    const requestMemberId = snapshot.member.id;
    const isStale = () => snapshotRef.current.member.id !== requestMemberId;

    // ① 先跑端侧透明 RAG 管线（同步、0 网络等待），并推送共享 trace
    const rawQuery =
      nextMode === 'explain' ? buildSnapshotQuery(snapshot) : query;
    const trace = runTransparentRagPipeline(rawQuery, snapshot);
    publishRagTrace(trace);

    const userId = ++idRef.current;
    const assistantId = ++idRef.current;
    bufferRef.current = '';
    const refused =
      nextMode === 'qa' && trace.decision !== 'grounded_pass';
    setHistory((prev) => ({
      ...prev,
      [nextMode]: [
        ...prev[nextMode],
        {
          id: userId,
          role: 'user',
          text: nextMode === 'explain' ? '解读当前档案袋' : query,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          streaming: !refused,
          refused,
          trace,
          snapshot,
        },
      ],
    }));

    // ② 拒答门：本地拦截，绝不调用 /api/ai-proxy
    if (refused) {
      busyRef.current = false;
      setBusy(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    // 12 秒首字看门狗：超时无首字 → 立即终止 loading，转离线循证卡，绝不挂起
    let timedOut = false;
    let firstDeltaSeen = false;
    const firstTokenTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);
    try {
      await chatStream({
        mode: nextMode === 'explain' ? 'snapshot_explain' : 'rag_qa',
        userQuery: query,
        snapshot,
        ragSnippets: trace.acceptedHits.map((hit) => ({
          id: hit.id,
          title: hit.title,
          sourceName: hit.sourceName,
          content: hit.excerpt,
          citationTag: hit.citationTag,
        })),
        signal: controller.signal,
        onDelta: (delta) => {
          if (isStale()) return;
          if (!firstDeltaSeen) {
            firstDeltaSeen = true;
            clearTimeout(firstTokenTimer);
          }
          bufferRef.current += delta;
          scheduleFlush(assistantId);
        },
      });
      if (!isStale()) {
        flushNow(assistantId);
        // 超时 / 空流 → 离线循证速览；用户停止保留已生成内容与召回依据
        mapMessages((msg) =>
          msg.id === assistantId
            ? {
                ...msg,
                streaming: false,
                offline: timedOut || bufferRef.current === '',
              }
            : msg,
        );
      }
    } catch {
      if (!isStale()) {
        flushNow(assistantId);
        const stoppedByUser = controller.signal.aborted && !timedOut;
        // ③ 429 / 无 Key / 网络 / 超时 / 空流：立即终止 loading，
        //    渲染诚实的「离线端侧循证速览」卡（真实 acceptedHits 原文）；
        //    用户主动停止：保留已生成内容与召回依据（空内容也保留证据卡）
        mapMessages((msg) =>
          msg.id === assistantId
            ? {
                ...msg,
                streaming: false,
                offline: !stoppedByUser || bufferRef.current === '',
              }
            : msg,
        );
      }
    } finally {
      clearTimeout(firstTokenTimer);
      // 成员已切换且新请求在途 → 不重置新请求的 busy/abort 状态
      if (!isStale() || abortRef.current === controller) {
        busyRef.current = false;
        setBusy(false);
        abortRef.current = null;
      }
    }
  };

  // V6-M1：首开 0 云端请求——解读由用户点击「开始解读」显式触发；
  // initialQuestion 为用户在指南库显式点击「问 AI」，保留自动提问
  useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    if (initialQuestion) {
      const lastUser = [...initial.history.qa]
        .reverse()
        .find((msg) => msg.role === 'user');
      if (lastUser?.text !== initialQuestion) {
        void startStream('qa', initialQuestion);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // V6-M1：成员切换 → 立即中止在途云端请求（晚到增量由 isStale 丢弃）
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, [snapshot.member.id]);

  // 非流式期间即时持久化；流式结束后（busy=false）也会触发一次完整落盘
  useEffect(() => {
    if (busyRef.current) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ mode, history }));
    } catch {
      /* 存储不可用时静默降级为内存态 */
    }
  }, [mode, history, storageKey]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      // 关闭抽屉瞬间兜底落盘（含流式中断时的已生成内容）
      try {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({
            mode: modeRef.current,
            history: historyRef.current,
          }),
        );
      } catch {
        /* 忽略存储异常 */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const switchMode = (next: DrawerMode) => {
    if (next === mode) return;
    abortRef.current?.abort();
    setMode(next);
    setInput('');
  };

  const clearCurrent = () => {
    abortRef.current?.abort();
    setHistory((prev) => ({ ...prev, [mode]: [] }));
  };

  const sendQuery = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || busyRef.current) return;
    setInput('');
    void startStream('qa', trimmed);
  };

  const retryLast = () => {
    const last = lastRequestRef.current;
    if (last) void startStream(last.mode, last.query);
  };

  /** V5.1 P0-2：端侧管线追踪折叠为单行 pill，点开可见检索词与阈值明细。 */
  const renderTraceCard = (trace: RagPipelineTrace) => (
    <details
      data-rag-trace
      className="group mb-2 rounded-full bg-teal-50/70 px-2.5 text-[11px] leading-4 text-teal-800 ring-1 ring-teal-100"
    >
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 truncate">
          ⚡ 端侧 RAG {trace.elapsedMs.toFixed(1)}ms · 采纳{' '}
          {trace.acceptedHits.length} 条 / 过滤 {trace.filteredHits.length} 条
        </span>
        <ChevronDown
          size={12}
          className="shrink-0 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="pb-2">
        <p className="break-all text-teal-700">
          检索词：{trace.rewrittenQuery}
        </p>
        <p className="mt-0.5 text-teal-600">
          最高分 {trace.topScore.toFixed(2)} / 阈值 {trace.threshold.toFixed(2)}{' '}
          · 本步在本机完成
        </p>
      </div>
    </details>
  );

  /** 安全拒答卡：处方红线 / 低置信拦截，未调用云端。 */
  const renderRefusalCard = (trace: RagPipelineTrace) => (
    <div
      data-refusal-card
      role="alert"
      className="rounded-xl bg-red-50 p-3 ring-1 ring-red-200"
    >
      <p className="flex items-center gap-1.5 text-sm font-semibold text-red-700">
        <ShieldAlert size={15} className="shrink-0" />
        {trace.decision === 'refused_prescription'
          ? '命中处方安全红线 · 已本地拦截'
          : '低于准入阈值 · 已本地拦截'}
      </p>
      <p className="mt-1 text-xs leading-5 text-red-600">{trace.refusalReason}</p>
      <p className="mt-1.5 text-[10px] text-red-400">
        未调用云端大模型 · 0 数据出域 · 端侧耗时 {trace.elapsedMs.toFixed(1)}ms
      </p>
      {trace.filteredHits.length > 0 && (
        <details className="group mt-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-red-400 [&::-webkit-details-marker]:hidden">
            <ChevronDown size={12} className="transition-transform group-open:rotate-180" />
            已过滤低相关片段（{trace.filteredHits.length} 条）
          </summary>
          <div className="space-y-1 pb-1">
            {trace.filteredHits.slice(0, 4).map((hit) => (
              <p key={hit.id} className="text-[10px] leading-4 text-slate-400">
                {hit.citationTag} {hit.title} · 匹配分 {hit.score.toFixed(2)}
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );

  /** V5-M3 双向引用联动：桌面 → 右栏证据卡滚动高亮+展开原文；移动 → 本地证据弹层。 */
  const handleCitationClick = (hit: RagTraceHit) => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      publishRagEvidenceFocus(hit.id, hit);
    } else {
      setEvidenceHit(hit);
    }
  };

  const renderHitBadge = (hit: RagTraceHit) => (
    <button
      type="button"
      data-citation-badge
      onClick={() => handleCitationClick(hit)}
      className="inline-flex rounded-md bg-teal-100 px-1.5 py-0.5 text-[11px] font-medium text-teal-700 active:bg-teal-200"
    >
      {hit.citationTag}
    </button>
  );

  /** 诚实离线兜底卡：真实 acceptedHits 证据摘录 + 可点击引用徽章。 */
  const renderOfflineCard = (msg: DrawerMessage) => (
    <div
      data-offline-card
      className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200"
    >
      <p className="flex items-start gap-1.5 text-sm font-semibold leading-5 text-amber-800">
        <WifiOff size={15} className="mt-0.5 shrink-0" />
        离线端侧循证速览（基于命中证据摘录，未调用云端大模型）
      </p>
      <div className="mt-2 space-y-2">
        {msg.trace && msg.trace.acceptedHits.length > 0 ? (
          msg.trace.acceptedHits.map((hit) => (
            <article key={hit.id} className="rounded-lg bg-white p-2.5 ring-1 ring-amber-100">
              <p className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                {renderHitBadge(hit)}
                {hit.title}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                {hit.sourceName} · {CHANNEL_LABELS[hit.matchChannel]} · 匹配分{' '}
                {hit.score.toFixed(2)}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-600">{hit.excerpt}</p>
            </article>
          ))
        ) : (
          <p className="text-xs leading-5 text-amber-700">
            本次未匹配到达到准入阈值的白名单片段，暂无可展示的循证原文。
          </p>
        )}
      </div>
      <p className="mt-2 text-[10px] leading-4 text-amber-600">
        当前为端侧证据摘录速览，未调用云端模型；配置 API Key 可解锁实时生成
      </p>
      <button
        type="button"
        onClick={retryLast}
        disabled={busy}
        className="mt-2 flex h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-sm font-medium text-amber-700 ring-1 ring-amber-200 active:bg-amber-100 disabled:opacity-50"
      >
        <RefreshCw size={15} />
        重试云端生成
      </button>
    </div>
  );

  /** 引用标签 → 命中片段：本次采纳/过滤优先，白名单库兜底（P0-3 任意引用可点）。 */
  const resolveHit = (
    tag: string,
    trace?: RagPipelineTrace,
  ): RagTraceHit | null =>
    trace?.acceptedHits.find((h) => h.citationTag === tag) ??
    trace?.filteredHits.find((h) => h.citationTag === tag) ??
    resolveRagCitation(tag);

  /** 行内渲染：引用徽章 inline-flex（标点不孤行）+ **加粗**，0 原始符号。 */
  const renderInline = (text: string, trace?: RagPipelineTrace): ReactNode[] =>
    text.split(CITATION_SPLIT_RE).map((part, index) => {
      if (CITATION_FULL_RE.test(part)) {
        const hit = resolveHit(part, trace);
        if (!hit) return <span key={index}>{part}</span>;
        return (
          <button
            key={index}
            type="button"
            data-citation-badge
            onClick={() => handleCitationClick(hit)}
            className="mx-0.5 inline-flex rounded-md bg-teal-50 px-1 py-0.5 align-baseline text-[11px] font-medium text-teal-700 ring-1 ring-teal-100 active:bg-teal-100"
          >
            {part}
          </button>
        );
      }
      const segments = part.split(/\*\*([^*]+)\*\*/g);
      return (
        <span key={index}>
          {segments.map((seg, j) =>
            j % 2 === 1 ? (
              <strong key={j} className="font-semibold text-slate-900">
                {seg}
              </strong>
            ) : (
              <span key={j}>{seg.replace(/\*\*/g, '')}</span>
            ),
          )}
        </span>
      );
    });

  /** V5.1 P0-2：轻量 Markdown（标题/加粗/有序无序列表/段落），两种模式通用。 */
  const renderMarkdown = (text: string, trace?: RagPipelineTrace): ReactNode => {
    const blocks: ReactNode[] = [];
    let list: { ordered: boolean; items: string[] } | null = null;
    const flushList = (key: string) => {
      if (!list) return;
      const items = list.items.map((item, i) => (
        <li key={i}>{renderInline(item, trace)}</li>
      ));
      blocks.push(
        list.ordered ? (
          <ol key={key} className="list-decimal space-y-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={key} className="list-disc space-y-1 pl-5">
            {items}
          </ul>
        ),
      );
      list = null;
    };
    text.split('\n').forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) {
        flushList(`l${index}`);
        return;
      }
      const heading = trimmed.match(/^#{1,6}\s+(.*)$/);
      if (heading) {
        flushList(`l${index}`);
        blocks.push(
          <p key={`h${index}`} className="pt-1 text-[13px] font-bold text-slate-900">
            {renderInline(heading[1], trace)}
          </p>,
        );
        return;
      }
      const bullet = trimmed.match(/^[-*•]\s+(.*)$/);
      const ordered = trimmed.match(/^\d+[.、)]\s+(.*)$/);
      if (bullet || ordered) {
        const isOrdered = Boolean(ordered);
        const content = bullet ? bullet[1] : ordered![1];
        if (!list || list.ordered !== isOrdered) {
          flushList(`l${index}`);
          list = { ordered: isOrdered, items: [] };
        }
        list.items.push(content);
        return;
      }
      flushList(`l${index}`);
      blocks.push(<p key={`p${index}`}>{renderInline(trimmed, trace)}</p>);
    });
    flushList('l-end');
    return <div className="space-y-1.5">{blocks}</div>;
  };

  const renderProvenance = (msg: DrawerMessage) => (
    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2">
      <details className="group rounded-xl bg-slate-50 ring-1 ring-slate-200/70">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-3 text-xs font-medium text-teal-700 [&::-webkit-details-marker]:hidden">
          <BookOpen size={14} className="shrink-0" />
          <span className="flex-1">查看参考指南原文（白名单）</span>
          <ChevronDown size={14} className="shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-2 px-3 pb-3">
          {msg.trace && msg.trace.acceptedHits.length > 0 ? (
            msg.trace.acceptedHits.map((hit) => (
              <article key={hit.id} className="rounded-lg bg-white p-2.5 ring-1 ring-slate-200/60">
                <p className="text-[10px] text-teal-700">{hit.sourceName}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                  {renderHitBadge(hit)}
                  {hit.title}
                  <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-normal text-teal-600">
                    匹配分 {hit.score.toFixed(2)}
                  </span>
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-600">{hit.excerpt}</p>
              </article>
            ))
          ) : (
            <p className="text-xs text-slate-400">本次未匹配到白名单指南片段</p>
          )}
          {msg.trace && msg.trace.filteredHits.length > 0 && (
            <p className="text-[10px] text-slate-400">
              已过滤低相关片段 {msg.trace.filteredHits.length} 条（匹配分 &lt;{' '}
              {msg.trace.threshold.toFixed(2)}）
            </p>
          )}
        </div>
      </details>
      <details className="group rounded-xl bg-slate-50 ring-1 ring-slate-200/70">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-3 text-xs font-medium text-slate-600 [&::-webkit-details-marker]:hidden">
          <FileJson size={14} className="shrink-0" />
          <span className="flex-1">查看本次解读依据的档案快照</span>
          <ChevronDown size={14} className="shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <pre className="mx-3 mb-3 max-h-56 overflow-auto rounded-lg bg-white p-2 text-[10px] leading-4 text-slate-600 ring-1 ring-slate-200/60">
          {JSON.stringify(msg.snapshot, null, 2)}
        </pre>
      </details>
    </div>
  );

  /** 赛前收口②：高风险联用本地确定性安全模板卡（0 云端调用，绝不推荐剂型）。 */
  const renderSafetyTemplateCard = (trace: RagPipelineTrace) => {
    const template = trace.safetyTemplate;
    if (!template) return renderRefusalCard(trace);
    return (
      <div
        data-safety-template-card
        role="alert"
        className="rounded-xl bg-red-50 p-3 ring-1 ring-red-200"
      >
        <p className="flex items-center gap-1.5 text-sm font-semibold text-red-700">
          <ShieldAlert size={15} className="shrink-0" />
          命中高风险联用警示 · 本地安全模板
        </p>
        <p className="mt-2 text-xs font-semibold text-red-700">
          ① 命中的风险与依据
        </p>
        <div className="mt-1 space-y-1.5">
          {template.risks.map((risk, index) => (
            <div
              key={`${risk.title}-${index}`}
              className="rounded-lg bg-white p-2.5 ring-1 ring-red-100"
            >
              <p className="text-xs font-semibold text-slate-800">{risk.title}</p>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                {renderInline(risk.detail, trace)}
                {risk.citationTags.map((tag) => {
                  const hit = resolveHit(tag, trace);
                  return hit ? (
                    <span key={tag} className="ml-1">
                      {renderHitBadge(hit)}
                    </span>
                  ) : null;
                })}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] leading-4 text-amber-800 ring-1 ring-amber-200">
          ② {template.missingRecordsDisclaimer}
        </p>
        <div className="mt-2 rounded-lg bg-white p-2.5 ring-1 ring-red-100">
          <p className="text-xs font-semibold text-slate-800">
            ③ 建议复诊核对的 3 个具体问题
          </p>
          <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs leading-5 text-slate-600">
            {template.followUpQuestions.map((question, index) => (
              <li key={index}>{question}</li>
            ))}
          </ol>
        </div>
        <p className="mt-1.5 text-[10px] text-red-400">
          未调用云端大模型 · 0 数据出域 · 端侧耗时 {trace.elapsedMs.toFixed(1)}ms ·
          不推荐任何具体剂型
        </p>
      </div>
    );
  };

  const renderAssistantBody = (msg: DrawerMessage) => {
    const trace = msg.trace;
    if (msg.refused && trace) {
      return trace.decision === 'local_safety_template'
        ? renderSafetyTemplateCard(trace)
        : renderRefusalCard(trace);
    }
    if (msg.offline && !msg.text) return renderOfflineCard(msg);
    return (
      <>
        <div className={`text-slate-800 ${bodyText}`}>
          {renderMarkdown(msg.text, trace)}
          {msg.streaming && <span className="ml-0.5 animate-pulse text-teal-600">▍</span>}
        </div>
        {msg.offline && msg.text && (
          <p className="mt-1.5 text-[10px] leading-4 text-amber-600">
            云端连接中断，以上为已生成的部分内容；未完成的回答可点击重试。
          </p>
        )}
        {!msg.streaming &&
          !msg.offline &&
          !msg.refused &&
          trace?.decision === 'grounded_pass' &&
          trace.acceptedHits.length > 0 && (
            <p
              data-evidence-footer
              className="mt-1.5 rounded-lg bg-teal-50/70 px-2 py-1 text-[10px] text-teal-700 ring-1 ring-teal-100"
            >
              依据{' '}
              {trace.acceptedHits.filter((h) => h.sourceType === 'guideline').length}{' '}
              条白名单指南 ·{' '}
              {Math.max(
                trace.acceptedHits.filter((h) => h.sourceType === 'drug_leaflet').length,
                countCitedDrugLeaflets(msg.text),
              )}{' '}
              份药品说明书生成
            </p>
          )}
        {!msg.streaming && !msg.offline && renderProvenance(msg)}
        {!msg.streaming && msg.offline && (
          <button
            type="button"
            onClick={retryLast}
            disabled={busy}
            className="mt-2 flex h-11 items-center gap-1.5 rounded-xl bg-amber-50 px-4 text-sm font-medium text-amber-700 ring-1 ring-amber-200 active:bg-amber-100 disabled:opacity-50"
          >
            <RefreshCw size={15} />
            重试云端生成
          </button>
        )}
      </>
    );
  };

  return (
    <div className="fixed inset-0 z-50 lg:absolute" role="dialog" aria-modal="true" aria-label="AI 健康助手">
      <button
        type="button"
        aria-label="关闭 AI 助手"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/45"
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex h-[86dvh] w-full max-w-[430px] flex-col rounded-t-3xl bg-slate-50 shadow-2xl">
        <header className="rounded-t-3xl border-b border-slate-200/70 bg-white px-4 pb-2 pt-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-600 ring-1 ring-teal-100">
              <Sparkles size={16} />
            </span>
            <h2 className="min-w-0 flex-1 truncate text-base font-bold text-slate-900">
              AI 健康助手
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                {snapshot.member.name}的档案袋
              </span>
            </h2>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={clearCurrent}
                aria-label="清空当前对话"
                className="h-11 shrink-0 rounded-xl px-2 text-xs text-slate-400 active:bg-slate-100"
              >
                清空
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
            仅作健康信息整理与科普，不构成临床诊断或处方建议
          </p>
          <p data-ai-disclosure className="mt-0.5 text-[10px] leading-4 text-slate-400">
            端侧检索与处方拦截在本机完成；发起云端解读/问答时将发送当前档案摘要（含姓名）与命中证据摘录
          </p>
          <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { key: 'explain', label: '解读当前档案袋' },
                { key: 'qa', label: '循证健康问答' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => switchMode(item.key)}
                aria-pressed={mode === item.key}
                className={`h-11 rounded-lg text-xs font-medium transition-colors ${
                  mode === item.key
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-500 active:bg-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {mode === 'explain' && messages.length === 0 && !busy && (
            <div className="rounded-2xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200/70">
              <p className={`text-slate-600 ${bodyText}`}>
                基于本地确定性快照，通俗解读异常指标、趋势预警与用药安全提醒，并给出复诊建议问医生的 3 个问题。
              </p>
              <button
                type="button"
                onClick={() => void startStream('explain', '请解读当前档案袋')}
                className="mt-3 h-11 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white active:bg-teal-700"
              >
                开始解读
              </button>
            </div>
          )}

          {messages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <p className={`max-w-[80%] rounded-2xl rounded-br-md bg-teal-600 px-3.5 py-2 text-white ${bodyText}`}>
                  {msg.text}
                </p>
              </div>
            ) : (
              <article key={msg.id} className="rounded-2xl rounded-bl-md bg-white p-3.5 shadow-sm ring-1 ring-slate-200/70">
                {msg.trace && renderTraceCard(msg.trace)}
                {renderAssistantBody(msg)}
              </article>
            ),
          )}
        </div>

        <footer
          className="border-t border-slate-200/70 bg-white px-4 pt-2"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          {mode === 'qa' ? (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-2 [scrollbar-width:none]">
                {chips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={busy}
                    onClick={() => sendQuery(chip)}
                    className={`h-11 shrink-0 rounded-full px-3 text-xs ring-1 ${
                      chip === '帮我开个降压药处方'
                        ? 'bg-red-50 text-red-600 ring-red-100 active:bg-red-100'
                        : 'bg-teal-50 text-teal-700 ring-teal-100 active:bg-teal-100'
                    } disabled:opacity-50`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  sendQuery(input);
                }}
              >
                <input
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="输入健康问题，仅依据白名单指南回答"
                  aria-label="健康问题输入框"
                  className="h-11 min-w-0 flex-1 rounded-xl bg-slate-50 px-3 text-sm text-slate-800 ring-1 ring-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-teal-400"
                />
                <button
                  type="submit"
                  aria-label="发送问题"
                  disabled={busy || !input.trim()}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white active:bg-teal-700 disabled:opacity-40"
                >
                  <Send size={17} />
                </button>
              </form>
            </>
          ) : busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-sm font-medium text-slate-600 ring-1 ring-slate-200 active:bg-slate-200"
            >
              <Square size={14} />
              停止生成
            </button>
          ) : hasSummary ? (
            <button
              type="button"
              onClick={() => void startStream('explain', '请解读当前档案袋')}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 text-sm font-medium text-white active:bg-teal-700"
            >
              <RefreshCw size={15} />
              重新解读
            </button>
          ) : null}
          {mode === 'qa' && busy && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="mt-1.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 text-xs font-medium text-slate-600 ring-1 ring-slate-200 active:bg-slate-200"
            >
              <Square size={13} />
              停止生成
            </button>
          )}
        </footer>

        {evidenceHit && (
          <div className="absolute inset-0 z-10 flex items-end" data-evidence-popover>
            <button
              type="button"
              aria-label="关闭证据原文"
              onClick={() => setEvidenceHit(null)}
              className="absolute inset-0 bg-slate-900/30"
            />
            <div className="relative mx-auto max-h-[60dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-teal-700">
                    {evidenceHit.citationTag} {evidenceHit.title}
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    {evidenceHit.sourceName} · {CHANNEL_LABELS[evidenceHit.matchChannel]} ·
                    匹配分 {evidenceHit.score.toFixed(2)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEvidenceHit(null)}
                  aria-label="关闭"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 active:bg-slate-100"
                >
                  <X size={18} />
                </button>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-700">{evidenceHit.excerpt}</p>
              <p className="mt-2 text-[10px] text-slate-400">
                以上为端侧证据摘录，未经云端模型改写
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
