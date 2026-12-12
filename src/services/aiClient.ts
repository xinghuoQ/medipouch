import { db } from '../db/dexieDb';
import type { DeterministicSnapshot, MedicareImportedVisit } from '../types';

export type CaptureDocType = 'drug_box' | 'lab_report' | 'visit_note';

export interface VisionExtractResult {
  docType: CaptureDocType;
  confidence: number;
  lowConfidenceFields: string[];
  extracted: Record<string, unknown>;
}

export interface RagSnippet {
  id: string;
  title: string;
  sourceName: string;
  content: string;
  /** V5：结构化引用标签（[指南#id] / [说明书:药名]），供 LLM 原样附注。 */
  citationTag?: string;
}

export type AiErrorKind = 'network' | 'missing_key' | 'rate_limit' | 'server';

/** 真实调用失败时抛出的显式错误（绝不静默回退演示数据）。 */
export class AiError extends Error {
  kind: AiErrorKind;

  constructor(kind: AiErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

const DEVICE_ID_KEY = 'medipouch_device_id';

function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

async function buildHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Device-Id': getDeviceId(),
  };
  const rows = await db.appSettings.bulkGet(['byokApiKey', 'byokBaseUrl', 'byokModel']);
  const key = rows[0]?.value?.trim();
  if (key) {
    headers['X-BYOK-Key'] = key;
    const baseUrl = rows[1]?.value?.trim();
    const model = rows[2]?.value?.trim();
    if (baseUrl) headers['X-BYOK-BaseUrl'] = baseUrl;
    if (model) headers['X-BYOK-Model'] = model;
  }
  return headers;
}

async function toAiError(res: Response): Promise<AiError> {
  let message = '';
  try {
    const data = (await res.json()) as { message?: string };
    message = data.message ?? '';
  } catch {
    // 响应体非 JSON 时使用默认文案
  }
  if (res.status === 429) {
    return new AiError(
      'rate_limit',
      message || '今日公网体验额度已用完，可在设置中填入个人 API Key 继续使用',
    );
  }
  if (res.status === 503) {
    return new AiError(
      'missing_key',
      message || '服务端未配置 AI API Key，可在设置中填入个人 API Key，或转为手动录入',
    );
  }
  return new AiError('server', message || 'AI 服务暂时不可用，请稍后重试，或转为手动录入');
}

async function postProxy(payload: Record<string, unknown>): Promise<Response> {
  let res: Response;
  try {
    res = await fetch('/api/ai-proxy', {
      method: 'POST',
      headers: await buildHeaders(),
      body: JSON.stringify(payload),
    });
  } catch {
    throw new AiError('network', '网络连接失败，请检查网络后重试，或转为手动录入');
  }
  if (!res.ok) throw await toAiError(res);
  return res;
}

/** Action 1：VLM 结构化提取（发送已遮罩压缩图）。 */
export async function visionExtract(
  imageBase64: string,
  docType: 'auto' | CaptureDocType = 'auto',
): Promise<VisionExtractResult> {
  const res = await postProxy({ action: 'vision_extract', docType, imageBase64 });
  return (await res.json()) as VisionExtractResult;
}

export interface PdfLabExtractItem {
  rawName: string;
  value: number | null;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
}

export interface PdfLabExtractResult {
  hospital: string | null;
  testDate: string | null;
  title: string | null;
  items: PdfLabExtractItem[];
  lowConfidenceIndices: number[];
}

/** Action 3：体检 PDF 批量化验提取（仅发送已脱敏文本 / 渲染页图）。 */
export async function pdfLabExtract(payload: {
  redactedText?: string;
  pageImagesBase64?: string[];
}): Promise<PdfLabExtractResult> {
  const res = await postProxy({ action: 'pdf_lab_extract', ...payload });
  return (await res.json()) as PdfLabExtractResult;
}

export interface MedicareExtractResult {
  sourceLabel: string;
  year: string | null;
  visits: MedicareImportedVisit[];
  lowConfidenceFields: string[];
}

/** Action 4：国家医保局「连续用药管理」截图批量提取（发送已遮罩图）。 */
export async function medicareHistoryExtract(
  imageBase64: string,
): Promise<MedicareExtractResult> {
  const res = await postProxy({ action: 'medicare_history_extract', imageBase64 });
  return (await res.json()) as MedicareExtractResult;
}

export interface ChatStreamOptions {
  mode: 'snapshot_explain' | 'rag_qa';
  userQuery: string;
  snapshot: DeterministicSnapshot;
  ragSnippets: RagSnippet[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}

/** JSON 完整回答分块平滑渲染（与 SSE 增量视觉一致）。 */
async function emitSmooth(text: string, options: ChatStreamOptions): Promise<void> {
  for (let i = 0; i < text.length; i += 8) {
    if (options.signal?.aborted) return;
    options.onDelta(text.slice(i, i + 8));
    await new Promise((resolve) => setTimeout(resolve, 24));
  }
}

/** 空流兜底：以 stream:false 重试一次，代理返回快速 JSON。 */
async function chatJsonFallback(
  payload: Record<string, unknown>,
  options: ChatStreamOptions,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/ai-proxy', {
      method: 'POST',
      headers: await buildHeaders(),
      body: JSON.stringify({ ...payload, stream: false }),
      signal: options.signal,
    });
  } catch {
    if (options.signal?.aborted) return;
    throw new AiError('network', '网络连接失败，请检查网络后重试');
  }
  if (!res.ok) throw await toAiError(res);
  const data = (await res.json().catch(() => null)) as {
    answer?: string;
    message?: string;
  } | null;
  if (data?.answer) {
    await emitSmooth(data.answer, options);
    return;
  }
  throw new AiError('server', data?.message ?? 'AI 服务未返回内容，请重试');
}

/** Action 2：SSE 流式解读 / RAG 问答（data: {"delta"} 帧，[DONE] 结束）。 */
export async function chatStream(options: ChatStreamOptions): Promise<void> {
  const payload = {
    action: 'chat_stream',
    mode: options.mode,
    userQuery: options.userQuery,
    snapshot: options.snapshot,
    ragSnippets: options.ragSnippets,
  };
  let res: Response;
  try {
    res = await fetch('/api/ai-proxy', {
      method: 'POST',
      headers: await buildHeaders(),
      body: JSON.stringify(payload),
      signal: options.signal,
    });
  } catch (err) {
    if (options.signal?.aborted) return;
    throw new AiError('network', '网络连接失败，请检查网络后重试');
  }
  if (!res.ok) throw await toAiError(res);

  // 代理快速 JSON 返回（兼容路径）→ 分块平滑渲染
  if ((res.headers.get('Content-Type') ?? '').includes('application/json')) {
    const data = (await res.json()) as { answer?: string; message?: string };
    if (data.answer) {
      await emitSmooth(data.answer, options);
      return;
    }
    throw new AiError('server', data.message ?? 'AI 服务未返回内容，请重试');
  }
  if (!res.body) throw new AiError('server', 'AI 服务未返回流式内容，请重试');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let received = false;
  let streamDone = false;
  while (!streamDone) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex >= 0) {
      const frame = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');
      for (const line of frame.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const payloadLine = line.slice(5).trim();
        if (payloadLine === '[DONE]') {
          streamDone = true;
          break;
        }
        try {
          const parsed = JSON.parse(payloadLine) as { delta?: string; message?: string };
          if (parsed.delta) {
            received = true;
            options.onDelta(parsed.delta);
          } else if (parsed.message) throw new AiError('server', parsed.message);
        } catch (err) {
          if (err instanceof AiError) throw err;
        }
      }
      if (streamDone) break;
    }
  }
  // 空流（SSE 被缓冲/吞掉且无显式错误帧）→ 快速 JSON 重试一次
  if (!received && !options.signal?.aborted) {
    await chatJsonFallback(payload, options);
  }
}