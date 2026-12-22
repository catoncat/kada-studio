"use client";

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import type { NormalizedPoint, ShiguangOrderState } from "@/data/shiguang-catalog";
import {
  computeSceneGeometry,
  mapCanvasPointToMainPhoto,
  mapMainPhotoPointToCanvas,
  renderShiguangSceneToCanvas,
  type ResolvedShiguangAssets,
} from "@/lib/shiguang-compositor";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import { ShiguangLassoModal } from "./ShiguangLassoModal";

export function ShiguangCanvasModals({
  modal,
  order,
  assets,
  gazeSummary,
  onClose,
  onUpdateEyes,
  onApplyLassoPoints,
  onApplyMaskedCutout,
}: {
  readonly modal:
    | { readonly kind: "eye" }
    | { readonly kind: "lasso"; readonly sourceUrl: string; readonly sourceTitle: string };
  readonly order: ShiguangOrderState;
  readonly assets: ResolvedShiguangAssets;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly onClose: () => void;
  readonly onUpdateEyes: (eyesIn: NormalizedPoint | null, eyesOut: NormalizedPoint | null) => void;
  readonly onApplyLassoPoints: (sourceUrl: string, points: readonly NormalizedPoint[]) => Promise<void>;
  readonly onApplyMaskedCutout?: (cutoutDataUrl: string, label: string) => Promise<void>;
}) {
  const eyeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingHandleRef = useRef<"in" | "out" | null>(null);
  const [cursorStyle, setCursorStyle] = useState<"crosshair" | "grab" | "grabbing">("crosshair");

  useEffect(() => {
    if (modal.kind !== "eye" || !eyeCanvasRef.current) return;
    renderShiguangSceneToCanvas(eyeCanvasRef.current, "vertical", order, assets, {
      showGazeGuide: true,
    });
  }, [modal.kind, order, assets]);

  if (modal.kind === "lasso") {
    return (
      <ShiguangLassoModal
        key={modal.sourceUrl}
        sourceUrl={modal.sourceUrl}
        sourceTitle={modal.sourceTitle}
        onClose={onClose}
        onApplyLassoPoints={onApplyLassoPoints}
        onApplyMaskedCutout={onApplyMaskedCutout}
      />
    );
  }

  const getCanvasCoords = (clientX: number, clientY: number) => {
    const c = eyeCanvasRef.current;
    if (!c) return null;
    const rect = c.getBoundingClientRect();
    const px = ((clientX - rect.left) * c.width) / Math.max(1, rect.width);
    const py = ((clientY - rect.top) * c.height) / Math.max(1, rect.height);
    return { c, px, py };
  };

  const hitTestHandle = (px: number, py: number, g: ReturnType<typeof computeSceneGeometry>): "in" | "out" | null => {
    const hitR = 32;
    if (order.eyesOut && g.figW > 0 && g.figH > 0) {
      const uOut = order.placement.mirror ? 1 - order.eyesOut.u : order.eyesOut.u;
      const outX = g.figX + uOut * g.figW;
      const outY = g.figY + order.eyesOut.v * g.figH;
      if (Math.hypot(px - outX, py - outY) <= hitR) return "out";
    }
    if (order.eyesIn) {
      const ptIn = mapMainPhotoPointToCanvas(order, assets, g, order.eyesIn);
      if (Math.hypot(px - ptIn.x, py - ptIn.y) <= hitR) return "in";
    }
    return null;
  };

  const applyEyeCoord = (target: "in" | "out", px: number, py: number, g: ReturnType<typeof computeSceneGeometry>) => {
    if (target === "in") {
      onUpdateEyes(mapCanvasPointToMainPhoto(order, assets, g, px, py), order.eyesOut);
    } else if (g.figW > 0 && g.figH > 0) {
      const rawU = (px - g.figX) / Math.max(1, g.figW);
      const u = order.placement.mirror ? 1 - rawU : rawU;
      const v = (py - g.figY) / Math.max(1, g.figH);
      onUpdateEyes(order.eyesIn, { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) });
    }
  };

  const handleEyePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getCanvasCoords(e.clientX, e.clientY);
    if (!info) return;
    const { c, px, py } = info;
    const g = computeSceneGeometry(c.width, c.height, order, assets);

    const handle = hitTestHandle(px, py, g);
    if (handle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingHandleRef.current = handle;
      setCursorStyle("grabbing");
      return;
    }

    if (px >= g.photoX && px <= g.photoX + g.photoW && py >= g.photoY && py <= g.photoY + g.photoH) {
      applyEyeCoord("in", px, py, g);
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingHandleRef.current = "in";
      setCursorStyle("grabbing");
      return;
    }

    if (
      g.figW > 0 &&
      g.figH > 0 &&
      px >= g.figX &&
      px <= g.figX + g.figW &&
      py >= g.figY &&
      py <= g.figY + g.figH
    ) {
      if (!order.eyesIn) {
        toast.warning("请先点击左侧画框内指定主角的双眼中点，再点框外人物眼睛");
        return;
      }
      applyEyeCoord("out", px, py, g);
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingHandleRef.current = "out";
      setCursorStyle("grabbing");
      return;
    }

    toast.info("请点击或拖拽画框内主角的暖金锚点，或右侧框外人物的青蓝锚点");
  };

  const handleEyePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getCanvasCoords(e.clientX, e.clientY);
    if (!info) return;
    const { c, px, py } = info;
    const g = computeSceneGeometry(c.width, c.height, order, assets);

    if (draggingHandleRef.current) {
      applyEyeCoord(draggingHandleRef.current, px, py, g);
      return;
    }

    const over = hitTestHandle(px, py, g);
    setCursorStyle(over ? "grab" : "crosshair");
  };

  const handleEyePointerUp = () => {
    draggingHandleRef.current = null;
    setCursorStyle("crosshair");
  };

  return (
    <div className="flex max-h-[90vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[var(--sg-border)] px-6 py-4">
        <div>
          <h3 className="text-[18px] font-semibold text-[var(--sg-text)]">视线对望定位</h3>
          <p className="text-[13px] text-[var(--sg-text-muted)]">
            点击或直接拖拽锚点微调：暖金点为框内主角眼中点，青蓝点为框外人物眼睛。导出成片不含标线。
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded-[6px] p-1.5 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]" aria-label="关闭">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center overflow-auto bg-[var(--sg-bg-stage)] p-5">
        <canvas
          ref={eyeCanvasRef}
          width={1440}
          height={1800}
          onPointerDown={handleEyePointerDown}
          onPointerMove={handleEyePointerMove}
          onPointerUp={handleEyePointerUp}
          onPointerCancel={handleEyePointerUp}
          style={{ cursor: cursorStyle }}
          className="max-h-[60vh] w-auto rounded-[6px] border border-[var(--sg-border-strong)] shadow-md touch-none"
        />
        {gazeSummary && (
          <p className="mt-3 text-[13px] text-[var(--sg-text-secondary)]">
            期望视线：{gazeSummary.pitchLabel}（夹角约 {Math.abs(gazeSummary.angleDeg)}°）
          </p>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-[var(--sg-border)] px-6 py-3.5 bg-[var(--sg-bg-panel)]">
        <button
          type="button"
          onClick={() => onUpdateEyes(null, null)}
          className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3.5 text-[13px] text-[var(--sg-text-secondary)] hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>清除重标</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-9 items-center rounded-[6px] bg-[var(--sg-primary-bg)] px-5 text-[13.5px] font-medium text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)]"
        >
          完成定位
        </button>
      </div>
    </div>
  );
}
