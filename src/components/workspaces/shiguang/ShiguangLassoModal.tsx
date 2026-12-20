"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Eye, PaintBucket, PenTool, RotateCcw, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import type { NormalizedPoint } from "@/data/shiguang-catalog";
import { loadHtmlImage } from "@/lib/shiguang-matting";

type CutoutToolMode = "polygon" | "brush" | "eraser";

export interface ShiguangLassoModalProps {
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly onClose: () => void;
  readonly onApplyLassoPoints: (sourceUrl: string, points: readonly NormalizedPoint[]) => Promise<void>;
  readonly onApplyMaskedCutout?: (cutoutDataUrl: string, label: string) => Promise<void>;
}

const MAX_UNDO_STEPS = 12;
const TOOL_ITEMS = [
  { id: "polygon", label: "多边形快选", icon: PenTool },
  { id: "brush", label: "保留画笔", icon: PaintBucket },
  { id: "eraser", label: "擦除橡皮", icon: Eraser },
] as const;

function tracePolygon(ctx: CanvasRenderingContext2D, pts: readonly NormalizedPoint[], w: number, h: number) {
  ctx.beginPath();
  pts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.u * w, pt.v * h) : ctx.lineTo(pt.u * w, pt.v * h)));
  if (pts.length >= 3) ctx.closePath();
}

export function ShiguangLassoModal({
  sourceUrl,
  sourceTitle,
  onClose,
  onApplyLassoPoints,
  onApplyMaskedCutout,
}: ShiguangLassoModalProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const strokeRef = useRef<{ mode: "brush" | "eraser" | "pan"; x: number; y: number; ox: number; oy: number } | null>(null);

  const [toolMode, setToolMode] = useState<CutoutToolMode>("polygon");
  const [brushSize, setBrushSize] = useState(28);
  const [previewCutout, setPreviewCutout] = useState(false);
  const [lassoPoints, setLassoPoints] = useState<NormalizedPoint[]>([]);
  const [hasMaskEdits, setHasMaskEdits] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  const redrawDisplay = useCallback(() => {
    const c = displayCanvasRef.current;
    const img = baseImgRef.current;
    const mask = maskCanvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !img || !ctx) return;

    ctx.clearRect(0, 0, c.width, c.height);
    if (previewCutout) {
      const tile = 14;
      for (let y = 0; y < c.height; y += tile) {
        for (let x = 0; x < c.width; x += tile) {
          ctx.fillStyle = ((x / tile + y / tile) & 1) === 0 ? "#D8D2C9" : "#F3EFE8";
          ctx.fillRect(x, y, tile, tile);
        }
      }
      if (hasMaskEdits && mask) {
        const tmp = document.createElement("canvas");
        tmp.width = c.width;
        tmp.height = c.height;
        const tctx = tmp.getContext("2d");
        if (tctx) {
          tctx.drawImage(img, 0, 0, c.width, c.height);
          tctx.globalCompositeOperation = "destination-in";
          tctx.drawImage(mask, 0, 0, c.width, c.height);
          ctx.drawImage(tmp, 0, 0);
        }
      } else if (lassoPoints.length >= 3) {
        ctx.save();
        tracePolygon(ctx, lassoPoints, c.width, c.height);
        ctx.clip();
        ctx.drawImage(img, 0, 0, c.width, c.height);
        ctx.restore();
      } else {
        ctx.drawImage(img, 0, 0, c.width, c.height);
      }
      return;
    }

    ctx.drawImage(img, 0, 0, c.width, c.height);
    if (hasMaskEdits && mask) {
      const overlay = document.createElement("canvas");
      overlay.width = c.width;
      overlay.height = c.height;
      const octx = overlay.getContext("2d");
      if (octx) {
        octx.fillStyle = "rgba(32, 20, 14, 0.56)";
        octx.fillRect(0, 0, c.width, c.height);
        octx.globalCompositeOperation = "destination-out";
        octx.drawImage(mask, 0, 0, c.width, c.height);
        ctx.drawImage(overlay, 0, 0);
      }
    }
    if (lassoPoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#FFE19C";
      ctx.lineWidth = Math.max(2, 2.2 / zoom);
      ctx.fillStyle = "rgba(255, 225, 156, 0.16)";
      tracePolygon(ctx, lassoPoints, c.width, c.height);
      if (lassoPoints.length >= 3) ctx.fill();
      ctx.stroke();
      const r = Math.max(3, 4.5 / zoom);
      lassoPoints.forEach((pt, idx) => {
        ctx.fillStyle = idx === 0 ? "#4E8B57" : "#FDFBF8";
        ctx.strokeStyle = "#261B14";
        ctx.lineWidth = Math.max(1, 1.5 / zoom);
        ctx.beginPath();
        ctx.arc(pt.u * c.width, pt.v * c.height, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();
    }
  }, [hasMaskEdits, lassoPoints, previewCutout, zoom]);

  useEffect(() => {
    let cancelled = false;
    loadHtmlImage(sourceUrl)
      .then((img) => {
        if (cancelled) return;
        baseImgRef.current = img;
        const scale = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        if (displayCanvasRef.current) {
          displayCanvasRef.current.width = w;
          displayCanvasRef.current.height = h;
        }
        const mask = document.createElement("canvas");
        mask.width = w;
        mask.height = h;
        const mctx = mask.getContext("2d");
        if (mctx) {
          mctx.fillStyle = "#FFFFFF";
          mctx.fillRect(0, 0, w, h);
        }
        maskCanvasRef.current = mask;
        setImgLoaded(true);
      })
      .catch(() => {
        if (!cancelled) toast.error("原图加载失败，请重试");
      });
    return () => {
      cancelled = true;
    };
  }, [sourceUrl]);

  useEffect(() => {
    if (imgLoaded) redrawDisplay();
  }, [imgLoaded, redrawDisplay]);

  useEffect(() => {
    const onKey = (down: boolean) => (e: KeyboardEvent) => { if (e.code === "Space") setSpacePressed(down); };
    const down = onKey(true);
    const up = onKey(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setZoom((prev) => {
        const next = Math.min(4, Math.max(1, Number((prev * factor).toFixed(2))));
        if (next === 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const pushMaskUndo = () => {
    const mask = maskCanvasRef.current;
    const mctx = mask?.getContext("2d");
    if (!mask || !mctx) return;
    const stack = undoStackRef.current;
    stack.push(mctx.getImageData(0, 0, mask.width, mask.height));
    if (stack.length > MAX_UNDO_STEPS) stack.shift();
    setUndoCount(stack.length);
  };

  const seedMaskFromPolygon = () => {
    const mask = maskCanvasRef.current;
    const mctx = mask?.getContext("2d");
    if (!mask || !mctx || hasMaskEdits || lassoPoints.length < 3) return;
    mctx.clearRect(0, 0, mask.width, mask.height);
    mctx.fillStyle = "#FFFFFF";
    tracePolygon(mctx, lassoPoints, mask.width, mask.height);
    mctx.fill();
  };

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const c = displayCanvasRef.current;
    if (!c) return null;
    const rect = c.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const v = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x: u * c.width, y: v * c.height, u, v };
  };

  const paintStroke = (x0: number, y0: number, x1: number, y1: number, mode: "brush" | "eraser") => {
    const mctx = maskCanvasRef.current?.getContext("2d");
    if (!mctx) return;
    mctx.save();
    mctx.globalCompositeOperation = mode === "brush" ? "source-over" : "destination-out";
    mctx.strokeStyle = mctx.fillStyle = "#FFFFFF";
    mctx.lineWidth = brushSize;
    mctx.lineCap = mctx.lineJoin = "round";
    mctx.beginPath(); mctx.moveTo(x0, y0); mctx.lineTo(x1, y1); mctx.stroke();
    mctx.beginPath(); mctx.arc(x1, y1, brushSize / 2, 0, Math.PI * 2); mctx.fill();
    mctx.restore();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || e.button === 2 || spacePressed) {
      e.currentTarget.setPointerCapture(e.pointerId);
      strokeRef.current = { mode: "pan", x: e.clientX, y: e.clientY, ox: pan.x, oy: pan.y };
      return;
    }
    const pt = getCanvasPoint(e.clientX, e.clientY);
    if (!pt) return;
    if (toolMode === "polygon") {
      setLassoPoints((prev) => [...prev, { u: pt.u, v: pt.v }]);
      return;
    }
    seedMaskFromPolygon();
    pushMaskUndo();
    setHasMaskEdits(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    strokeRef.current = { mode: toolMode, x: pt.x, y: pt.y, ox: pan.x, oy: pan.y };
    paintStroke(pt.x, pt.y, pt.x, pt.y, toolMode);
    redrawDisplay();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = strokeRef.current;
    if (!st) return;
    if (st.mode === "pan") {
      setPan({ x: st.ox + (e.clientX - st.x), y: st.oy + (e.clientY - st.y) });
      return;
    }
    const pt = getCanvasPoint(e.clientX, e.clientY);
    if (!pt) return;
    paintStroke(st.x, st.y, pt.x, pt.y, st.mode);
    st.x = pt.x;
    st.y = pt.y;
    redrawDisplay();
  };

  const handleUndo = () => {
    if (toolMode === "polygon" && !hasMaskEdits) {
      setLassoPoints((p) => p.slice(0, -1));
      return;
    }
    const stack = undoStackRef.current;
    const mctx = maskCanvasRef.current?.getContext("2d");
    if (stack.length > 0 && mctx) {
      const snap = stack.pop();
      if (snap) mctx.putImageData(snap, 0, 0);
      setUndoCount(stack.length);
      if (stack.length === 0) setHasMaskEdits(false);
      redrawDisplay();
    } else if (lassoPoints.length > 0) {
      setLassoPoints((p) => p.slice(0, -1));
    }
  };

  const handleReset = () => {
    setLassoPoints([]);
    setHasMaskEdits(false);
    undoStackRef.current = [];
    setUndoCount(0);
    const mask = maskCanvasRef.current;
    const mctx = mask?.getContext("2d");
    if (mask && mctx) {
      mctx.fillStyle = "#FFFFFF";
      mctx.fillRect(0, 0, mask.width, mask.height);
    }
    setZoom(1);
    setPan({ x: 0, y: 0 });
    redrawDisplay();
  };

  const handleSubmit = async () => {
    if (hasMaskEdits && onApplyMaskedCutout && baseImgRef.current && maskCanvasRef.current) {
      setSubmitting(true);
      try {
        const img = baseImgRef.current;
        const out = document.createElement("canvas");
        out.width = img.naturalWidth || img.width;
        out.height = img.naturalHeight || img.height;
        const octx = out.getContext("2d");
        if (!octx) throw new Error("画布创建失败");
        octx.drawImage(img, 0, 0, out.width, out.height);
        octx.globalCompositeOperation = "destination-in";
        octx.drawImage(maskCanvasRef.current, 0, 0, out.width, out.height);
        await onApplyMaskedCutout(out.toDataURL("image/png"), "手动精修取人");
        onClose();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "手动精修导出失败");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (lassoPoints.length < 3) {
      toast.warning("请先用多边形点选至少 3 个轮廓点，或用画笔/橡皮精修");
      return;
    }
    setSubmitting(true);
    try {
      await onApplyLassoPoints(sourceUrl, lassoPoints);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "手动取人失败");
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit = (hasMaskEdits && Boolean(onApplyMaskedCutout)) || lassoPoints.length >= 3;
  const adjustZoom = (delta: number) =>
    setZoom((z) => {
      const next = Math.min(4, Math.max(1, Number((z + delta).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });

  return (
    <div className="flex max-h-[92vh] w-full max-w-[960px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-5 py-3.5">
        <div>
          <h3 className="text-[17px] font-semibold text-[var(--sg-text)]">手动精修取人 · {sourceTitle}</h3>
          <p className="text-[13px] text-[var(--sg-text-muted)]">滚轮缩放 1x–4x，按住空格或右键拖拽平移；支持多边形快选后切画笔/橡皮微修。</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭"><X className="h-5 w-5" /></button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-5 py-2.5">
        <div className="inline-flex items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-0.5">
          {TOOL_ITEMS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" onClick={() => setToolMode(id)} className={`inline-flex h-8 items-center gap-1.5 rounded-[5px] px-3 text-[13px] font-medium transition-colors ${toolMode === id ? "bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]" : "text-[var(--sg-text-muted)] hover:text-[var(--sg-text)]"}`}>
              <Icon className="h-3.5 w-3.5" /><span>{label}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-[var(--sg-text-secondary)]">
          {toolMode !== "polygon" && (
            <label className="inline-flex items-center gap-2">
              <span className="whitespace-nowrap">笔刷 {brushSize}px</span>
              <input type="range" min={6} max={96} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} className="w-24 accent-[var(--sg-accent)]" />
            </label>
          )}
          <button type="button" onClick={() => setPreviewCutout((p) => !p)} className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium transition-colors ${previewCutout ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)]" : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]"}`}>
            <Eye className="h-3.5 w-3.5" /><span>{previewCutout ? "棋盘格预览中" : "透明预览"}</span>
          </button>
          <div className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-1">
            <button type="button" onClick={() => adjustZoom(-0.5)} className="p-1 text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]" aria-label="缩小"><ZoomOut className="h-3.5 w-3.5" /></button>
            <span className="min-w-[42px] text-center tabular-nums text-[13px] text-[var(--sg-text)]">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => adjustZoom(0.5)} className="p-1 text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]" aria-label="放大"><ZoomIn className="h-3.5 w-3.5" /></button>
          </div>
        </div>
      </div>

      <div ref={viewportRef} onContextMenu={(e) => e.preventDefault()} className="relative flex min-h-[380px] flex-1 items-center justify-center overflow-hidden bg-[#111113] p-4">
        <div style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center center" }}>
          <canvas
            ref={displayCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={() => { strokeRef.current = null; }}
            onPointerCancel={() => { strokeRef.current = null; }}
            className={`max-h-[58vh] w-auto max-w-full rounded-[4px] ${spacePressed ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sg-border)] bg-[var(--sg-bg-panel)] px-5 py-3">
        <div className="flex items-center gap-2">
          <button type="button" disabled={lassoPoints.length === 0 && undoCount === 0} onClick={handleUndo} className="inline-flex h-9 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 text-[13px] text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)] disabled:opacity-40"><Undo2 className="h-3.5 w-3.5" /><span>撤销</span></button>
          <button type="button" disabled={lassoPoints.length === 0 && !hasMaskEdits && zoom === 1} onClick={handleReset} className="inline-flex h-9 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 text-[13px] text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)] disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" /><span>清空重置</span></button>
          <span className="text-[13px] text-[var(--sg-text-muted)] tabular-nums">{hasMaskEdits ? "已启用画笔精修蒙版" : `已点 ${lassoPoints.length} 点`}</span>
        </div>
        <button type="button" disabled={!canSubmit || submitting} onClick={handleSubmit} className="inline-flex h-9 items-center rounded-[6px] bg-[var(--sg-primary-bg)] px-5 text-[13.5px] font-medium text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)] disabled:opacity-45">
          {submitting ? "正在应用..." : hasMaskEdits && onApplyMaskedCutout ? "应用精修抠图" : "提取选区内人物"}
        </button>
      </div>
    </div>
  );
}
