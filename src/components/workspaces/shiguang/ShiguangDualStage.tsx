"use client";

import React, { useRef, useState } from "react";
import { Loader2, Maximize2 } from "lucide-react";
import type { ShiguangWizardStepId } from "@/data/shiguang-catalog";
import { StageCanvas, STAGES } from "./ShiguangStageCanvas";
import { ShiguangFocusDialog, type FocusEditorProps } from "./ShiguangFocusDialog";
import { ShiguangCopyTextEditor } from "./ShiguangCopyTextEditor";
import { useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";
import type { StageLayer, StageTarget } from "./useShiguangStageInteractions";

interface ShiguangDualStageProps extends FocusEditorProps {
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly stepId: ShiguangWizardStepId;
  readonly showGazeGuide: boolean;
  readonly onDropMainFile: (file: File) => void;
  /** 自动出片的单子：点画面里的东西，就打开它的调整面板。 */
  readonly onSelectStep?: (step: ShiguangWizardStepId) => void;
  readonly busyLabel?: string;
}

const STEP_OF_LAYER: Readonly<Record<StageLayer, ShiguangWizardStepId>> = {
  photo: "photo", figure: "figure", copy: "wall-copy", signature: "signature-mount",
};

export function ShiguangDualStage({
  crossCanvasRef, stepId, onDropMainFile, showGazeGuide, onSelectStep, busyLabel, ...editor
}: ShiguangDualStageProps) {
  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [focus, setFocus] = useState<StageTarget | null>(null);
  const [copyEdit, setCopyEdit] = useState<{ readonly xNorm: number; readonly yNorm: number } | null>(null);
  const copyEditReady =
    stepId === "wall-copy" &&
    editor.order.copy.kind === "stock" &&
    (editor.order.mount.copyPlacement ?? "left-wall") !== "vertical";
  const stageDrop = useShiguangPhotoDrop(onDropMainFile);
  const figureTool = editor.order.cutoutPreviewBg === "wall" ? "figure" : "edge";
  const initialTool = stepId === "figure" ? figureTool
    : stepId === "gaze-shadow" ? "figure"
    : stepId === "signature-mount" ? "signature" : null;
  const height = "clamp(180px, min(calc(100cqh - 36px), calc((100cqw - 16px) / 2.8)), 1040px)";

  return (
    <div
      style={{ containerType: "size" }}
      data-drop-active={stageDrop.isDragOver ? "true" : undefined}
      {...stageDrop.dropHandlers}
      className={[
        "flex flex-1 min-h-0 min-w-0 items-center justify-center gap-3.5 overflow-hidden bg-[var(--sg-bg-stage)] px-4 py-3 text-[var(--sg-text)] transition-shadow",
        stageDrop.isDragOver ? "ring-2 ring-inset ring-[var(--sg-accent)]" : "",
      ].join(" ")}
    >
      {(["vertical", "crosspage"] as const).map((target) => {
        const stage = STAGES[target];
        return (
          <figure key={target} style={{ width: `calc(${height} * ${stage.width / stage.height})` }} className="shrink-0 space-y-2">
            <div style={{ height }} className="relative w-full overflow-hidden rounded-[4px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)] shadow-[var(--sg-shadow-stage)]">
              <StageCanvas
                {...editor}
                target={target}
                canvasRef={target === "vertical" ? verticalCanvasRef : crossCanvasRef}
                onOpenFocus={setFocus}
                onSelectLayer={onSelectStep && ((layer) => onSelectStep(STEP_OF_LAYER[layer]))}
                onSelectWall={onSelectStep && (() => onSelectStep("wall-copy"))}
                showSeamGuide={stepId === "signature-mount" && editor.showSeamGuide}
                showGazeGuide={stepId === "gaze-shadow" && showGazeGuide}
                showCopyGizmo={stepId === "wall-copy" || stepId === "signature-mount"}
                previewBg={stepId === "figure" ? editor.order.cutoutPreviewBg : "wall"}
                background={focus !== null}
                onEditCopy={target === "crosspage" && copyEditReady ? setCopyEdit : undefined}
                className="h-full w-full"
              />
              {target === "crosspage" && copyEdit && copyEditReady && (
                <ShiguangCopyTextEditor
                  order={editor.order}
                  assets={editor.assets}
                  initialPoint={copyEdit}
                  onPatchOrder={editor.onPatchOrder}
                  onClose={() => setCopyEdit(null)}
                />
              )}
              {busyLabel && (
                <span className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-1.5 rounded-md bg-black/65 px-2.5 py-1 text-[13px] text-white">
                  <Loader2 className="size-3.5 animate-spin" />{busyLabel}
                </span>
              )}
              <button
                type="button"
                onClick={() => setFocus(target)}
                aria-label={`放大精修${stage.title}`}
                className="absolute right-2 top-2 inline-flex h-7 items-center gap-1.5 rounded-md bg-black/65 px-2.5 text-[13px] text-white shadow-sm hover:bg-black/85"
              >
                <Maximize2 className="size-3.5" />放大精修
              </button>
            </div>
            <figcaption className="flex items-center justify-between px-0.5 text-[13px]">
              <span className="font-medium">{stage.title}</span>
              <span className="tabular-nums text-[var(--sg-text-muted)]">{stage.size}</span>
            </figcaption>
          </figure>
        );
      })}
      {focus && (
        <ShiguangFocusDialog
          {...editor}
          initialTool={initialTool}
          target={focus}
          onSwitch={setFocus}
          onClose={() => setFocus(null)}
        />
      )}
    </div>
  );
}
