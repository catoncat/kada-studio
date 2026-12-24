"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { MessageSquarePlus, Redo2, Undo2 } from "lucide-react";
import { useShipboxFeedback } from "@/components/shell/ShipboxFeedbackBridge";
import { releaseCanvas } from "@/lib/image-memory";
import { SHIGUANG_PRINT_SIZE } from "@/lib/shiguang-order-actions";
import { renderShiguangSceneToCanvas } from "@/lib/shiguang-compositor";
import { SegmentedPills } from "./ShiguangWarmPrimitives";
import { StageCanvas, STAGES } from "./ShiguangStageCanvas";
import { ShiguangFocusControls } from "./ShiguangFocusControls";
import { PrintZoomControls, usePrintZoom } from "./ShiguangPrintZoom";
import type { FocusTool, StageEditorProps, StageTarget } from "./useShiguangStageInteractions";
import type { ShiguangCutoutPreviewBg, ShiguangEdgeRefine } from "@/data/shiguang-catalog";

export interface FocusEditorProps extends StageEditorProps {
  readonly showSeamGuide: boolean;
  readonly onToggleSeamGuide: (show: boolean) => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onChangeEdgeRefine: (next: ShiguangEdgeRefine, gesture?: symbol) => void;
}

interface FocusProps extends FocusEditorProps {
  readonly target: StageTarget;
  readonly onSwitch: (target: StageTarget) => void;
  readonly initialTool: FocusTool | null;
  readonly onClose: () => void;
}

type Mode = "edit" | "inspect";
const fit = "max-w-full max-h-full w-auto h-auto shadow-[var(--sg-shadow-stage)]";
const action = "inline-flex items-center justify-center gap-1.5 rounded-md h-8 px-2.5 hover:bg-[var(--sg-bg-hover)] disabled:opacity-35 disabled:pointer-events-none";

export function ShiguangFocusDialog(props: FocusProps) {
  const { target, onClose, onSwitch, showSeamGuide, onToggleSeamGuide } = props;
  const feedback = useShipboxFeedback();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("edit");
  const zoom = usePrintZoom(SHIGUANG_PRINT_SIZE[target]);
  const [selection, setSelection] = useState(props.initialTool);
  const [edgeBg, setEdgeBg] = useState<ShiguangCutoutPreviewBg>(props.order.cutoutPreviewBg === "white" ? "white" : "black");
  const { assets, order } = props;
  const layers: FocusTool[] = [];
  if (target === "crosspage" && order.copy.kind !== "none" && assets.copyMaskImg) layers.push("copy");
  if (target === "crosspage" && order.signature.kind !== "none" && assets.signatureImg) layers.push("signature");
  if (assets.mainPhotoImg) layers.push("photo");
  if (order.figureSource !== "none" && assets.cutoutImg) layers.push("figure", "edge");
  const layer = selection && layers.includes(selection) ? selection : layers[0];

  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  const edit = mode === "edit";
  const previewBg = layer === "edge" ? edgeBg : "wall";
  return (
    <dialog
      ref={dialog}
      aria-label="大图精修"
      data-kada-overlay="true"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        if (!edit && (e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col overflow-hidden border-0 bg-[var(--sg-bg-stage)] p-0 text-[13px] text-[var(--sg-text)] open:flex"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--sg-border)] bg-[var(--sg-bg-panel)] px-4 py-2 whitespace-nowrap">
        <SegmentedPills<StageTarget>
          ariaLabel="画幅" value={target}
          onChange={(next) => {
            if (target === next) return;
            onSwitch(next);
            zoom.reset();
            if (layer === "copy" || layer === "signature") setSelection(null);
          }}
          options={[
            { value: "vertical", label: STAGES.vertical.title },
            { value: "crosspage", label: STAGES.crosspage.title },
          ]}
        />
        <span className="hidden text-[var(--sg-text-muted)] lg:inline">{STAGES[target].size}</span>
        <div className="mx-auto flex items-center gap-1">
          {edit ? (
            <>
              <button type="button" className={action} disabled={!props.canUndo} onClick={props.onUndo}><Undo2 className="size-4" />撤销</button>
              <button type="button" className={action} disabled={!props.canRedo} onClick={props.onRedo}><Redo2 className="size-4" />重做</button>
              {target === "crosspage" && previewBg === "wall" && (
                <label className="ml-3 flex cursor-pointer items-center gap-2 border-l border-[var(--sg-border)] pl-4">
                  <input type="checkbox" className="size-4 accent-[var(--sg-accent)]" checked={showSeamGuide} onChange={(e) => onToggleSeamGuide(e.target.checked)} />
                  中缝参考线
                </label>
              )}
            </>
          ) : (
            <PrintZoomControls {...zoom.controls} />
          )}
        </div>
        <SegmentedPills<Mode>
          ariaLabel="操作模式" value={mode} onChange={setMode}
          options={[{ value: "edit", label: "精修" }, { value: "inspect", label: "纯净看图" }]}
        />
        {feedback.enabled && (
          <button type="button" className={action} title="在当前画面圈出问题" onClick={() => feedback.openFeedback("mark")}>
            <MessageSquarePlus className="size-4" />反馈
          </button>
        )}
        <button type="button" onClick={onClose} className="h-9 rounded-md bg-[var(--sg-primary-bg)] px-5 font-medium text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)]">完成</button>
      </header>
      {edit ? (
        <>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2">
            <StageCanvas
              {...props}
              key={target}
              canvasRef={canvasRef}
              onSelectLayer={(next) => {
                if (layer !== "edge" || next !== "figure") setSelection(next);
              }}
              previewBg={previewBg}
              showCopyGizmo={layer === "copy"}
              onRequestMainPhoto={() => { onClose(); props.onRequestMainPhoto(); }}
              className={fit}
            />
          </div>
          {layer && (
            <ShiguangFocusControls {...props} layers={layers} layer={layer} onSelect={setSelection} edgeBg={edgeBg} onEdgeBg={setEdgeBg} />
          )}
        </>
      ) : (
        <PrintPreview key={target} {...props} zoom={zoom} />
      )}
    </dialog>
  );
}

function PrintPreview({ order, assets, target, zoom: { viewportRef, pannable, style } }: Pick<FocusProps, "order" | "assets" | "target"> & {
  readonly zoom: ReturnType<typeof usePrintZoom>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = SHIGUANG_PRINT_SIZE[target];

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    Object.assign(el, size);
    return () => releaseCanvas(el);
  }, [size]);

  useLayoutEffect(() => {
    if (canvas.current) renderShiguangSceneToCanvas(canvas.current, target, order, assets);
  }, [order, assets, target]);

  return (
    <div
      ref={viewportRef}
      className={`flex min-h-0 flex-1 touch-none items-center justify-center overflow-clip select-none ${pannable ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <canvas
        ref={canvas} aria-label={`${STAGES[target].title}成片`}
        className="block max-w-none shrink-0 shadow-[var(--sg-shadow-stage)]"
        style={style}
      />
    </div>
  );
}
