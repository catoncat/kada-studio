"use client";

import React, { useLayoutEffect, useState } from "react";
import type { ShiguangCutoutPreviewBg } from "@/data/shiguang-catalog";
import { renderShiguangSceneToCanvas } from "@/lib/shiguang-compositor";
import type { CopyGizmoHandleKind } from "@/lib/shiguang-copy-gizmo";
import { useShiguangStageInteractions, type Hit, type InteractionOptions } from "./useShiguangStageInteractions";

export const STAGES = {
  vertical: { title: "竖版摆台", size: "20 × 25 cm", width: 1440, height: 1800 },
  crosspage: { title: "相册跨页", size: "60 × 30 cm", width: 3200, height: 1600 },
};

type StageCanvasProps = Omit<InteractionOptions, "onHover" | "onActive" | "wallVisible"> & {
  readonly showSeamGuide?: boolean;
  readonly showGazeGuide?: boolean;
  readonly showCopyGizmo?: boolean;
  readonly previewBg?: ShiguangCutoutPreviewBg;
  readonly background?: boolean;
  readonly className: string;
};

export function StageCanvas(props: StageCanvasProps) {
  const {
    canvasRef, order, assets, target, showSeamGuide, showGazeGuide, showCopyGizmo,
    previewBg = "wall", background, className,
  } = props;
  const [hover, setHover] = useState<CopyGizmoHandleKind | null>(null);
  const [active, setActive] = useState<Hit | null>(null);
  const events = useShiguangStageInteractions({ ...props, wallVisible: previewBg === "wall", onHover: setHover, onActive: setActive });
  const stage = STAGES[target];

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const paint = () => {
      renderShiguangSceneToCanvas(canvas, target, order, assets, {
        previewBg,
        showGazeGuide,
        showSeamGuide: previewBg === "wall" && (showSeamGuide || active?.kind === "copy" || active?.kind === "signature"),
        copyGizmo: {
          visible: previewBg === "wall" && Boolean(showCopyGizmo || hover || active?.kind === "copy"),
          hoveredHandle: hover,
          activeHandle: active?.kind === "copy" ? active.handle : null,
        },
      });
    };
    if (!background) return paint();
    // Let the foreground canvas render during a drag, then refresh the project thumbnail before autosave.
    const timer = window.setTimeout(paint, 150);
    return () => window.clearTimeout(timer);
  }, [active, assets, background, canvasRef, hover, order, previewBg, showCopyGizmo, showGazeGuide, showSeamGuide, target]);

  return (
    <canvas
      {...events}
      ref={canvasRef}
      aria-label={stage.title}
      width={stage.width}
      height={stage.height}
      className={`block touch-none ${className}`}
    />
  );
}
