"use client";

import React from "react";
import { Maximize2 } from "lucide-react";
import type { ShiguangOrderState } from "@/data/shiguang-catalog";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import type { CopyGizmoHandleKind } from "@/lib/shiguang-copy-gizmo";
import { useShiguangStageInteractions } from "./useShiguangStageInteractions";

export interface ShiguangDualStageProps {
  readonly verticalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly order: ShiguangOrderState;
  readonly assets?: ResolvedShiguangAssets;
  readonly onPatchOrder?: (patch: Partial<ShiguangOrderState>) => void;
  readonly onOpenZoom: (target: "vertical" | "crosspage") => void;
  readonly onRequestMainPhoto?: () => void;
  readonly onDropMainFile?: (file: File) => void;
  readonly onDragSeamActive?: (active: boolean) => void;
  readonly onCopyGizmoStateChange?: (state: {
    readonly hoveredHandle: CopyGizmoHandleKind | null;
    readonly activeHandle: CopyGizmoHandleKind | null;
  }) => void;
}

const STAGE_VARS_STYLE = {
  containerType: "size",
} as React.CSSProperties;

const INNER_STAGE_STYLE = {
  "--stage-photo-h": "clamp(180px, min(calc(100cqh - 36px), calc((100cqw - 16px) / 2.8)), 1040px)",
} as React.CSSProperties;

export function ShiguangDualStage(props: ShiguangDualStageProps) {
  const { verticalCanvasRef, crossCanvasRef, onOpenZoom, onDropMainFile } = props;
  const {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleCrossPointerLeave,
    handleCrossDoubleClick,
    openZoomSafe,
  } = useShiguangStageInteractions(props);

  return (
    <div
      style={STAGE_VARS_STYLE}
      onDragOver={(e) => {
        if (onDropMainFile && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (!onDropMainFile) return;
        const f = e.dataTransfer.files?.[0];
        if (f && f.type.startsWith("image/")) {
          e.preventDefault();
          onDropMainFile(f);
        }
      }}
      className="flex flex-1 min-h-0 min-w-0 items-center justify-center overflow-hidden bg-[var(--sg-bg-stage)] px-4 py-3 text-[var(--sg-text)]"
    >
      <div style={INNER_STAGE_STYLE} className="flex items-start justify-center gap-3.5">
        <figure
          style={{ width: "calc(var(--stage-photo-h) * 0.8)" }}
          className="shrink-0 space-y-2"
        >
          <div
            role="button"
            tabIndex={0}
            style={{ height: "var(--stage-photo-h)" }}
            onClick={() => openZoomSafe("vertical")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenZoom("vertical");
              }
            }}
            aria-label="竖版摆台成片预览"
            className="group relative w-full overflow-hidden rounded-[4px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)] shadow-[var(--sg-shadow-stage)]"
          >
            <canvas
              ref={verticalCanvasRef}
              width={1440}
              height={1800}
              onPointerDown={(e) => handlePointerDown(e, "vertical")}
              onPointerMove={(e) => handlePointerMove(e, "vertical")}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenZoom("vertical");
              }}
              aria-label="放大查看竖版摆台"
              className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-[5px] bg-black/75 px-2.5 py-1 text-[12.5px] text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>放大</span>
            </button>
          </div>
          <figcaption className="flex items-center justify-between px-0.5 text-[13px]">
            <span className="font-medium text-[var(--sg-text)]">竖版摆台</span>
            <span className="tabular-nums text-[var(--sg-text-muted)]">20 × 25 cm</span>
          </figcaption>
        </figure>

        <figure
          style={{ width: "calc(var(--stage-photo-h) * 2)" }}
          className="shrink-0 space-y-2"
        >
          <div
            role="button"
            tabIndex={0}
            style={{ height: "var(--stage-photo-h)" }}
            onClick={() => openZoomSafe("crosspage")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenZoom("crosspage");
              }
            }}
            aria-label="相册跨页成片预览"
            className="group relative w-full overflow-hidden rounded-[4px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)] shadow-[var(--sg-shadow-stage)]"
          >
            <canvas
              ref={crossCanvasRef}
              width={3200}
              height={1600}
              onPointerDown={(e) => handlePointerDown(e, "crosspage")}
              onPointerMove={(e) => handlePointerMove(e, "crosspage")}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handleCrossPointerLeave}
              onDoubleClick={handleCrossDoubleClick}
              className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenZoom("crosspage");
              }}
              aria-label="放大查看相册跨页"
              className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-[5px] bg-black/75 px-2.5 py-1 text-[12.5px] text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>放大</span>
            </button>
          </div>
          <figcaption className="flex items-center justify-between px-0.5 text-[13px]">
            <span className="font-medium text-[var(--sg-text)]">相册跨页</span>
            <span className="tabular-nums text-[var(--sg-text-muted)]">60 × 30 cm</span>
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
