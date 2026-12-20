/**
 * M5 · 无状态 AI 代理（Vercel Edge / Cloudflare Workers 兼容，仅用 Web 标准 API）。
 * - action=vision_extract：VLM 严格 JSON 结构化提取
 * - action=chat_stream：LLM SSE 流式解读 / RAG 问答
 * - 限流：每设备 30 次/分钟（滑动窗口）+ 全局 600 次/日（BYOK 头直通免限流）
 * - 零 PHI 落盘：请求体仅在内存中转发，不写任何存储。
 */

type ProxyEnv = Record<string, string | undefined>;

interface UpstreamConfig {
  apiKey: string;
  baseUrl: string;
  vlmModel: string;
  chatModel: string;
}

interface ByokConfig {
  key: string;
  baseUrl?: string;
  model?: string;
}

const DEVICE_RATE_PER_MIN = 30;
const GLOBAL_DAILY_CAP = 600;
const RATE_LIMIT_MESSAGE =
  '请求过于频繁（每分钟最多 30 次）或今日公网体验额度已用完，请稍后再试，或在设置中填入个人 API Key 继续使用';

/** 内存级限流计数（单 isolate 内有效；无状态、不落盘）。 */
const deviceWindows = new Map<string, number[]>();
let globalCounter = { day: '', count: 0 };

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function checkRateLimit(deviceId: string): boolean {
  const day = today();
  if (globalCounter.day !== day) globalCounter = { day, count: 0 };
  if (globalCounter.count >= GLOBAL_DAILY_CAP) return false;
  const now = Date.now();
  const stamps = (deviceWindows.get(deviceId) ?? []).filter(
    (t) => now - t < 60_000,
  );
  if (stamps.length >= DEVICE_RATE_PER_MIN) {
    deviceWindows.set(deviceId, stamps);
    return false;
  }
  stamps.push(now);
  deviceWindows.set(deviceId, stamps);
  globalCounter.count += 1;
  return true;
}

function resolveEnv(env?: ProxyEnv): ProxyEnv {
  if (env && Object.keys(env).length > 0) return env;
  const proc = (globalThis as { process?: { env?: ProxyEnv } }).process;
  return proc?.env ?? {};
}

function resolveUpstream(env: ProxyEnv, byok: ByokConfig | null): UpstreamConfig | null {
  if (byok?.key) {
    const baseUrl = (byok.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = byok.model || 'gpt-4o-mini';
    return { apiKey: byok.key, baseUrl, vlmModel: model, chatModel: model };
  }
  if (env.DOUBAO_API_KEY) {
    const baseUrl = (env.DOUBAO_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '');
    const model = env.DOUBAO_MODEL || 'doubao-1-5-vision-pro-32k-250115';
    return {
      apiKey: env.DOUBAO_API_KEY,
      baseUrl,
      vlmModel: env.DOUBAO_VLM_MODEL || model,
      chatModel: env.DOUBAO_CHAT_MODEL || model,
    };
  }
  if (env.OPENAI_API_KEY) {
    const baseUrl = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = env.OPENAI_MODEL || 'gpt-4o-mini';
    return { apiKey: env.OPENAI_API_KEY, baseUrl, vlmModel: model, chatModel: model };
  }
  return null;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

const VISION_SYSTEM_PROMPT = `你是医疗单据结构化提取引擎。识别图片类型并只输出严格 JSON（不要 markdown、不要解释文字）。
输出格式：
{"docType":"drug_box"|"lab_report"|"visit_note","confidence":0到1的小数,"lowConfidenceFields":["字段路径"],"extracted":{...}}

extracted 按 docType 使用以下字段：
- drug_box（药盒/药品包装）: {"brandName":"商品名","genericName":"通用名","activeIngredients":["活性成分"],"dosage":"如 5mg 每次1片","frequency":"如 每日1次 早餐后","allergyClass":"过敏类别（如 青霉素类），无法确定则 null"}
- lab_report（化验/体检报告）: {"testDate":"YYYY-MM-DD","hospital":"医院名","title":"报告标题","items":[{"rawName":"项目原始名称","value":数值,"unit":"单位","refLow":参考下限数值,"refHigh":参考上限数值}]}
- visit_note（门诊病历/处方）: {"visitDate":"YYYY-MM-DD","hospital":"医院名","department":"科室","chiefComplaint":"主诉","presentIllness":"现病史","diagnosis":"诊断","doctorAdvice":"医嘱"}

硬性规则：
1. 读不清、被遮挡或不存在的字段一律置 null（数值字段也置 null），并把字段路径加入 lowConfidenceFields（数组元素用 items[0].value 形式）。
2. 严禁编造数值、日期、药名；只提取图片上真实可见的内容。
3. 姓名、证件号、就诊号等隐私字段不要提取。
4. confidence 表示整体识别置信度；任何字段模糊都会降低置信度。`;

interface VisionResult {
  docType: 'drug_box' | 'lab_report' | 'visit_note';
  confidence: number;
  lowConfidenceFields: string[];
  extracted: Record<string, unknown>;
}

function parseVisionJson(raw: string, requestedDocType: string): VisionResult | null {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0) return null;
  // 上游被 max_tokens 截断时末尾可能缺右括号：取到最后一个 }，不足则补齐闭合。
  let body = end > start ? text.slice(start, end + 1) : text.slice(start);
  body = body.replace(/,\s*([}\]])/g, '$1');
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    const openBraces = (body.match(/\{/g) ?? []).length;
    const closeBraces = (body.match(/\}/g) ?? []).length;
    const openBrackets = (body.match(/\[/g) ?? []).length;
    const closeBrackets = (body.match(/\]/g) ?? []).length;
    const repaired =
      body.replace(/,\s*$/, '') +
      ']'.repeat(Math.max(0, openBrackets - closeBrackets)) +
      '}'.repeat(Math.max(0, openBraces - closeBraces));
    try {
      parsed = JSON.parse(repaired);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const validTypes = ['drug_box', 'lab_report', 'visit_note'];
  const docType = validTypes.includes(String(obj.docType))
    ? (obj.docType as VisionResult['docType'])
    : requestedDocType !== 'auto' && validTypes.includes(requestedDocType)
      ? (requestedDocType as VisionResult['docType'])
      : null;
  if (!docType) return null;
  const extracted =
    typeof obj.extracted === 'object' && obj.extracted !== null
      ? (obj.extracted as Record<string, unknown>)
      : {};
  return {
    docType,
    confidence: typeof obj.confidence === 'number' ? obj.confidence : 0,
    lowConfidenceFields: Array.isArray(obj.lowConfidenceFields)
      ? obj.lowConfidenceFields.filter((k): k is string => typeof k === 'string')
      : [],
    extracted,
  };
}

async function handleVisionExtract(
  body: Record<string, unknown>,
  config: UpstreamConfig,
): Promise<Response> {
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  if (!imageBase64) {
    return jsonResponse(400, { error: 'BAD_REQUEST', message: '缺少图片数据' });
  }
  const docType = ['auto', 'drug_box', 'lab_report', 'visit_note'].includes(String(body.docType))
    ? String(body.docType)
    : 'auto';
  const imageUrl = imageBase64.startsWith('data:')
    ? imageBase64
    : `data:image/jpeg;base64,${imageBase64}`;

  let upstream: Response;
  const visionController = new AbortController();
  const visionTimer = setTimeout(
    () => visionController.abort(),
    UPSTREAM_VISION_TIMEOUT_MS,
  );
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.vlmModel,
        temperature: 0,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: VISION_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `请识别这张单据（docType 提示：${docType}），按系统要求输出严格 JSON。`,
              },
              { type: 'image_url', image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
      signal: visionController.signal,
    });
  } catch {
    clearTimeout(visionTimer);
    if (visionController.signal.aborted) {
      return jsonResponse(504, {
        error: 'UPSTREAM_TIMEOUT',
        message: `AI 识别 ${UPSTREAM_VISION_TIMEOUT_MS / 1000} 秒未响应，已终止连接，请重试或转为手动录入`,
      });
    }
    return jsonResponse(502, {
      error: 'UPSTREAM_NETWORK',
      message: '无法连接 AI 服务，请检查网络后重试，或转为手动录入',
    });
  }
  clearTimeout(visionTimer);

  if (!upstream.ok) {
    return jsonResponse(502, {
      error: 'UPSTREAM_ERROR',
      message: `AI 服务返回错误（${upstream.status}），请稍后重试或转为手动录入`,
    });
  }

  const data = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
  };
  const content = data.choices?.[0]?.message?.content ?? '';
  const finishReason = data.choices?.[0]?.finish_reason ?? '';
  const result = parseVisionJson(content, docType);
  if (!result) {
    console.warn(
      `[ai-proxy][vision_extract] BAD_MODEL_OUTPUT docType=${docType} finish_reason=${finishReason || 'unknown'} bytes=${content.length}`,
    );
    return jsonResponse(502, {
      error: 'BAD_MODEL_OUTPUT',
      message:
        finishReason === 'length'
          ? '识别结果过长被截断，请重拍更清晰的照片或转为手动录入'
          : '识别结果格式异常，请重试或转为手动录入',
    });
  }
  return jsonResponse(200, result as unknown as Record<string, unknown>);
}

const PDF_LAB_SYSTEM_PROMPT = `你是体检/化验报告批量结构化提取引擎。只输出严格 JSON（不要 markdown、不要解释文字）。
输出格式：
{"hospital":"医院名或null","testDate":"YYYY-MM-DD或null","title":"报告标题或null","items":[{"rawName":"项目原始名称","value":数值或null,"unit":"单位","refLow":参考下限数值或null,"refHigh":参考上限数值或null}],"lowConfidenceIndices":[低置信度行的下标数字]}

硬性规则：
1. 提取提供的文本/图片中所有化验项目行，一行一项，保持原文顺序，不要遗漏。
2. 读不清、被脱敏或不存在的字段一律置 null（数值字段也置 null）；严禁编造数值、日期、名称。
3. value/refLow/refHigh 必须是数值或 null；参考区间如 3.9-6.1 拆为 refLow=3.9、refHigh=6.1；只有上限（如 <5.2）则 refLow=null、refHigh=5.2。
4. 任何数值模糊或缺失的行，把其下标加入 lowConfidenceIndices。
5. 姓名、证件号、就诊号等隐私字段不要提取。`;

interface PdfLabResult {
  hospital: string | null;
  testDate: string | null;
  title: string | null;
  items: Array<{
    rawName: string;
    value: number | null;
    unit: string;
    refLow: number | null;
    refHigh: number | null;
  }>;
  lowConfidenceIndices: number[];
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parsePdfLabJson(raw: string): PdfLabResult | null {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const lowIndices = new Set<number>(
    Array.isArray(obj.lowConfidenceIndices)
      ? obj.lowConfidenceIndices.filter(
          (i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0,
        )
      : [],
  );
  const items = rawItems.map((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const value = asNullableNumber(item.value);
    if (value == null) lowIndices.add(index);
    return {
      rawName: asNullableString(item.rawName) ?? '',
      value,
      unit: asNullableString(item.unit) ?? '',
      refLow: asNullableNumber(item.refLow),
      refHigh: asNullableNumber(item.refHigh),
    };
  });
  return {
    hospital: asNullableString(obj.hospital),
    testDate: asNullableString(obj.testDate),
    title: asNullableString(obj.title),
    items,
    lowConfidenceIndices: [...lowIndices].filter((i) => i < items.length).sort((a, b) => a - b),
  };
}

async function handlePdfLabExtract(
  body: Record<string, unknown>,
  config: UpstreamConfig,
): Promise<Response> {
  const redactedText =
    typeof body.redactedText === 'string' ? body.redactedText.trim() : '';
  const pageImages = Array.isArray(body.pageImagesBase64)
    ? body.pageImagesBase64
        .filter((img): img is string => typeof img === 'string' && img.length > 0)
        .slice(0, 4)
    : [];
  if (!redactedText && pageImages.length === 0) {
    return jsonResponse(400, {
      error: 'BAD_REQUEST',
      message: '缺少已脱敏 PDF 文本或页面图片',
    });
  }

  const userContent: Array<Record<string, unknown>> =
    pageImages.length > 0
      ? [
          {
            type: 'text',
            text: '以下是体检/化验 PDF 渲染页图片，请提取全部化验项目行，按系统要求输出严格 JSON。',
          },
          ...pageImages.map((img) => ({
            type: 'image_url',
            image_url: {
              url: img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}`,
            },
          })),
        ]
      : [
          {
            type: 'text',
            text: `以下是已脱敏的体检/化验 PDF 文本，请提取全部化验项目行，按系统要求输出严格 JSON。\n\n${redactedText.slice(0, 24000)}`,
          },
        ];

  let upstream: Response;
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: pageImages.length > 0 ? config.vlmModel : config.chatModel,
        temperature: 0,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: PDF_LAB_SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
      }),
    });
  } catch {
    return jsonResponse(502, {
      error: 'UPSTREAM_NETWORK',
      message: '无法连接 AI 服务，请检查网络后重试，或转为手动录入',
    });
  }

  if (!upstream.ok) {
    return jsonResponse(502, {
      error: 'UPSTREAM_ERROR',
      message: `AI 服务返回错误（${upstream.status}），请稍后重试或转为手动录入`,
    });
  }

  const data = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content ?? '';
  const result = parsePdfLabJson(content);
  if (!result) {
    return jsonResponse(502, {
      error: 'BAD_MODEL_OUTPUT',
      message: '批量提取结果格式异常，请重试或转为手动录入',
    });
  }
  return jsonResponse(200, result as unknown as Record<string, unknown>);
}

const MEDICARE_SYSTEM_PROMPT = `你是国家医保局「连续用药管理」页面截图的结构化提取引擎。只输出严格 JSON（不要 markdown、不要解释文字）。
输出格式：
{"sourceLabel":"国家医保局·连续用药管理","year":"页面所属年份如 2025，无法确定则 null","visits":[{"date":"YYYY-MM-DD","hospital":"医疗/药店机构名","department":"科室","visitType":"如 普通门诊/门诊慢特病/定点药店","drugs":[{"name":"药品名","spec":"规格如 5mg*7片","quantity":"数量如 2盒","insuranceClass":"甲类/乙类/自费，无法确定则 null","unitPrice":单价数值或null}]}],"lowConfidenceFields":["字段路径"]}

硬性规则：
1. 按截图从上到下提取每一次就诊/购药记录，一次一条 visits 元素，保持原文顺序，不要遗漏、不要合并。
2. 读不清、被遮挡或不存在的字段一律置 null 或 ""（数值字段置 null），并把字段路径加入 lowConfidenceFields（数组元素用 visits[0].drugs[1].unitPrice 形式）。
3. 严禁编造药名、日期、价格、数量；只提取截图上真实可见的内容。date 无法确定完整年月日时置 ""，不要猜测。
4. 姓名、身份证号、社保卡号、就诊卡号等隐私字段不要提取。`;

interface MedicareResult {
  sourceLabel: string;
  year: string | null;
  visits: Array<{
    date: string;
    hospital: string;
    department: string;
    visitType: string;
    drugs: Array<{
      name: string;
      spec: string;
      quantity: string;
      insuranceClass?: string;
      unitPrice: number | null;
    }>;
  }>;
  lowConfidenceFields: string[];
}

function parseMedicareJson(raw: string): MedicareResult | null {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.visits)) return null;
  const low = new Set<string>(
    Array.isArray(obj.lowConfidenceFields)
      ? obj.lowConfidenceFields.filter((k): k is string => typeof k === 'string')
      : [],
  );
  const visits = obj.visits.map((rawVisit, vi) => {
    const visit = (rawVisit ?? {}) as Record<string, unknown>;
    const date = asNullableString(visit.date) ?? '';
    const hospital = asNullableString(visit.hospital) ?? '';
    if (!date) low.add(`visits[${vi}].date`);
    if (!hospital) low.add(`visits[${vi}].hospital`);
    const rawDrugs = Array.isArray(visit.drugs) ? visit.drugs : [];
    if (rawDrugs.length === 0) low.add(`visits[${vi}].drugs`);
    const drugs = rawDrugs.map((rawDrug, di) => {
      const drug = (rawDrug ?? {}) as Record<string, unknown>;
      const name = asNullableString(drug.name) ?? '';
      if (!name) low.add(`visits[${vi}].drugs[${di}].name`);
      const insuranceClass = asNullableString(drug.insuranceClass);
      return {
        name,
        spec: asNullableString(drug.spec) ?? '',
        quantity: asNullableString(drug.quantity) ?? '',
        insuranceClass: insuranceClass ?? undefined,
        unitPrice: asNullableNumber(drug.unitPrice),
      };
    });
    return {
      date,
      hospital,
      department: asNullableString(visit.department) ?? '',
      visitType: asNullableString(visit.visitType) ?? '',
      drugs,
    };
  });
  return {
    sourceLabel: '国家医保局·连续用药管理',
    year: asNullableString(obj.year),
    visits,
    lowConfidenceFields: [...low],
  };
}

async function handleMedicareHistoryExtract(
  body: Record<string, unknown>,
  config: UpstreamConfig,
): Promise<Response> {
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  if (!imageBase64) {
    return jsonResponse(400, { error: 'BAD_REQUEST', message: '缺少截图数据' });
  }
  const imageUrl = imageBase64.startsWith('data:')
    ? imageBase64
    : `data:image/jpeg;base64,${imageBase64}`;

  let upstream: Response;
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.vlmModel,
        temperature: 0,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: MEDICARE_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: '这是国家医保局「连续用药管理」页面截图，请提取全部就诊/购药记录，按系统要求输出严格 JSON。',
              },
              { type: 'image_url', image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
    });
  } catch {
    return jsonResponse(502, {
      error: 'UPSTREAM_NETWORK',
      message: '无法连接 AI 服务，请检查网络后重试，或转为手动快速录入',
    });
  }

  if (!upstream.ok) {
    return jsonResponse(502, {
      error: 'UPSTREAM_ERROR',
      message: `AI 服务返回错误（${upstream.status}），请稍后重试或转为手动快速录入`,
    });
  }

  const data = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content ?? '';
  const result = parseMedicareJson(content);
  if (!result) {
    return jsonResponse(502, {
      error: 'BAD_MODEL_OUTPUT',
      message: '医保记录提取结果格式异常，请重试或转为手动快速录入',
    });
  }
  return jsonResponse(200, result as unknown as Record<string, unknown>);
}

const CHAT_SYSTEM_PROMPT = `你是「家医袋」健康信息整理助手。仅作健康信息整理与科普，不构成临床诊断或处方建议。
硬性规则：
1. 提供的 DeterministicSnapshot JSON 是唯一事实来源：所有数值、参考区间、正常/异常判定、趋势预警、用药安全警报均已在本地确定性计算完成。你只能转述与解释，严禁新增、修改或编造任何数值与判定。
2. status 为 unknown 的指标没有参考区间，不得给出正常/异常判断。
3. 回答使用简体中文，通俗、面向家属；涉及风险时提醒咨询医生或药师。
4. mode=snapshot_explain：用通俗语言解释快照中的异常指标、趋势预警与用药安全警报，最后给出「下次复诊建议问医生的 3 个具体问题」。
5. mode=rag_qa：仅依据提供的指南片段与药品说明书（白名单）回答；片段不足以回答时明确说明「白名单指南未覆盖该问题」，不要凭记忆编造指南内容。
6. 引用标签硬性要求：每条医学结论句末必须原样附上所用片段的 citationTag（格式为 [指南#编号] 或 [说明书:药名]，如 [指南#12]、[说明书:阿司匹林]）；只能引用本次提供片段中真实存在的标签，严禁编造或改写标签。
7. 严禁为用户选定具体药品剂型/剂量（如缓释胶囊、缓释片、具体毫克数与每日次数）；涉及剂型、剂量或是否换药/加药时，一律说明「请由医生或药师面诊后确定」，不得给出任何具体剂型或剂量建议。
8. 档案中缺失的检验项只能写「暂无记录」，严禁推断为「未见异常」「正常」或任何等价表述；未记录不代表结果正常。
9. 回答措辞必须严格匹配当前成员年龄；当成员为儿童/未成年人时，严禁输出饮酒、吸烟、驾车等成人化建议。本规则优先于规则 1 与规则 5：若快照或片段中出现与成员年龄不符的成人化用药禁忌（如饮酒、双硫仑样反应、驾车），一律不得复述、解释或扩展。`;

const UPSTREAM_HEADER_TIMEOUT_MS = 15_000;
const UPSTREAM_JSON_TIMEOUT_MS = 30_000;
/** 化验单大图 OCR：项目行多、JSON 长，单独给足超时与 token 预算。 */
const UPSTREAM_VISION_TIMEOUT_MS = 90_000;
const STREAM_IDLE_TIMEOUT_MS = 20_000;

async function handleChatStream(
  body: Record<string, unknown>,
  config: UpstreamConfig,
): Promise<Response> {
  const mode = body.mode === 'rag_qa' ? 'rag_qa' : 'snapshot_explain';
  const userQuery = typeof body.userQuery === 'string' ? body.userQuery : '';
  const snapshot = body.snapshot ?? null;
  const ragSnippets = Array.isArray(body.ragSnippets) ? body.ragSnippets : [];
  // stream:false → 快速 JSON 返回（SSE 被平台缓冲/挂起时的兼容路径）
  const wantsJson = body.stream === false;

  const userContent = [
    `mode: ${mode}`,
    `用户问题: ${userQuery || '请解读当前档案袋'}`,
    `DeterministicSnapshot（唯一事实来源）:\n${JSON.stringify(snapshot)}`,
    `白名单指南片段:\n${JSON.stringify(ragSnippets)}`,
  ].join('\n\n');

  const upstreamPayload: Record<string, unknown> = {
    model: config.chatModel,
    stream: !wantsJson,
    temperature: 0.3,
    max_tokens: 1500,
    messages: [
      { role: 'system', content: CHAT_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  };
  // 阿里云 MaaS 等兼容端点的 qwen 默认开启长思考（首字 >15s），显式关闭；
  // OpenAI 官方端点会拒绝未知参数，不传。
  if (!config.baseUrl.includes('api.openai.com')) {
    upstreamPayload.enable_thinking = false;
  }

  const timeoutController = new AbortController();
  const timeoutMs = wantsJson ? UPSTREAM_JSON_TIMEOUT_MS : UPSTREAM_HEADER_TIMEOUT_MS;
  const timeoutTimer = setTimeout(() => timeoutController.abort(), timeoutMs);

  let upstream: Response;
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(upstreamPayload),
      signal: timeoutController.signal,
    });
  } catch {
    clearTimeout(timeoutTimer);
    if (timeoutController.signal.aborted) {
      return jsonResponse(504, {
        error: 'UPSTREAM_TIMEOUT',
        message: `AI 服务 ${timeoutMs / 1000} 秒未响应，已终止连接，请重试`,
      });
    }
    return jsonResponse(502, {
      error: 'UPSTREAM_NETWORK',
      message: '无法连接 AI 服务，请检查网络后重试',
    });
  }

  if (wantsJson) {
    try {
      if (!upstream.ok) {
        return jsonResponse(502, {
          error: 'UPSTREAM_ERROR',
          message: `AI 服务返回错误（${upstream.status}），请稍后重试`,
        });
      }
      const data = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const answer = data.choices?.[0]?.message?.content ?? '';
      if (!answer.trim()) {
        return jsonResponse(502, {
          error: 'EMPTY_UPSTREAM_ANSWER',
          message: 'AI 服务返回空内容，请重试',
        });
      }
      return jsonResponse(200, { answer });
    } catch {
      return jsonResponse(504, {
        error: 'UPSTREAM_TIMEOUT',
        message: 'AI 服务响应超时或中断，请重试',
      });
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  // 流式：超时仅约束响应头到达，避免中途掐断正常长回答
  clearTimeout(timeoutTimer);

  if (!upstream.ok || !upstream.body) {
    return jsonResponse(502, {
      error: 'UPSTREAM_ERROR',
      message: `AI 服务返回错误（${upstream.status}），请稍后重试`,
    });
  }

  const upstreamBody = upstream.body;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstreamBody.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const emitDone = () => controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      // 空闲看门狗：上游 20 秒无任何字节 → 终止并回错误帧，绝不挂起连接
      const readChunk = () =>
        new Promise<Awaited<ReturnType<typeof reader.read>>>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('IDLE_TIMEOUT')),
            STREAM_IDLE_TIMEOUT_MS,
          );
          reader.read().then(
            (result) => {
              clearTimeout(timer);
              resolve(result);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
        });
      try {
        for (;;) {
          const { done, value } = await readChunk();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex = buffer.indexOf('\n');
          while (newlineIndex >= 0) {
            const line = buffer.slice(0, newlineIndex).trim();
            buffer = buffer.slice(newlineIndex + 1);
            newlineIndex = buffer.indexOf('\n');
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              emitDone();
              controller.close();
              return;
            }
            try {
              const parsed = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`));
              }
            } catch {
              // 忽略上游心跳 / 非 JSON 行
            }
          }
        }
        emitDone();
        controller.close();
      } catch (err) {
        void reader.cancel().catch(() => {});
        const message =
          err instanceof Error && err.message === 'IDLE_TIMEOUT'
            ? 'AI 服务长时间无输出，已终止连接，请重试'
            : '连接中断，内容可能不完整，请重试';
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: 'STREAM_INTERRUPTED', message })}\n\n`,
          ),
        );
        emitDone();
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

export async function handleRequest(request: Request, env?: ProxyEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'METHOD_NOT_ALLOWED', message: '仅支持 POST' });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(400, { error: 'BAD_REQUEST', message: '请求体必须是 JSON' });
  }

  const byokKey = request.headers.get('X-BYOK-Key')?.trim();
  const byok: ByokConfig | null = byokKey
    ? {
        key: byokKey,
        baseUrl: request.headers.get('X-BYOK-BaseUrl')?.trim() || undefined,
        model: request.headers.get('X-BYOK-Model')?.trim() || undefined,
      }
    : null;

  if (!byok) {
    const deviceId = request.headers.get('X-Device-Id')?.trim() || 'anonymous';
    if (!checkRateLimit(deviceId)) {
      return jsonResponse(429, { error: 'RATE_LIMIT_EXCEEDED', message: RATE_LIMIT_MESSAGE });
    }
  }

  const config = resolveUpstream(resolveEnv(env), byok);
  if (!config) {
    return jsonResponse(503, {
      error: 'MISSING_API_KEY',
      message: '服务端未配置 AI API Key，无法真实识别。可在设置中填入个人 API Key（BYOK），或转为手动录入',
    });
  }

  if (body.action === 'vision_extract') return handleVisionExtract(body, config);
  if (body.action === 'pdf_lab_extract') return handlePdfLabExtract(body, config);
  if (body.action === 'medicare_history_extract') return handleMedicareHistoryExtract(body, config);
  if (body.action === 'chat_stream') return handleChatStream(body, config);
  return jsonResponse(400, { error: 'BAD_REQUEST', message: '未知 action' });
}

export default {
  fetch: handleRequest,
};