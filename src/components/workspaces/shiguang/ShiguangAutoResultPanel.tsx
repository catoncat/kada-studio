"use client";
/* eslint-disable @next/next/no-img-element */

import React from "react";
import { AlertTriangle, ArrowLeftRight, Download, RotateCcw } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import { SHIGUANG_SCENES, isShiguangSceneId, type ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { lookPatch, planLooks, type ShiguangLook } from "@/lib/shiguang-auto-plan";
import { prefetchSignatureFont } from "@/lib/shiguang-typography";
import { ShiguangAutoTimeline } from "./ShiguangAutoTimeline";
import type { ShiguangAutoActivity } from "./useShiguangAutoCompose";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangFigureTextEditBox } from "./ShiguangFigureTextEditBox";
import { ShiguangWallToneControls } from "./ShiguangWallToneControls";
import { CompactSlider } from "./ShiguangWarmPrimitives";

export interface ShiguangAutoActions {
  readonly library: ShiguangWallLibrary;
  readonly runLabel: string | undefined;
  readonly activity: ShiguangAutoActivity | undefined;
  /** 照片类型改过之后，让 AI 按新类型重新配一次。 */
  readonly onRunAgent: (order: ShiguangOrderState) => void;
  readonly onRunFigure: () => void;
  /** 框内外照片放反了：对调后重新出片。 */
  readonly onSwapPhotos: () => void;
  readonly onNextOrder: () => void;
}

const smallButton =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] disabled:opacity-45";

function isCurrentLook(order: ShiguangOrderState, look: ShiguangLook): boolean {
  return order.wall.kind === "builtin" && order.wall.styleId === look.wallId &&
    order.copy.kind === "stock" && order.copy.copyNo === look.copyNo;
}

function LookCard({ look, active, onSelect }: {
  readonly look: ShiguangLook;
  readonly active: boolean;
  readonly onSelect: () => void;
}) {
  const style = getShiguangStyleById(look.wallId);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={[
        "flex w-full items-center gap-2.5 rounded-[7px] border p-1.5 text-left transition-colors",
        active
          ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)]"
          : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)]",
      ].join(" ")}
    >
      <span className="relative isolate block h-11 w-[88px] shrink-0 overflow-hidden rounded-[4px]">
        <img src={style.thumbUrl} alt="" className="h-full w-full object-cover" />
        {look.wallTone?.tintHex && (
          <span className="absolute inset-0 mix-blend-color" style={{ backgroundColor: look.wallTone.tintHex, opacity: 0.88 }} />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-[var(--sg-text)]">{style.label}</span>
        <span className="block truncate text-[12.5px] text-[var(--sg-text-muted)]">{getShiguangCopyByNo(look.copyNo).label.replace(/（.*）$/, "")}</span>
      </span>
    </button>
  );
}

/** 自动出片的成片面板：换一套、改名字、调背景和人物，然后导出。 */
export function ShiguangAutoResultPanel(props: ShiguangStepControlsProps & { readonly auto: ShiguangAutoActions }) {
  const { order, auto, onPatchOrder } = props;
  const plan = order.auto;
  if (!plan) return null;
  const { runLabel, library } = auto;
  const busy = Boolean(runLabel || props.aiBusyLabel);
  const unconfirmed = props.unconfirmedFigure !== undefined;
  const blocked = props.preflightItems.find((item) => item.status === "block" && item.id !== "figure");
  const signature = order.signature.kind === "font" ? order.signature : null;

  const changeScene = (value: string) => {
    if (!isShiguangSceneId(value)) return;
    const read = plan.read
      ? { ...plan.read, scene: value }
      : { scene: value, age: "young_adult" as const, female: true, isGroup: order.peopleKind === "group", hasBaby: false };
    const looks = planLooks(library, read, plan.clothing);
    const trace = { figures: [], ...plan.trace, saw: undefined, compared: undefined };
    const patch = { ...lookPatch(looks[0]), auto: { ...plan, read, looks, trace } };
    onPatchOrder(patch);
    auto.onRunAgent({ ...order, ...patch });
  };

  return (
    <div className="flex flex-col gap-5">
      <ShiguangAutoTimeline key={order.projectId} plan={plan} activity={auto.activity} />

      <div role="status" className="space-y-2 text-[13px] empty:hidden">
        {plan.figureNote && !auto.activity?.figure && (
          <p className="flex items-start gap-2 text-[var(--sg-warn-text)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{plan.figureNote}</span>
          </p>
        )}
        {unconfirmed ? (
          <button type="button" onClick={() => props.onSelectStep("figure")} className={`${smallButton} w-full`}>核对人物结果</button>
        ) : (
          !order.cutoutDataUrl && order.figureSource !== "none" && !busy && (
            <button type="button" onClick={auto.onRunFigure} className={`${smallButton} w-full`}>生成框外人物</button>
          )
        )}
      </div>

      <div className="space-y-3">
        <div>
          <label htmlFor="sg-auto-order-no" className="mb-1.5 block text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
            顾客编号 / 单号
          </label>
          <input
            id="sg-auto-order-no"
            type="text"
            maxLength={40}
            value={order.orderNo}
            placeholder="用于制作记录分组区分"
            onChange={(e) => onPatchOrder({ orderNo: e.target.value })}
            className={INPUT_FIELD}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[12.5px]">
            <label htmlFor="sg-auto-name" className="font-medium text-[var(--sg-text-secondary)]">顾客姓名</label>
            {signature && (
              <button type="button" onClick={props.onOpenSigPresetsModal} className="text-[var(--sg-accent-text)] hover:underline">换字体</button>
            )}
          </div>
          <input
            id="sg-auto-name"
            type="text"
            maxLength={12}
            value={order.customerName}
            onFocus={() => {
              if (signature) prefetchSignatureFont(signature.fontId);
            }}
            onChange={(e) => {
              onPatchOrder({ customerName: e.target.value });
              if (signature) {
                props.onUpdateFontSignature(e.target.value, signature.fontId, signature.presetId, signature.followCopyInk, signature.inkHex);
              }
            }}
            className={INPUT_FIELD}
          />
        </div>
      </div>

      <div className="space-y-2">
        <span className={SECTION_LABEL}>换一套</span>
        {plan.looks.map((look) => (
          <LookCard
            key={`${look.wallId}-${look.copyNo}`}
            look={look}
            active={isCurrentLook(order, look)}
            onSelect={() => onPatchOrder(lookPatch(look))}
          />
        ))}
        <label className="flex items-center gap-2 pt-1 text-[12.5px] text-[var(--sg-text-secondary)]">
          <span className="shrink-0">照片类型</span>
          <select
            aria-label="照片类型"
            value={plan.read?.scene ?? ""}
            onChange={(e) => changeScene(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] px-2 text-[13px] text-[var(--sg-text)] focus:border-[var(--sg-accent)] focus:outline-none"
          >
            {!plan.read && <option value="" disabled>选照片类型</option>}
            {SHIGUANG_SCENES.map((scene) => <option key={scene.id} value={scene.id}>{scene.label}</option>)}
          </select>
        </label>
      </div>

      <ShiguangWallToneControls order={order} onPatchOrder={onPatchOrder} />

      {order.cutoutDataUrl && order.figureSource !== "none" && (
        <div className="space-y-2.5">
          <CompactSlider
            label="人物大小"
            value={order.placement.heightPct}
            min={25}
            max={85}
            step={0.5}
            unit="%"
            onChange={(heightPct) => onPatchOrder({ placement: { ...order.placement, heightPct } })}
          />
          {!unconfirmed && (
            <>
              <ShiguangFigureTextEditBox
                compact
                disabled={busy}
                busy={Boolean(props.aiBusyLabel?.includes("微调"))}
                onSubmit={props.onRunAiTextEdit}
              />
              <button type="button" disabled={busy} onClick={auto.onRunFigure} className={`${smallButton} w-full`}>
                <RotateCcw className="h-3.5 w-3.5" />
                重新生成人物
              </button>
            </>
          )}
        </div>
      )}

      <button type="button" disabled={busy} onClick={auto.onSwapPhotos} className={`${smallButton} w-full`}>
        <ArrowLeftRight className="h-3.5 w-3.5" />
        对调照片并重做
      </button>

      {blocked && !busy && <p className="text-[13px] text-[var(--sg-warn-text)]">{blocked.detail}</p>}
      {props.lastExportReceipt && (
        <p className="rounded-[7px] border border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] px-3 py-2 text-[13px] text-[var(--sg-ok-text)]">
          {props.lastExportReceipt}
        </p>
      )}
    </div>
  );
}

/** 面板底部：成片页直接导出，导出页提供返回与下一单，微调页可返回成片或直达导出。 */
export function ShiguangAutoFooter(props: ShiguangStepControlsProps & { readonly auto: ShiguangAutoActions }) {
  if (props.stepId === "export") {
    return (
      <div className="grid flex-1 grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => props.onSelectStep("result")}
          className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)]"
        >
          返回成片
        </button>
        <button
          type="button"
          onClick={props.auto.onNextOrder}
          className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)]"
        >
          下一单
        </button>
      </div>
    );
  }
  if (props.stepId !== "result") {
    return (
      <div className="flex flex-1 items-center gap-2">
        <button
          type="button"
          onClick={() => props.onSelectStep("result")}
          className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)]"
        >
          返回成片
        </button>
        <button
          type="button"
          onClick={() => props.onSelectStep("export")}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--sg-primary-bg)] px-3 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
        >
          <Download className="h-3.5 w-3.5" />
          <span>导出成片</span>
        </button>
      </div>
    );
  }
  const busyLabel = props.auto.runLabel || props.aiBusyLabel || "";
  const notReady = props.exportBusy || Boolean(busyLabel) || props.preflightItems.some((item) => item.status === "block");
  const primaryLabel = props.exportBusy
    ? "正在导出…"
    : busyLabel
      ? (busyLabel.endsWith("…") || busyLabel.endsWith("...") ? busyLabel : `${busyLabel}…`)
      : "导出摆台和跨页";
  return (
    <div className="flex-1 space-y-2">
      <button
        type="button"
        disabled={notReady}
        onClick={props.onExportZip}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-[7px] bg-[var(--sg-primary-bg)] text-[14px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
      >
        <Download className="h-4 w-4" />
        {primaryLabel}
      </button>
      {props.standalone ? (
        <button type="button" onClick={props.auto.onNextOrder} className={`${smallButton} w-full`}>下一单</button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={notReady} onClick={props.onSaveToKadaDeliverables} className={smallButton}>存成片墙</button>
          <button type="button" onClick={props.auto.onNextOrder} className={smallButton}>下一单</button>
        </div>
      )}
    </div>
  );
}
