"use client";

import React, { useRef, useState } from "react";
import { Loader2, Maximize2 } from "lucide-react";
import type { ShiguangWizardStepId } from "@/data/shiguang-catalog";
import { StageCanvas, STAGES } from "./ShiguangStageCanvas";
import { ShiguangFocusDialog, type FocusEditorProps } from "./ShiguangFocusDialog";
import { ShiguangCopyTextEditor } from "./ShiguangCopyTextEditor";
import type { ShiguangRefineSection } from "./ShiguangStepControlsTypes";
import { useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";
import type { StageLayer, StageTarget } from "./useShiguangStageInteractions";

interface ShiguangDualStageProps extends FocusEditorProps {
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly stepId: ShiguangWizardStepId;
  readonly showGazeGuide: boolean;
  readonly onDropMainFile: (file: File) => void;
  readonly onSelectStep?: (step: ShiguangWizardStepId) => void;
  readonly onFocusObject?: (section: ShiguangRefineSection) => void;
  readonly busyLabel?: string;
}

const SECTION_OF_LAYER: Readonly<Record<StageLayer, ShiguangRefineSection>> = {
  photo: "photo",
  figure: "figure",
  copy: "wall-copy",
  signature: "signature-mount",
};

export function ShiguangDualStage({
  crossCanvasRef,
  stepId,
  onDropMainFile,
  showGazeGuide,
  onSelectStep,
  onFocusObject,
  busyLabel,
  ...editor
}: ShiguangDualStageProps) {
  const verticalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [focus, setFocus] = useState<StageTarget | null>(null);
  const [mobileTarget, setMobileTarget] = useState<StageTarget>("crosspage");
  const [copyEdit, setCopyEdit] = useState<{ readonly xNorm: number; readonly yNorm: number } | null>(null);

  const copyEditReady =
    stepId === "wall-copy" &&
    editor.order.copy.kind === "stock" &&
    (editor.order.mount.copyPlacement ?? "left-wall") !== "vertical";
  const stageDrop = useShiguangPhotoDrop(onDropMainFile);
  const figureTool = editor.order.cutoutPreviewBg === "wall" ? "figure" : "edge";
  const initialTool =
    stepId === "figure" ? figureTool
      : stepId === "gaze-shadow" ? "figure"
        : stepId === "signature-mount" ? "signature" : null;
  const desktopHeight = "clamp(180px, min(calc(100cqh - 36px), calc((100cqw - 16px) / 2.8)), 1040px)";

  const handleSelectLayer = onFocusObject || onSelectStep
    ? (layer: StageLayer) => {
        const section = SECTION_OF_LAYER[layer];
        onFocusObject?.(section);
        onSelectStep?.(section);
      }
    : undefined;
  const handleSelectWall = onFocusObject || onSelectStep
    ? () => {
        onFocusObject?.("wall-copy");
        onSelectStep?.("wall-copy");
      }
    : undefined;

  const visibleBusyLabel = busyLabel
    ? editor.order.cutoutDataUrl
      ? `正在预览当前版 · ${busyLabel}`
      : busyLabel
    : "";

  return (
    <div
      data-drop-active={stageDrop.isDragOver ? "true" : undefined}
      {...stageDrop.dropHandlers}
      className={[
        "flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--sg-bg-stage)] text-[var(--sg-text)] transition-shadow",
        stageDrop.isDragOver ? "ring-2 ring-inset ring-[var(--sg-accent)]" : "",
      ].join(" ")}
    >
      <div className="flex lg:hidden shrink-0 items-center justify-center border-b border-[var(--sg-border)] bg-[var(--sg-bg-topbar)] px-3 py-2">
        <div
          role="group"
          aria-label="画布切换"
          className="inline-flex items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-0.5"
        >
          {(["vertical", "crosspage"] as const).map((target) => {
            const active = mobileTarget === target;
            return (
              <button
                key={target}
                type="button"
                aria-pressed={active}
                onClick={() => setMobileTarget(target)}
                className={[
                  "h-7 rounded-[5px] border px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors",
                  active
                    ? "border-[var(--sg-step-active-border)] bg-[var(--sg-step-active-bg)] text-[var(--sg-step-active-fg)]"
                    : "border-transparent text-[var(--sg-text-secondary)] hover:text-[var(--sg-text)]",
                ].join(" ")}
              >
                {target === "vertical" ? "竖版摆台" : "横版跨页"}
              </button>
            );
          })}
        </div>
      </div>

      <div
        style={{ containerType: "size" }}
        className="flex flex-1 min-h-0 min-w-0 items-center justify-center gap-3.5 overflow-hidden px-3 py-3 pb-16 md:pb-3 lg:px-4"
      >
        {(["vertical", "crosspage"] as const).map((target) => {
          const stage = STAGES[target];
          const ratio = stage.width / stage.height;
          const isMobileActive = mobileTarget === target;
          const mobileHeight = `clamp(140px, min(calc(100cqh - 36px), calc((100cqw - 8px) / ${ratio})), 760px)`;
          const frameVars = {
            "--sg-mh": mobileHeight,
            "--sg-mw": `calc(${mobileHeight} * ${ratio})`,
            "--sg-dh": desktopHeight,
            "--sg-dw": `calc(${desktopHeight} * ${ratio})`,
          } as React.CSSProperties;

          return (
            <figure
              key={target}
              style={frameVars}
              className={[
                "space-y-2 shrink-0 w-[var(--sg-mw)] lg:w-[var(--sg-dw)] lg:block",
                isMobileActive ? "block" : "hidden",
              ].join(" ")}
            >
              <div className="relative h-[var(--sg-mh)] w-full overflow-hidden rounded-[4px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)] shadow-[var(--sg-shadow-stage)] lg:h-[var(--sg-dh)]">
                <StageCanvas
                  {...editor}
                  target={target}
                  canvasRef={target === "vertical" ? verticalCanvasRef : crossCanvasRef}
                  onOpenFocus={setFocus}
                  onSelectLayer={handleSelectLayer}
                  onSelectWall={handleSelectWall}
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
                {visibleBusyLabel && (
                  <span className="pointer-events-none absolute bottom-2 right-2 inline-flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-md bg-black/70 px-2.5 py-1 text-[12.5px] text-white">
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                    <span className="truncate">{visibleBusyLabel}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setFocus(target)}
                  aria-label={`放大精修${stage.title}`}
                  className="absolute right-2 top-2 inline-flex h-7 items-center gap-1.5 rounded-md bg-black/65 px-2.5 text-[12.5px] text-white shadow-sm hover:bg-black/85"
                >
                  <Maximize2 className="size-3.5" />
                  <span>放大精修</span>
                </button>
              </div>
              <figcaption className="flex items-center justify-between px-0.5 text-[13px]">
                <span className="font-medium">{stage.title}</span>
                <span className="tabular-nums text-[var(--sg-text-muted)]">{stage.size}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>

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
