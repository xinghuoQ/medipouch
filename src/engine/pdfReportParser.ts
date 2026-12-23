/**
 * V3-M5 · 体检 PDF 本地解析（原始 PDF 绝不上传）。
 * - 文本 PDF：pdfjs-dist 浏览器本地提取文本层。
 * - 扫描件（文本 < 40 字符）：离屏 canvas 渲染前 2 页 → 压缩 JPEG Base64。
 * - 客户端 PII 正则脱敏：18 位身份证 / 11 位手机号 / 姓名：xxx / 住院号 / 体检号。
 * redactPii 为纯函数，可在 Node 断言；pdfjs 仅在 parsePdfReport 内动态加载。
 */

export interface PdfParseResult {
  fileName: string;
  pageCount: number;
  isScanned: boolean;
  rawTextLength: number;
  redactedText: string;
  pageImagesBase64: string[];
}

const SCANNED_TEXT_THRESHOLD = 40;
const MAX_RENDER_PAGES = 2;
const MAX_RENDER_WIDTH = 1600;

/** 客户端 PII 正则脱敏（上传前最后一道防线）。 */
export function redactPii(text: string): string {
  return text
    .replace(/\b\d{17}[\dXx]\b/g, '[身份证号已脱敏]')
    .replace(/\b1[3-9]\d{9}\b/g, '[手机号已脱敏]')
    // P0-08：兼容「姓名 测试者」（无冒号）与「姓名：测 试 者」（字符间空格），
    // 并在遇到常见字段标签（性别/年龄等）前截断，避免吞掉后续字段。
    .replace(
      /(姓名\s*[:：]?\s*)([\u4e00-\u9fa5·](?:(?![ \t]*(?:性别|年龄|出生|日期|科室|科别|门诊|住院|床号|民族|职业|地址|电话|身份|体检|检查|报告|病历|就诊|病案))[ \t]*[\u4e00-\u9fa5·]){0,9})/g,
      '$1[已脱敏]',
    )
    .replace(
      /((?:住院号|体检号|门诊号|就诊号|病案号)\s*[:：]?\s*)[A-Za-z0-9-]{3,}/g,
      '$1[已脱敏]',
    );
}

/** 本地解析 PDF：文本层提取，扫描件自动渲染前 2 页为压缩 JPEG。 */
export async function parsePdfReport(file: File): Promise<PdfParseResult> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const pageCount = doc.numPages;
    const textParts: string[] = [];
    for (let i = 1; i <= pageCount; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      textParts.push(
        content.items.map((item) => ('str' in item ? item.str : '')).join(' '),
      );
    }
    const rawText = textParts.join('\n').replace(/[ \t]+/g, ' ').trim();
    const isScanned = rawText.length < SCANNED_TEXT_THRESHOLD;

    const pageImagesBase64: string[] = [];
    if (isScanned) {
      const renderCount = Math.min(MAX_RENDER_PAGES, pageCount);
      for (let i = 1; i <= renderCount; i += 1) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, MAX_RENDER_WIDTH / base.width);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        pageImagesBase64.push(canvas.toDataURL('image/jpeg', 0.7));
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    return {
      fileName: file.name,
      pageCount,
      isScanned,
      rawTextLength: rawText.length,
      redactedText: redactPii(rawText),
      pageImagesBase64,
    };
  } finally {
    void loadingTask.destroy();
  }
}
