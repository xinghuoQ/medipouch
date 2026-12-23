import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { RotateCcw, Undo2 } from 'lucide-react';

export interface PiiRedactCanvasHandle {
  /** 导出遮罩后的压缩图（≤1000px JPEG 0.72）；图片未加载时返回 null。 */
  exportMaskedImage: () => string | null;
}

interface PiiRedactCanvasProps {
  imageSrc: string;
  /** P0-08：实际涂抹状态变化回调（用于动态切换识别按钮文案）。 */
  onMaskedChange?: (masked: boolean) => void;
}

interface Point {
  x: number; // 归一化 0-1
  y: number;
}

const BRUSH_DISPLAY_PX = 30;
const MASK_COLOR = '#0f172a';

function drawStrokes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: Point[][],
  brushNorm: number,
) {
  ctx.strokeStyle = MASK_COLOR;
  ctx.fillStyle = MASK_COLOR;
  ctx.lineWidth = brushNorm * width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      ctx.beginPath();
      ctx.arc(
        stroke[0].x * width,
        stroke[0].y * height,
        (brushNorm * width) / 2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * width, stroke[0].y * height);
    for (let i = 1; i < stroke.length; i += 1) {
      ctx.lineTo(stroke[i].x * width, stroke[i].y * height);
    }
    ctx.stroke();
  }
}

/** 隐私涂抹画布：手指/鼠标黑条笔刷遮盖姓名、证件号、就诊号后再上传。 */
const PiiRedactCanvas = forwardRef<PiiRedactCanvasHandle, PiiRedactCanvasProps>(
  function PiiRedactCanvas({ imageSrc, onMaskedChange }, ref) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const imageRef = useRef<HTMLImageElement | null>(null);
    const currentStrokeRef = useRef<Point[] | null>(null);
    const [strokes, setStrokes] = useState<Point[][]>([]);
    const [display, setDisplay] = useState<{ w: number; h: number } | null>(null);

    useEffect(() => {
      onMaskedChange?.(strokes.length > 0);
    }, [strokes.length, onMaskedChange]);

    const redraw = useCallback(() => {
      const canvas = canvasRef.current;
      const image = imageRef.current;
      if (!canvas || !image || !display) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, display.w, display.h);
      ctx.drawImage(image, 0, 0, display.w, display.h);
      const brushNorm = BRUSH_DISPLAY_PX / display.w;
      const all = currentStrokeRef.current
        ? [...strokes, currentStrokeRef.current]
        : strokes;
      drawStrokes(ctx, display.w, display.h, all, brushNorm);
    }, [display, strokes]);

    useEffect(() => {
      let cancelled = false;
      const image = new Image();
      image.onload = () => {
        if (cancelled) return;
        imageRef.current = image;
        const wrapperWidth = wrapperRef.current?.clientWidth || 358;
        const w = Math.min(wrapperWidth, image.naturalWidth || wrapperWidth);
        const h = Math.max(1, Math.round((w * image.naturalHeight) / image.naturalWidth));
        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = window.devicePixelRatio || 1;
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        setStrokes([]);
        currentStrokeRef.current = null;
        setDisplay({ w, h });
      };
      image.src = imageSrc;
      return () => {
        cancelled = true;
      };
    }, [imageSrc]);

    useEffect(() => {
      redraw();
    }, [redraw]);

    useImperativeHandle(
      ref,
      () => ({
        exportMaskedImage: () => {
          const image = imageRef.current;
          if (!image || !display) return null;
          const longEdge = Math.max(image.naturalWidth, image.naturalHeight);
          // 化验单小字需要清晰度：长边上限 1600px，质量 0.85；
          // 若体积仍超安全阈值则逐级降档，避免请求体过大导致识别失败。
          const ladder: Array<{ maxEdge: number; quality: number }> = [
            { maxEdge: 1600, quality: 0.85 },
            { maxEdge: 1400, quality: 0.8 },
            { maxEdge: 1200, quality: 0.75 },
            { maxEdge: 1000, quality: 0.7 },
          ];
          const MAX_DATA_URL_LENGTH = 3_200_000;
          let dataUrl = '';
          for (const step of ladder) {
            const scale = Math.min(1, step.maxEdge / longEdge);
            const w = Math.max(1, Math.round(image.naturalWidth * scale));
            const h = Math.max(1, Math.round(image.naturalHeight * scale));
            const offscreen = document.createElement('canvas');
            offscreen.width = w;
            offscreen.height = h;
            const ctx = offscreen.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(image, 0, 0, w, h);
            drawStrokes(ctx, w, h, strokes, BRUSH_DISPLAY_PX / display.w);
            dataUrl = offscreen.toDataURL('image/jpeg', step.quality);
            if (dataUrl.length <= MAX_DATA_URL_LENGTH) break;
          }
          return dataUrl;
        },
      }),
      [display, strokes],
    );

    const toNormalizedPoint = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
      const rect = event.currentTarget.getBoundingClientRect();
      return {
        x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
      };
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      currentStrokeRef.current = [toNormalizedPoint(event)];
      redraw();
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!currentStrokeRef.current) return;
      currentStrokeRef.current.push(toNormalizedPoint(event));
      redraw();
    };

    const handlePointerUp = () => {
      const stroke = currentStrokeRef.current;
      currentStrokeRef.current = null;
      if (stroke && stroke.length > 0) {
        setStrokes((prev) => [...prev, stroke]);
      }
    };

    return (
      <div ref={wrapperRef} className="w-full">
        <div className="overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-slate-200/70">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="隐私涂抹画布：用手指或鼠标涂黑姓名、证件号、就诊号"
            style={{
              width: display ? display.w : '100%',
              height: display ? display.h : 240,
              touchAction: 'none',
              cursor: 'crosshair',
              display: 'block',
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            用手指 / 鼠标涂黑姓名、证件号、就诊号
          </p>
          <div className="flex shrink-0 gap-1">
            <button
              type="button"
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              disabled={strokes.length === 0}
              className="flex h-11 items-center gap-1 rounded-xl px-3 text-sm text-slate-600 active:bg-slate-100 disabled:opacity-40"
            >
              <Undo2 size={16} />
              撤销
            </button>
            <button
              type="button"
              onClick={() => setStrokes([])}
              disabled={strokes.length === 0}
              className="flex h-11 items-center gap-1 rounded-xl px-3 text-sm text-slate-600 active:bg-slate-100 disabled:opacity-40"
            >
              <RotateCcw size={16} />
              重置
            </button>
          </div>
        </div>
      </div>
    );
  },
);

export default PiiRedactCanvas;