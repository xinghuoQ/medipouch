import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  FileJson,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { AiError, chatStream } from '../services/aiClient';
import {
  buildSnapshotQuery,
  retrieveGuidelines,
  type ScoredSnippet,
} from '../engine/ragRetriever';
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
  snippets?: ScoredSnippet[];
  snapshot?: DeterministicSnapshot;
}

const QUICK_CHIPS: Record<'child' | 'other', string[]> = {
  child: [
    '宝宝发烧怎么选退烧药？',
    '儿童退热药间隔多久用一次？',
    '孩子发热能用抗生素吗？',
  ],
  other: [
    '在家怎么正确量血压？',
    '血脂偏高饮食要注意什么？',
    '老年人为什么要小心重复用药？',
  ],
};

export default function AiAssistantDrawer({
  snapshot,
  onClose,
  initialQuestion,
}: AiAssistantDrawerProps) {
  const [mode, setMode] = useState<DrawerMode>(
    initialQuestion ? 'qa' : 'explain',
  );
  const [messages, setMessages] = useState<DrawerMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const bufferRef = useRef('');
  const rafRef = useRef<number | null>(null);
  const idRef = useRef(0);
  const lastRequestRef = useRef<{ mode: DrawerMode; query: string } | null>(null);
  const autoStartedRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);

  const bodyText = 'text-sm leading-6';
  const chips =
    QUICK_CHIPS[snapshot.member.age < 14 ? 'child' : 'other'];

  const applyBuffer = (targetId: number) => {
    const text = bufferRef.current;
    setMessages((prev) =>
      prev.map((msg) => (msg.id === targetId ? { ...msg, text } : msg)),
    );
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
    setError('');
    lastRequestRef.current = { mode: nextMode, query };

    const snippets = retrieveGuidelines(
      nextMode === 'explain' ? buildSnapshotQuery(snapshot) : query,
      snapshot.member.age,
    );
    const userId = ++idRef.current;
    const assistantId = ++idRef.current;
    bufferRef.current = '';
    setMessages((prev) => [
      ...prev,
      {
        id: userId,
        role: 'user',
        text: nextMode === 'explain' ? '解读当前档案袋' : query,
      },
      {
        id: assistantId,
        role: 'assistant',
        text: '',
        streaming: true,
        snippets,
        snapshot,
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await chatStream({
        mode: nextMode === 'explain' ? 'snapshot_explain' : 'rag_qa',
        userQuery: query,
        snapshot,
        ragSnippets: snippets,
        signal: controller.signal,
        onDelta: (delta) => {
          bufferRef.current += delta;
          scheduleFlush(assistantId);
        },
      });
      flushNow(assistantId);
      setMessages((prev) =>
        prev
          .map((msg) =>
            msg.id === assistantId ? { ...msg, streaming: false } : msg,
          )
          .filter(
            (msg) =>
              !(
                msg.id === assistantId &&
                msg.text === '' &&
                controller.signal.aborted
              ),
          ),
      );
    } catch (err) {
      flushNow(assistantId);
      setMessages((prev) =>
        prev
          .map((msg) =>
            msg.id === assistantId ? { ...msg, streaming: false } : msg,
          )
          .filter((msg) => !(msg.id === assistantId && msg.text === '')),
      );
      if (!controller.signal.aborted) {
        setError(
          err instanceof AiError
            ? err.message
            : 'AI 服务暂时不可用，请稍后重试',
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      abortRef.current = null;
    }
  };

  // 打开抽屉即自动开始（仅一次）：有预填问题走问答模式，否则模式 A 解读
  useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    if (initialQuestion) {
      void startStream('qa', initialQuestion);
    } else {
      void startStream('explain', '请解读当前档案袋');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, error]);

  const switchMode = (next: DrawerMode) => {
    if (next === mode) return;
    abortRef.current?.abort();
    setMode(next);
    setMessages([]);
    setError('');
    setInput('');
  };

  const sendQuery = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || busyRef.current) return;
    setInput('');
    void startStream('qa', trimmed);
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
          {msg.snippets && msg.snippets.length > 0 ? (
            msg.snippets.map((snippet) => (
              <article key={snippet.id} className="rounded-lg bg-white p-2.5 ring-1 ring-slate-200/60">
                <p className="text-[10px] text-teal-700">{snippet.sourceName}</p>
                <p className="mt-0.5 text-xs font-semibold text-slate-800">
                  {snippet.title}
                  <span className="ml-1.5 rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-normal text-teal-600">
                    匹配分 {snippet.score.toFixed(4)}
                  </span>
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-600">{snippet.content}</p>
              </article>
            ))
          ) : (
            <p className="text-xs text-slate-400">本次未匹配到白名单指南片段</p>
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

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="AI 健康助手">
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
                <p className={`whitespace-pre-wrap text-slate-800 ${bodyText}`}>
                  {msg.text}
                  {msg.streaming && <span className="ml-0.5 animate-pulse text-teal-600">▍</span>}
                </p>
                {!msg.streaming && renderProvenance(msg)}
              </article>
            ),
          )}

          {error && (
            <div role="alert" className="rounded-2xl bg-red-50 p-3.5 ring-1 ring-red-200">
              <p className={`font-medium text-red-700 ${bodyText}`}>{error}</p>
              <button
                type="button"
                onClick={() => {
                  const last = lastRequestRef.current;
                  if (last) void startStream(last.mode, last.query);
                }}
                className="mt-2 flex h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-sm font-medium text-red-600 ring-1 ring-red-200 active:bg-red-100"
              >
                <RefreshCw size={15} />
                重试
              </button>
            </div>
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
                    className="h-11 shrink-0 rounded-full bg-teal-50 px-3 text-xs text-teal-700 ring-1 ring-teal-100 active:bg-teal-100 disabled:opacity-50"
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
          ) : (
            <button
              type="button"
              onClick={() => void startStream('explain', '请解读当前档案袋')}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 text-sm font-medium text-white active:bg-teal-700"
            >
              <RefreshCw size={15} />
              重新解读
            </button>
          )}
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
      </div>
    </div>
  );
}