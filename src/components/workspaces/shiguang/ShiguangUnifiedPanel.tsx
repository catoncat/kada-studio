"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, ChevronDown, Download, FolderOutput, RotateCcw } from "lucide-react";
import { getShiguangCopyByNo, getShiguangStyleById, type ShiguangOrderState } from "@/data/shiguang-catalog";
import { SHIGUANG_SCENES, isShiguangSceneId } from "@/data/shiguang-wall-cards";
import { lookPatch, planLooks, type ShiguangLook } from "@/lib/shiguang-auto-plan";
import type { PreflightCheckItem } from "@/lib/shiguang-compositor";
import { prefetchSignatureFont } from "@/lib/shiguang-typography";
import { ShiguangAutoTimeline } from "./ShiguangAutoTimeline";
import { ShiguangFigureTextEditBox } from "./ShiguangFigureTextEditBox";
import { ShiguangFigureVersionStrip } from "./ShiguangFigureVersionStrip";
import {
  INPUT_FIELD, SECTION_LABEL, type ShiguangAutoActions, type ShiguangRefineSection,
  type ShiguangStepControlsProps, type ShiguangWorkbenchPanel,
} from "./ShiguangStepControlsTypes";
import { ShiguangStepEarlyControls } from "./ShiguangStepEarlyControls";
import { ShiguangStepFigureControls } from "./ShiguangStepFigureControls";
import { ShiguangStepFinishControls } from "./ShiguangStepFinishControls";
import { ShiguangWallToneControls } from "./ShiguangWallToneControls";
import { CompactSlider, WarmCheckToggle } from "./ShiguangWarmPrimitives";

const smallBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] disabled:opacity-45";

const REFINE_SECTIONS: readonly { readonly id: ShiguangRefineSection; readonly label: string }[] = [
  { id: "photo", label: "框内照片与裁切" },
  { id: "wall-copy", label: "光影墙与墙面文案" },
  { id: "figure", label: "框外人物与抠图" },
  { id: "gaze-shadow", label: "视线与光影" },
  { id: "signature-mount", label: "落款签名与装裱拼缝" },
];

export function computeShiguangExportState({
  order, preflightItems, busyLabel, exportBusy, isReadonlyTab,
}: {
  readonly order: ShiguangOrderState;
  readonly preflightItems: readonly PreflightCheckItem[];
  readonly busyLabel: string;
  readonly exportBusy: boolean;
  readonly isReadonlyTab?: boolean;
}) {
  const orderRevision = order.orderRevision ?? 1;
  const isExportedCurrent =
    order.lastExportedRevision !== undefined &&
    order.lastExportedRevision >= orderRevision &&
    (!order.activeCutoutVersionId || order.lastExportedVersionId === order.activeCutoutVersionId);
  const hasExportedChanges = order.lastExportedRevision !== undefined && !isExportedCurrent;
  const hardBlockedItems = preflightItems.filter((item) => item.status === "block" && !(item.id === "figure" && Boolean(order.cutoutDataUrl)));
  const hardBlocked = hardBlockedItems.length > 0;
  const hasUsableCutout = order.figureSource === "none" || Boolean(order.cutoutDataUrl);
  const isGeneratingNewWhileUsable = Boolean(busyLabel) && hasUsableCutout && !hardBlocked;
  const exportDisabled = Boolean(isReadonlyTab) || exportBusy || hardBlocked || (!hasUsableCutout && Boolean(busyLabel));
  const primaryLabel = exportBusy
    ? "正在导出…"
    : isGeneratingNewWhileUsable
      ? "导出当前已选版本"
      : !hasUsableCutout && busyLabel
        ? (busyLabel.endsWith("…") || busyLabel.endsWith("...") ? busyLabel : `${busyLabel}…`)
        : "导出摆台和跨页";
  const blockReason = isReadonlyTab
    ? "当前为只读标签页，接管编辑权后可导出"
    : hardBlockedItems[0]?.detail ?? (!hasUsableCutout && busyLabel ? `${busyLabel}，完成后即可导出` : "");
  return { isExportedCurrent, hasExportedChanges, hardBlocked, hardBlockedItems, hasUsableCutout, isGeneratingNewWhileUsable, exportDisabled, primaryLabel, blockReason };
}

function LookCard({ look, active, onSelect }: { readonly look: ShiguangLook; readonly active: boolean; readonly onSelect: () => void }) {
  const style = getShiguangStyleById(look.wallId);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={`flex w-full items-center gap-2.5 rounded-[7px] border p-1.5 text-left transition-colors ${
        active ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)]" : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] hover:border-[var(--sg-border-strong)]"
      }`}
    >
      <span className="relative isolate block h-11 w-[88px] shrink-0 overflow-hidden rounded-[4px]">
        <img src={style.thumbUrl} alt="" className="h-full w-full object-cover" />
        {look.wallTone?.tintHex && <span className="absolute inset-0 mix-blend-color" style={{ backgroundColor: look.wallTone.tintHex, opacity: 0.88 }} />}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-[var(--sg-text)]">{style.label}</span>
        <span className="block truncate text-[12px] text-[var(--sg-text-muted)]">{getShiguangCopyByNo(look.copyNo).label.replace(/（.*）$/, "")}</span>
      </span>
    </button>
  );
}

function sectionBadge(id: ShiguangRefineSection, order: ShiguangOrderState): string {
  if (id === "photo") return order.mainPhotoUrl ? "已选图" : "待选图";
  if (id === "wall-copy") return order.wall.kind === "custom" ? "自定义墙" : getShiguangStyleById(order.wall.styleId).label;
  if (id === "figure") return order.figureSource === "none" ? "无人物" : order.cutoutDataUrl ? `${Math.max(1, order.cutoutVersions?.length ?? 1)} 版` : "待生成";
  if (id === "gaze-shadow") return order.figureSource === "none" ? "跳过" : order.eyesIn ? "已标定" : "默认";
  return order.signature.kind === "none" ? "无署名" : order.signature.kind === "font" && order.signature.text.trim() ? order.signature.text.trim() : "待填";
}

function isCurrentLook(order: ShiguangOrderState, look: ShiguangLook): boolean {
  return order.wall.kind === "builtin" && order.wall.styleId === look.wallId && order.copy.kind === "stock" && order.copy.copyNo === look.copyNo;
}

export function ShiguangUnifiedExportFooter(props: ShiguangStepControlsProps & { readonly auto?: ShiguangAutoActions }) {
  const busyLabel = props.auto?.runLabel || props.aiBusyLabel || "";
  const st = computeShiguangExportState({ order: props.order, preflightItems: props.preflightItems, busyLabel, exportBusy: props.exportBusy, isReadonlyTab: props.isReadonlyTab });
  const showMeta = st.isExportedCurrent || st.hasExportedChanges || st.isGeneratingNewWhileUsable || (st.blockReason && st.exportDisabled);

  return (
    <div className="shrink-0 border-t border-[var(--sg-border)] bg-[var(--sg-bg-panel)] px-4 py-3 space-y-2">
      {showMeta && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[12px]">
          {st.isExportedCurrent && <span className="inline-flex items-center rounded-[4px] border border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] px-2 py-0.5 font-medium text-[var(--sg-ok-text)]">已导出</span>}
          {st.hasExportedChanges && <span className="inline-flex items-center rounded-[4px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-2 py-0.5 font-medium text-[var(--sg-warn-text)]">有未导出的修改</span>}
          {st.isGeneratingNewWhileUsable && <span className="text-[var(--sg-text-muted)]">新版生成中，可先导出当前版</span>}
          {!st.isGeneratingNewWhileUsable && st.exportDisabled && st.blockReason && <span className="truncate text-[var(--sg-warn-text)]">{st.blockReason}</span>}
        </div>
      )}
      <button
        type="button"
        disabled={st.exportDisabled}
        onClick={props.onExportZip}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-[7px] bg-[var(--sg-primary-bg)] px-3 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span className="truncate">{st.primaryLabel}</span>
      </button>
      <div className={props.standalone ? "grid grid-cols-2 gap-1.5" : "grid grid-cols-3 gap-1.5"}>
        <button type="button" disabled={st.exportDisabled} onClick={() => props.onExportSingleJpg("vertical")} className={smallBtn}>单张竖版</button>
        <button type="button" disabled={st.exportDisabled} onClick={() => props.onExportSingleJpg("crosspage")} className={smallBtn}>单张跨页</button>
        {!props.standalone && (
          <button
            type="button"
            disabled={st.exportDisabled}
            onClick={props.onSaveToKadaDeliverables}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2 text-[12.5px] font-medium text-[var(--sg-accent-text)] transition-colors hover:bg-[var(--sg-accent-soft-hover)] disabled:opacity-45"
          >
            <FolderOutput className="h-3.5 w-3.5 shrink-0" />
            <span>存成片墙</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ShiguangUnifiedPanel(props: ShiguangStepControlsProps & { readonly auto?: ShiguangAutoActions }) {
  const { order, auto, onPatchOrder } = props;
  const activePanel: ShiguangWorkbenchPanel = props.panel ?? (props.stepId === "result" ? "result" : "refine");
  const busyLabel = auto?.runLabel || props.aiBusyLabel || "";
  const busy = Boolean(busyLabel);
  const unconfirmed = props.unconfirmedFigure !== undefined;
  const signature = order.signature.kind === "font" ? order.signature : null;
  const activeWallStyle = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const copyLabel = order.copy.kind === "stock"
    ? getShiguangCopyByNo(order.copy.copyNo).label.replace(/（.*）$/, "")
    : order.copy.kind === "custom" ? (order.copy.sourceName || "自备文案稿") : "无文案";

  const versions = order.cutoutVersions ?? [];
  const activeVersionIdx = order.activeCutoutVersionId ? versions.findIndex((v) => v.id === order.activeCutoutVersionId) : -1;
  const activeVersionLabel = activeVersionIdx >= 0 ? (versions[activeVersionIdx].label || `V${activeVersionIdx + 1}`) : undefined;
  const isOlderVersion = activeVersionIdx >= 0 && activeVersionIdx < versions.length - 1;

  const fallbackSection: ShiguangRefineSection =
    props.stepId === "photo" || props.stepId === "wall-copy" || props.stepId === "figure" ||
    props.stepId === "gaze-shadow" || props.stepId === "signature-mount" ? props.stepId : "photo";
  const [localSection, setLocalSection] = useState<ShiguangRefineSection>(fallbackSection);
  const [closedSection, setClosedSection] = useState<ShiguangRefineSection | null>(null);
  const currentSection = props.focusedSection ?? localSection;
  const sectionRefs = useRef<Partial<Record<ShiguangRefineSection, HTMLElement | null>>>({});

  useEffect(() => {
    if (activePanel !== "refine" || !props.focusedSection) return;
    sectionRefs.current[props.focusedSection]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [activePanel, props.focusedSection]);

  const focusRefineSection = (sec: ShiguangRefineSection) => {
    setClosedSection(null);
    setLocalSection(sec);
    props.onFocusSection?.(sec);
    if (props.onSelectPanel) props.onSelectPanel("refine");
    else props.onSelectStep(sec);
  };

  const toggleRefineHeader = (sec: ShiguangRefineSection) => {
    if (currentSection === sec && closedSection !== sec) { setClosedSection(sec); return; }
    focusRefineSection(sec);
  };

  const runFigureGeneration = () => {
    if (auto) auto.onRunFigure();
    else props.onRunAiFigure(order.figureSource === "ai-matting" ? "matting" : "outside");
  };

  const changeScene = (value: string) => {
    if (!order.auto || !auto || !isShiguangSceneId(value)) return;
    const plan = order.auto;
    const read = plan.read ? { ...plan.read, scene: value } : { scene: value, age: "young_adult" as const, female: true, isGroup: order.peopleKind === "group", hasBaby: false };
    const looks = planLooks(auto.library, read, plan.clothing);
    const trace = { figures: [], ...plan.trace, saw: undefined, compared: undefined };
    const patch = { ...lookPatch(looks[0]), auto: { ...plan, read, looks, trace } };
    onPatchOrder(patch);
    auto.onRunAgent({ ...order, ...patch });
  };

  const versionStrip = (
    <ShiguangFigureVersionStrip
      versions={versions}
      activeVersionId={order.activeCutoutVersionId}
      generatingLabel={busyLabel || null}
      postProcessJob={props.postProcessJob}
      persistFailedJob={props.persistFailedJob}
      activeJob={props.activeJob}
      onSelectVersion={(versionId) => props.onSelectCutoutVersion?.(versionId)}
      onRetryPostProcess={props.onRetryPostProcess}
      onRetryPersist={props.onRetryPersist}
      canRetryPersist={props.canRetryPersist}
      onDismissJob={props.onDismissJob}
      onCancelJob={props.onCancelJob}
    />
  );

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
        {activePanel === "result" ? (
          <div className="flex flex-col gap-4">
            {order.missingAssetFields && order.missingAssetFields.length > 0 && (
              <div className="rounded-[8px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] p-2.5 space-y-2 text-[12.5px] text-[var(--sg-warn-text)]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>部分历史原片已失效，请重新选择后导出。</span>
                </div>
                <button type="button" onClick={() => focusRefineSection("photo")} className={`${smallBtn} w-full`}>去精修重新选图</button>
              </div>
            )}

            {order.auto && auto ? (
              <>
                <ShiguangAutoTimeline key={order.projectId} plan={order.auto} activity={auto.activity} />
                {order.auto.figureNote && !auto.activity?.figure && (
                  <p role="status" className="flex items-start gap-2 text-[12.5px] text-[var(--sg-warn-text)]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{order.auto.figureNote}</span>
                  </p>
                )}
                <div className="space-y-2">
                  <span className={SECTION_LABEL}>推荐款式</span>
                  {order.auto.looks.map((look) => (
                    <LookCard key={`${look.wallId}-${look.copyNo}`} look={look} active={isCurrentLook(order, look)} onSelect={() => onPatchOrder(lookPatch(look))} />
                  ))}
                  <label className="flex items-center gap-2 pt-1 text-[12.5px] text-[var(--sg-text-secondary)]">
                    <span className="shrink-0">照片类型</span>
                    <select
                      aria-label="照片类型"
                      value={order.auto.read?.scene ?? ""}
                      onChange={(e) => changeScene(e.target.value)}
                      className="h-8 min-w-0 flex-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] px-2 text-[13px] text-[var(--sg-text)] focus:border-[var(--sg-accent)] focus:outline-none"
                    >
                      {!order.auto.read && <option value="" disabled>选照片类型</option>}
                      {SHIGUANG_SCENES.map((scene) => <option key={scene.id} value={scene.id}>{scene.label}</option>)}
                    </select>
                  </label>
                </div>
              </>
            ) : (
              <div className="rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] p-2.5 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src={order.wall.kind === "custom" && order.wall.customWallUrl ? order.wall.customWallUrl : activeWallStyle.thumbUrl}
                    alt={activeWallStyle.label}
                    className="h-12 w-24 shrink-0 rounded-[4px] border border-[var(--sg-border)] object-cover"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-semibold text-[var(--sg-text)]">
                      {order.wall.kind === "custom" ? (order.wall.customWallName || "自定义空墙") : activeWallStyle.label}
                    </div>
                    <div className="truncate text-[12px] text-[var(--sg-text-muted)]">{copyLabel}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={props.onOpenWallModal} className={smallBtn}>换光影墙</button>
                  <button type="button" onClick={props.onOpenCopyModal} className={smallBtn}>换文案</button>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label htmlFor="sg-auto-order-no" className={SECTION_LABEL}>顾客编号 / 单号</label>
                <input id="sg-auto-order-no" type="text" maxLength={40} value={order.orderNo} placeholder="用于制作记录分组区分" onChange={(e) => onPatchOrder({ orderNo: e.target.value })} className={INPUT_FIELD} />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[12.5px]">
                  <label htmlFor="sg-auto-name" className="font-medium text-[var(--sg-text-secondary)]">顾客姓名</label>
                  {signature && <button type="button" onClick={props.onOpenSigPresetsModal} className="text-[var(--sg-accent-text)] hover:underline">换字体</button>}
                </div>
                <input
                  id="sg-auto-name"
                  type="text"
                  maxLength={12}
                  value={order.customerName}
                  onFocus={() => { if (signature) prefetchSignatureFont(signature.fontId); }}
                  onChange={(e) => {
                    onPatchOrder({ customerName: e.target.value });
                    if (signature) props.onUpdateFontSignature(e.target.value, signature.fontId, signature.presetId, signature.followCopyInk, signature.inkHex);
                  }}
                  className={INPUT_FIELD}
                />
              </div>
            </div>

            <ShiguangWallToneControls order={order} onPatchOrder={onPatchOrder} />

            {order.figureSource !== "none" && (
              <div className="space-y-2.5 border-t border-[var(--sg-border-subtle)] pt-3">
                <span className={SECTION_LABEL}>框外人物</span>
                {order.cutoutDataUrl ? (
                  <>
                    <CompactSlider label="人物大小" value={order.placement.heightPct} min={25} max={85} step={0.5} unit="%" onChange={(heightPct) => onPatchOrder({ placement: { ...order.placement, heightPct } })} />
                    <WarmCheckToggle checked={order.placement.mirror} onChange={(mirror) => onPatchOrder({ placement: { ...order.placement, mirror } })} label="水平镜像翻转" />
                    {versionStrip}
                    {unconfirmed ? (
                      <button type="button" onClick={() => focusRefineSection("figure")} className={`${smallBtn} w-full`}>核对人物结果</button>
                    ) : (
                      <>
                        <ShiguangFigureTextEditBox
                          projectId={order.projectId}
                          compact
                          disabled={busy || Boolean(props.isReadonlyTab)}
                          busy={busyLabel.includes("微调")}
                          activeVersionLabel={activeVersionLabel}
                          isOlderVersion={isOlderVersion}
                          onSubmit={props.onRunAiTextEdit}
                        />
                        <button type="button" disabled={busy || Boolean(props.isReadonlyTab)} onClick={runFigureGeneration} className={`${smallBtn} w-full`}>
                          <RotateCcw className="h-3.5 w-3.5" />重新生成人物
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {unconfirmed ? (
                      <button type="button" onClick={() => focusRefineSection("figure")} className={`${smallBtn} w-full`}>核对人物结果</button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || Boolean(props.isReadonlyTab) || (!order.mainPhotoUrl && !order.secondRefUrl)}
                        onClick={runFigureGeneration}
                        className="flex h-9 w-full items-center justify-center rounded-[6px] bg-[var(--sg-primary-bg)] px-3 text-[13px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
                      >
                        生成框外人物
                      </button>
                    )}
                    {versionStrip}
                  </>
                )}
              </div>
            )}

            {order.secondRefUrl && order.mainPhotoUrl && order.auto && auto && (
              <button type="button" disabled={busy || Boolean(props.isReadonlyTab)} onClick={auto.onSwapPhotos} className={`${smallBtn} w-full`}>
                <ArrowLeftRight className="h-3.5 w-3.5" />对调照片并重做
              </button>
            )}
            {props.lastExportReceipt && (
              <p className="rounded-[7px] border border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] px-3 py-2 text-[12.5px] text-[var(--sg-ok-text)]">{props.lastExportReceipt}</p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {REFINE_SECTIONS.map((sec) => {
              const open = currentSection === sec.id && closedSection !== sec.id;
              return (
                <section key={sec.id} ref={(el) => { sectionRefs.current[sec.id] = el; }} className="overflow-hidden rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)]">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggleRefineHeader(sec.id)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors ${
                      open ? "bg-[var(--sg-bg-subtle)] text-[var(--sg-text)]" : "text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
                    }`}
                  >
                    <span className="truncate text-[13px] font-semibold">{sec.label}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="max-w-[92px] truncate text-[11.5px] font-normal text-[var(--sg-text-muted)]">{sectionBadge(sec.id, order)}</span>
                      <ChevronDown className={`h-3.5 w-3.5 text-[var(--sg-text-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
                    </span>
                  </button>
                  {open && (
                    <div className="border-t border-[var(--sg-border-subtle)] bg-[var(--sg-bg-panel)] px-3 py-3 space-y-3">
                      {sec.id === "photo" && <ShiguangStepEarlyControls {...props} stepId="photo" />}
                      {sec.id === "wall-copy" && <ShiguangStepEarlyControls {...props} stepId="wall-copy" />}
                      {sec.id === "figure" && (<>{versionStrip}<ShiguangStepFigureControls {...props} stepId="figure" /></>)}
                      {sec.id === "gaze-shadow" && <ShiguangStepFinishControls {...props} stepId="gaze-shadow" />}
                      {sec.id === "signature-mount" && <ShiguangStepFinishControls {...props} stepId="signature-mount" />}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <ShiguangUnifiedExportFooter {...props} auto={auto} />
    </div>
  );
}
