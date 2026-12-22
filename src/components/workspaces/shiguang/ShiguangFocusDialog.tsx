"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { releaseCanvas } from "@/lib/image-memory";
import { SHIGUANG_PRINT_SIZE } from "@/lib/shiguang-order-actions";
import { renderShiguangSceneToCanvas } from "@/lib/shiguang-compositor";
import { SegmentedPills } from "./ShiguangWarmPrimitives";
import { StageCanvas, STAGES } from "./ShiguangStageCanvas";
import { ShiguangFocusControls } from "./ShiguangFocusControls";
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

type Zoom = "fit" | "100" | "200";
type Mode = "edit" | "inspect";
const fit = "max-w-full max-h-full w-auto h-auto shadow-[var(--sg-shadow-stage)]";
const action = "inline-flex items-center justify-center gap-1.5 rounded-md h-8 px-2.5 hover:bg-[var(--sg-bg-hover)] disabled:opacity-35 disabled:pointer-events-none";

export function ShiguangFocusDialog(props: FocusProps) {
  const { target, onClose, onSwitch, showSeamGuide, onToggleSeamGuide } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("edit");
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [selection, setSelection] = useState(props.initialTool);
  const [edgeBg, setEdgeBg] = useState<ShiguangCutoutPreviewBg>(props.order.cutoutPreviewBg === "white" ? "white" : "black");
  const centerRef = useRef({ x: 0.5, y: 0.5 });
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
            centerRef.current = { x: 0.5, y: 0.5 };
            if (layer === "copy" || layer === "signature") setSelection(null);
            setZoom("fit");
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
            <SegmentedPills<Zoom>
              columns={3} ariaLabel="查看比例" value={zoom} onChange={setZoom}
              options={[{ value: "fit", label: "适应窗口" }, { value: "100", label: "100%" }, { value: "200", label: "200%" }]}
            />
          )}
        </div>
        <SegmentedPills<Mode>
          ariaLabel="操作模式" value={mode} onChange={setMode}
          options={[{ value: "edit", label: "精修" }, { value: "inspect", label: "纯净看图" }]}
        />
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
        <PrintPreview key={target} {...props} centerRef={centerRef} zoom={zoom} onZoom={setZoom} />
      )}
    </dialog>
  );
}

function PrintPreview({ order, assets, target, zoom, onZoom, centerRef }: Pick<FocusProps, "order" | "assets" | "target"> & {
  readonly centerRef: React.RefObject<{ x: number; y: number }>;
  readonly zoom: Zoom;
  readonly onZoom: (zoom: Zoom) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const size = SHIGUANG_PRINT_SIZE[target];
  const fitted = zoom === "fit";

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    Object.assign(el, size);
    return () => releaseCanvas(el);
  }, [size]);

  useLayoutEffect(() => {
    if (canvas.current) renderShiguangSceneToCanvas(canvas.current, target, order, assets);
  }, [order, assets, target]);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || zoom === "fit") return;
    el.scrollLeft = centerRef.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = centerRef.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [centerRef, zoom]);

  return (
    <div
      ref={viewport}
      className={`min-h-0 flex-1 overscroll-contain ${fitted ? "flex items-center justify-center p-2" : "overflow-auto touch-none cursor-grab active:cursor-grabbing"}`}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (!fitted) centerRef.current = {
          x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
          y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
        };
      }}
      onPointerDown={(e) => {
        if (fitted || e.button !== 0 || !e.isPrimary) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onDoubleClick={() => { if (!fitted) onZoom("fit"); }}
    >
      <canvas
        ref={canvas} aria-label={`${STAGES[target].title}成片`}
        className={fitted ? `${fit} cursor-zoom-in` : "block max-w-none"}
        style={fitted ? undefined : { width: size.width * Number(zoom) / 100, height: size.height * Number(zoom) / 100 }}
        onClick={(e) => {
          if (!fitted) return;
          const rect = e.currentTarget.getBoundingClientRect();
          centerRef.current = { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
          onZoom("100");
        }}
      />
    </div>
  );
}
