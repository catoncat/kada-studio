"use client";

import React, { useEffect, useRef, useState } from "react";
import { Crosshair, Eye, Maximize2, Redo2, Sparkles, Undo2 } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  type ShiguangOrderState,
  type ShiguangStageViewMode,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeSceneGeometry,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";

export interface ShiguangDualStageProps {
  readonly verticalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly order: ShiguangOrderState;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly showSeamGuide: boolean;
  readonly onToggleSeamGuide: (next: boolean) => void;
  readonly showGazeGuide: boolean;
  readonly onToggleGazeGuide: (next: boolean) => void;
  readonly aiBusyLabel: string | null;
  readonly onOpenEyeModal: () => void;
  readonly onRunAiGazeFix: () => void;
  readonly onOpenZoom: (target: "vertical" | "crosspage") => void;
  readonly missingSummaryItems: readonly string[];
  readonly assets?: ResolvedShiguangAssets;
  readonly viewMode?: ShiguangStageViewMode;
  readonly onChangeViewMode?: (m: ShiguangStageViewMode) => void;
  readonly onPatchOrder?: (patch: Partial<ShiguangOrderState>) => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
}

const EMPTY_ASSETS: ResolvedShiguangAssets = {
  wallImg: null, mainPhotoImg: null, cutoutImg: null, copyMaskImg: null, signatureImg: null,
};

const VIEW_MODES: readonly { readonly id: ShiguangStageViewMode; readonly label: string }[] = [
  { id: "crosspage", label: "跨页大图 60×30" },
  { id: "dual", label: "双图同屏" },
  { id: "vertical", label: "竖版摆台 20×25" },
  { id: "mockup", label: "实景样机" },
];

type DragKind = "figure" | "frame-crop" | "copy" | "signature";

interface ActiveDragState {
  readonly kind: DragKind;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly rectW: number;
  readonly rectH: number;
  readonly canvasW: number;
  readonly canvasH: number;
  readonly startOrder: ShiguangOrderState;
  readonly maxCopyRightNorm: number;
  moved: boolean;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function ShiguangDualStage(props: ShiguangDualStageProps) {
  const {
    verticalCanvasRef, crossCanvasRef, order, gazeSummary, showSeamGuide, onToggleSeamGuide,
    showGazeGuide, onToggleGazeGuide, aiBusyLabel, onOpenEyeModal, onRunAiGazeFix, onOpenZoom,
    missingSummaryItems, assets, viewMode: controlledViewMode, onChangeViewMode, onPatchOrder,
    canUndo = false, canRedo = false, onUndo, onRedo,
  } = props;

  const [internalViewMode, setInternalViewMode] = useState<ShiguangStageViewMode>("dual");
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = onChangeViewMode ?? setInternalViewMode;

  const dragRef = useRef<ActiveDragState | null>(null);
  const suppressClickRef = useRef(false);
  const fallbackAssetsRef = useRef<ResolvedShiguangAssets>(EMPTY_ASSETS);
  const orderRef = useRef(order);
  const patchRef = useRef(onPatchOrder);
  const assetsRef = useRef(assets);

  useEffect(() => {
    orderRef.current = order;
    patchRef.current = onPatchOrder;
    assetsRef.current = assets;
  }, [order, onPatchOrder, assets]);

  useEffect(() => {
    if (assets) return;
    let cancelled = false;
    if (order.mainPhotoUrl) {
      loadHtmlImage(order.mainPhotoUrl)
        .then((img) => { if (!cancelled) fallbackAssetsRef.current = { ...fallbackAssetsRef.current, mainPhotoImg: img }; })
        .catch(() => {});
    }
    if (order.cutoutDataUrl) {
      loadHtmlImage(order.cutoutDataUrl)
        .then((img) => { if (!cancelled) fallbackAssetsRef.current = { ...fallbackAssetsRef.current, cutoutImg: img }; })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [assets, order.mainPhotoUrl, order.cutoutDataUrl]);

  const getEffAssets = () => assetsRef.current ?? fallbackAssetsRef.current;

  useEffect(() => {
    const bindWheel = (el: HTMLCanvasElement | null, target: "vertical" | "crosspage") => {
      if (!el) return () => {};
      const onWheel = (e: WheelEvent) => {
        const patchFn = patchRef.current;
        if (!patchFn) return;
        const rect = el.getBoundingClientRect();
        const px = ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width);
        const py = ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height);
        const cur = orderRef.current;
        const g = computeSceneGeometry(el.width, el.height, cur, getEffAssets());
        const step = e.deltaY < 0 ? 1 : -1;

        if (target === "crosspage" && px < el.width * 0.5) {
          e.preventDefault();
          patchFn({ mount: { ...cur.mount, scalePct: clamp(Math.round(cur.mount.scalePct + step * 4), 50, 180) } });
        } else if (g.figW > 0 && g.figH > 0 && px >= g.figX && px <= g.figX + g.figW && py >= g.figY && py <= g.figY + g.figH) {
          e.preventDefault();
          patchFn({ placement: { ...cur.placement, heightPct: clamp(Number((cur.placement.heightPct + step * 2).toFixed(1)), 25, 85) } });
        } else if (cur.frameFit === "cover" && px >= g.innerX && px <= g.innerX + g.innerW && py >= g.innerY && py <= g.innerY + g.innerH) {
          e.preventDefault();
          patchFn({ frameCrop: { ...cur.frameCrop, zoom: clamp(Number((cur.frameCrop.zoom + step * 0.08).toFixed(2)), 1, 2.4) } });
        }
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    };
    const uV = bindWheel(verticalCanvasRef.current, "vertical");
    const uC = bindWheel(crossCanvasRef.current, "crosspage");
    return () => { uV(); uC(); };
  }, [verticalCanvasRef, crossCanvasRef]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>, target: "vertical" | "crosspage") => {
    if (!onPatchOrder || e.button !== 0) return;
    const c = e.currentTarget;
    const rect = c.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * c.width) / Math.max(1, rect.width);
    const py = ((e.clientY - rect.top) * c.height) / Math.max(1, rect.height);
    const effAssets = getEffAssets();
    const g = computeSceneGeometry(c.width, c.height, order, effAssets);

    let kind: DragKind | null = null;
    let maxCopyRightNorm = 0.485;
    if (target === "crosspage" && px < c.width * 0.5) {
      const bounds = computeCrossPageMountedBounds(c.width, c.height, order, effAssets);
      const sigB = bounds.find((b) => b.kind === "signature");
      const copyB = bounds.find((b) => b.kind === "copy");
      if (copyB) maxCopyRightNorm = copyB.rightNorm;
      const u = px / c.width;
      const v = py / c.height;
      const nearSig = order.signature.kind !== "none" && (
        (sigB && u >= sigB.leftNorm - 0.03 && u <= sigB.rightNorm + 0.03 && v >= sigB.topNorm - 0.04 && v <= sigB.bottomNorm + 0.04) ||
        (!sigB && u >= 0.22 && u <= 0.42 && v >= 0.67 && v <= 0.8)
      );
      kind = nearSig ? "signature" : "copy";
    } else if (g.figW > 0 && g.figH > 0 && px >= g.figX && px <= g.figX + g.figW && py >= g.figY && py <= g.figY + g.figH) {
      kind = "figure";
    } else if (order.frameFit === "cover" && px >= g.innerX && px <= g.innerX + g.innerW && py >= g.innerY && py <= g.innerY + g.innerH) {
      kind = "frame-crop";
    }
    if (!kind) return;
    c.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind, startClientX: e.clientX, startClientY: e.clientY,
      rectW: Math.max(1, rect.width), rectH: Math.max(1, rect.height),
      canvasW: c.width, canvasH: c.height, startOrder: order, maxCopyRightNorm, moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d || !onPatchOrder) return;
    const dxPx = e.clientX - d.startClientX;
    const dyPx = e.clientY - d.startClientY;
    if (Math.hypot(dxPx, dyPx) >= 4) d.moved = true;
    if (!d.moved) return;

    const dxNorm = dxPx / d.rectW;
    const dyNorm = dyPx / d.rectH;
    const s = d.startOrder;
    if (d.kind === "figure") {
      const zoneRatio = (d.canvasH * 0.8) / d.canvasW;
      onPatchOrder({
        placement: {
          ...s.placement,
          gapPct: clamp(Number((s.placement.gapPct + (dxNorm / Math.max(0.1, zoneRatio)) * 100).toFixed(1)), -10, 40),
          footOffsetPct: clamp(Number((s.placement.footOffsetPct + dyNorm * 100).toFixed(1)), -15, 15),
        },
      });
    } else if (d.kind === "frame-crop") {
      const xSign = s.faceDirection === "left" ? 1 : -1;
      onPatchOrder({
        frameCrop: {
          ...s.frameCrop,
          panX: clamp(Number((s.frameCrop.panX + xSign * dxNorm * 2.2).toFixed(3)), -1, 1),
          panY: clamp(Number((s.frameCrop.panY - dyNorm * 2.2).toFixed(3)), -1, 1),
        },
      });
    } else if (d.kind === "signature") {
      onPatchOrder({
        mount: {
          ...s.mount,
          sigOffsetXPct: clamp(Number(((s.mount.sigOffsetXPct ?? 0) + dxNorm * 100).toFixed(1)), -40, 40),
          sigOffsetYPct: clamp(Number(((s.mount.sigOffsetYPct ?? 0) + dyNorm * 100).toFixed(1)), -40, 40),
        },
      });
    } else {
      const maxDeltaRightPct = (0.485 - d.maxCopyRightNorm) * 100;
      const shiftPct = clamp(Number(Math.min(s.mount.shiftPct + dxNorm * 100, s.mount.shiftPct + maxDeltaRightPct).toFixed(1)), -20, 28);
      const verticalShiftPct = clamp(Number(((s.mount.verticalShiftPct ?? 0) + dyNorm * 100).toFixed(1)), -35, 35);
      onPatchOrder({ mount: { ...s.mount, shiftPct, verticalShiftPct } });
    }
  };

  const handlePointerUp = () => {
    if (dragRef.current?.moved) {
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 60);
    }
    dragRef.current = null;
  };

  const openZoomSafe = (target: "vertical" | "crosspage") => {
    if (!suppressClickRef.current) onOpenZoom(target);
  };

  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const copyDesc = order.copy.kind === "stock" ? `${order.copy.copyNo} · ${getShiguangCopyByNo(order.copy.copyNo).label}` : order.copy.kind === "custom" ? `自备定稿 · ${order.copy.sourceName}` : "不排文案";
  const dirDesc = order.faceDirection === "left" ? "朝左（已镜像）" : order.faceDirection === "right" ? "朝右（原向）" : order.faceDirection === "front" ? "正面（原向）" : "待选朝向";
  const figDesc = order.figureSource === "none" ? "无框外人物" : order.cutoutDataUrl ? "框外人物就绪" : "待准备人物";

  const canLocateGaze = Boolean(order.mainPhotoUrl && order.faceDirection);
  const canFixGazeWithAi = order.figureSource !== "none" && Boolean(order.cutoutDataUrl) && !aiBusyLabel;
  const isMockup = viewMode === "mockup";
  const showVertical = viewMode === "dual" || viewMode === "vertical" || isMockup;
  const showCross = viewMode === "dual" || viewMode === "crosspage" || isMockup;

  return (
    <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 bg-[#F6F3EE] text-[#2E221B]">
      <div className="max-w-[1440px] mx-auto space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div role="tablist" aria-label="画布视图模式" className="inline-flex flex-wrap items-center gap-0.5 rounded-[8px] border border-[#DBD1C3] bg-[#EDE7DE] p-1">
            {VIEW_MODES.map((opt) => (
              <button key={opt.id} type="button" role="tab" aria-selected={viewMode === opt.id} onClick={() => setViewMode(opt.id)} className={`rounded-[6px] px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors ${viewMode === opt.id ? "bg-[#FDFBF8] text-[#241A14] shadow-[0_1px_3px_rgba(38,27,20,0.1)]" : "text-[#6A5A4E] hover:text-[#241A14]"}`}>
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onToggleSeamGuide(!showSeamGuide)} aria-pressed={showSeamGuide} className={`h-8 rounded-[6px] border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors ${showSeamGuide ? "border-[#895533] bg-[#F5EADC] text-[#6E3F1E]" : "border-[#D8CEC0] bg-[#FDFBF8] text-[#5C4B3F] hover:border-[#BBA793]"}`}>
              显示中缝禁区
            </button>
            <button type="button" onClick={() => onToggleGazeGuide(!showGazeGuide)} aria-pressed={showGazeGuide} className={`h-8 rounded-[6px] border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors ${showGazeGuide ? "border-[#895533] bg-[#F5EADC] text-[#6E3F1E]" : "border-[#D8CEC0] bg-[#FDFBF8] text-[#5C4B3F] hover:border-[#BBA793]"}`}>
              对望辅助线
            </button>
            <div className="inline-flex items-center gap-1 pl-1 border-l border-[#DED5C8]">
              <button type="button" disabled={!canUndo || !onUndo} onClick={onUndo} title="撤销" aria-label="撤销" className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#D8CEC0] bg-[#FDFBF8] text-[#4E3E34] hover:border-[#895533] disabled:opacity-40"><Undo2 className="h-4 w-4" /></button>
              <button type="button" disabled={!canRedo || !onRedo} onClick={onRedo} title="重做" aria-label="重做" className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#D8CEC0] bg-[#FDFBF8] text-[#4E3E34] hover:border-[#895533] disabled:opacity-40"><Redo2 className="h-4 w-4" /></button>
            </div>
          </div>
        </div>

        <div className={isMockup ? "grid grid-cols-1 lg:grid-cols-12 gap-5 items-end rounded-[12px] border border-[#DFD5C8] bg-gradient-to-b from-[#EDE6DC] via-[#E8DFD2] to-[#DDD2C2] p-5 shadow-inner" : "grid grid-cols-1 lg:grid-cols-12 gap-4 items-start"}>
          <figure className={!showVertical ? "hidden" : viewMode === "vertical" ? "lg:col-span-12 mx-auto w-full max-w-[560px] space-y-2" : "lg:col-span-4 space-y-2"}>
            <div role="button" tabIndex={0} onClick={() => openZoomSafe("vertical")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenZoom("vertical"); } }} aria-label="查看或拖拽竖版摆台" className={isMockup ? "group relative mx-auto rounded-[4px] border-[10px] border-[#2C241F] bg-[#EAE2D6] p-1 shadow-[0_18px_36px_rgba(32,20,12,0.34),0_3px_8px_rgba(0,0,0,0.22)] ring-1 ring-[#D9CBB8]/40" : "group relative overflow-hidden rounded-[6px] border border-[#DDD3C6] bg-[#EAE2D6] shadow-[0_8px_24px_rgba(46,34,27,0.08)]"}>
              <canvas ref={verticalCanvasRef} width={1440} height={1800} onPointerDown={(e) => handlePointerDown(e, "vertical")} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} className={`block w-full h-auto touch-none ${onPatchOrder ? "cursor-move" : "cursor-zoom-in"}`} />
              <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-[4px] bg-[#241A14]/72 px-2 py-1 text-[13px] text-[#FDFBF8] opacity-0 transition-opacity group-hover:opacity-100"><Maximize2 className="h-3.5 w-3.5" /><span>放大</span></span>
            </div>
            <figcaption className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[13px]">
              <span className="font-semibold text-[#2A1E17]">竖版摆台（无字无签）</span>
              <span className="tabular-nums text-[#766559]">20 × 25 cm</span>
            </figcaption>
          </figure>

          <figure className={!showCross ? "hidden" : viewMode === "crosspage" ? "lg:col-span-12 space-y-2" : "lg:col-span-8 space-y-2"}>
            <div role="button" tabIndex={0} onClick={() => openZoomSafe("crosspage")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenZoom("crosspage"); } }} aria-label="查看或拖拽横版相册跨页" className={isMockup ? "group relative overflow-hidden rounded-[3px] border border-[#CFC3B2] bg-[#FAF6F0] p-1.5 pb-2.5 shadow-[0_20px_38px_rgba(32,20,12,0.30),0_4px_10px_rgba(0,0,0,0.18)]" : "group relative overflow-hidden rounded-[6px] border border-[#DDD3C6] bg-[#EAE2D6] shadow-[0_8px_24px_rgba(46,34,27,0.08)]"}>
              <div className="relative">
                <canvas ref={crossCanvasRef} width={3200} height={1600} onPointerDown={(e) => handlePointerDown(e, "crosspage")} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} className={`block w-full h-auto touch-none ${onPatchOrder ? "cursor-move" : "cursor-zoom-in"}`} />
                {isMockup && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-[28px] -translate-x-1/2" style={{ background: "linear-gradient(90deg, rgba(20,12,6,0) 0%, rgba(20,12,6,0.20) 46%, rgba(12,6,2,0.34) 50%, rgba(20,12,6,0.18) 54%, rgba(20,12,6,0) 100%)" }} />
                )}
              </div>
              {isMockup && <div aria-hidden="true" className="pointer-events-none mt-1 h-[3px] w-full rounded-b-[2px] bg-gradient-to-r from-[#C8BCAE] via-[#9C8E7E] to-[#C8BCAE]" />}
              <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-[4px] bg-[#241A14]/72 px-2 py-1 text-[13px] text-[#FDFBF8] opacity-0 transition-opacity group-hover:opacity-100"><Maximize2 className="h-3.5 w-3.5" /><span>放大</span></span>
            </div>
            <figcaption className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[13px]">
              <span className="font-semibold text-[#2A1E17]">横版相册跨页（含文案签名）</span>
              <span className="tabular-nums text-[#766559]">60 × 30 cm</span>
            </figcaption>
          </figure>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#E2D9CE] bg-[#FDFBF8] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" disabled={!canLocateGaze} onClick={onOpenEyeModal} className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-[#D4C8BA] bg-[#FAF6F0] px-3 text-[13px] font-medium text-[#34251C] hover:border-[#895533] disabled:opacity-45 whitespace-nowrap">
              <Crosshair className="h-3.5 w-3.5 text-[#895533]" /><span>视线定位</span>
            </button>
            <button type="button" disabled={!canFixGazeWithAi} onClick={onRunAiGazeFix} className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-[#D4C8BA] bg-[#FAF6F0] px-3 text-[13px] font-medium text-[#7A4928] hover:border-[#895533] hover:bg-[#F4ECE1] disabled:opacity-45 whitespace-nowrap">
              <Sparkles className="h-3.5 w-3.5" /><span>{aiBusyLabel || "AI 只修框外视线"}</span>
            </button>
            <span className="text-[13px] text-[#6E5E53]">
              {gazeSummary ? `期望视线：${gazeSummary.pitchLabel}（约 ${Math.abs(gazeSummary.angleDeg)}°）` : onPatchOrder ? "可直接在画布拖拽人物、画框内构图、左墙文案与签名，滚轮缩放。" : "点击「视线定位」标出画中主角双眼中点，核对对望角度。"}
            </span>
          </div>
          {order.eyesIn && (
            <span className="inline-flex items-center gap-1 text-[13px] text-[#4E8B57] whitespace-nowrap"><Eye className="h-3.5 w-3.5" /><span>导出自动隐藏标线</span></span>
          )}
        </div>

        <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] px-4 py-2.5 space-y-1 text-[13px]">
          <p className="text-[#3C2D24] font-medium">
            {order.wall.kind === "custom" && order.wall.customWallUrl ? `自定义空墙（${order.wall.customWallName}）` : `${style.id} ${style.label}`} / {order.peopleKind === "group" ? "合影" : "单人"} / {dirDesc} / {figDesc} / {copyDesc}
          </p>
          {missingSummaryItems.length > 0 && <p className="text-[#9E4F28]">待完善：{missingSummaryItems.join(" · ")}</p>}
        </div>
      </div>
    </div>
  );
}
