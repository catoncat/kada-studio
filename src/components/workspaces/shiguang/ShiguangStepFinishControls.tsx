"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Crosshair, Download, FolderOutput, Loader2, RotateCcw, Sparkles, Upload } from "lucide-react";
import {
  formatSignatureCardCode,
  getShiguangStyleById,
  SHIGUANG_COPY_SCALE_MAX,
  SHIGUANG_COPY_SCALE_MIN,
  SHIGUANG_DEFAULT_SIG_SCALE_PCT,
  SHIGUANG_SIG_SCALE_MAX,
  SHIGUANG_SIG_SCALE_MIN,
  SHIGUANG_SIGNATURE_FONTS,
  SHIGUANG_SIGNATURE_PRESETS,
  type ShiguangCopyPlacement,
} from "@/data/shiguang-catalog";
import { ensureSignatureFontLoaded, isSignatureFontLoaded } from "@/lib/shiguang-typography";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangInkColorPicker } from "./ShiguangInkColorPicker";
import { CompactSlider, SegmentedPills, ShiguangDropOverlay, useShiguangPhotoDrop, WarmCheckToggle } from "./ShiguangWarmPrimitives";

export function ShiguangStepFinishControls(props: ShiguangStepControlsProps) {
  const { stepId, order } = props;
  const sigDrop = useShiguangPhotoDrop(props.onUploadPaperOrPngSignature);

  const blockingItems = props.preflightItems.filter(
    (i) => i.status === "block" && !(props.aiBusyLabel && i.id === "figure"),
  );
  const hasBlocks = blockingItems.length > 0;
  const exportDisabled = props.exportBusy || Boolean(props.aiBusyLabel) || hasBlocks;
  const sigFollowCopyInk = order.signature.kind === "none" ? true : order.signature.followCopyInk;
  const activeWallStyle = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const resolvedCopyInkHex =
    order.mount.inkChoice === "preset" || order.mount.inkChoice === "auto"
      ? activeWallStyle.ink
      : order.mount.inkChoice;

  const activeFontId = order.signature.kind === "font" ? order.signature.fontId : null;
  const activePresetId = order.signature.kind === "font" ? order.signature.presetId : null;
  const activeFontIdx = activeFontId
    ? Math.max(0, SHIGUANG_SIGNATURE_FONTS.findIndex((f) => f.id === activeFontId))
    : 0;
  const activePresetIdx = activePresetId
    ? Math.max(0, SHIGUANG_SIGNATURE_PRESETS.findIndex((p) => p.id === activePresetId))
    : 0;
  const activeSigFont = SHIGUANG_SIGNATURE_FONTS[activeFontIdx] ?? SHIGUANG_SIGNATURE_FONTS[0];
  const activeSigPreset = SHIGUANG_SIGNATURE_PRESETS[activePresetIdx] ?? SHIGUANG_SIGNATURE_PRESETS[0];

  const [loadedFontId, setLoadedFontId] = useState<string | null>(() =>
    activeFontId && isSignatureFontLoaded(activeFontId) ? activeFontId : null,
  );

  // 进入签名步骤时再按需懒加载当前选中的 1 款手写字库，其他步骤零下载。
  useEffect(() => {
    if (stepId !== "signature-mount" || !activeFontId) return;
    if (isSignatureFontLoaded(activeFontId)) return;
    let cancelled = false;
    ensureSignatureFontLoaded(activeFontId)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadedFontId(activeFontId);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFontId, stepId]);

  const activeFontLoading =
    stepId === "signature-mount" &&
    Boolean(activeFontId) &&
    !isSignatureFontLoaded(activeFontId!) &&
    loadedFontId !== activeFontId;

  return (
    <>
      {stepId === "gaze-shadow" && (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">视线与落地光影</h3>

          {order.figureSource === "none" ? (
            <p className="rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-3 text-[13px] text-[var(--sg-text-secondary)]">
              当前未放框外人物，可直接进入下一步。
            </p>
          ) : (
            <>
              <div className="space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-3">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!order.mainPhotoUrl}
                    onClick={props.onOpenEyeModal}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2 text-[13px] font-medium text-[var(--sg-text)] hover:border-[var(--sg-accent)] disabled:opacity-45"
                  >
                    <Crosshair className="h-3.5 w-3.5 text-[var(--sg-accent)]" />
                    <span>标定眼位</span>
                  </button>
                  <button
                    type="button"
                    disabled={!order.cutoutDataUrl || Boolean(props.aiBusyLabel)}
                    onClick={props.onRunAiGazeFix}
                    className="inline-flex h-9 items-center justify-center gap-1 rounded-[6px] bg-[var(--sg-primary-bg)] px-2 text-[13px] font-medium text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--sg-primary-icon)]" />
                    <span className="truncate">{props.aiBusyLabel || "AI 修视线"}</span>
                  </button>
                </div>

                <WarmCheckToggle
                  checked={Boolean(props.showGazeGuide)}
                  onChange={(checked) => props.onToggleGazeGuide?.(checked)}
                  label="画布显示对望辅助线"
                />
              </div>

              <div className="space-y-2.5 border-t border-[var(--sg-border-subtle)] pt-3.5">
                <CompactSlider
                  label="脚底实影"
                  value={order.shadows.contactStrength}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, contactStrength: v } })}
                />
                <CompactSlider
                  label="地面长影"
                  value={order.shadows.castStrength}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, castStrength: v } })}
                />
                <CompactSlider
                  label="墙面柔影"
                  value={order.shadows.wallStrength}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, wallStrength: v } })}
                />
                <CompactSlider
                  label="环境融色"
                  value={order.shadows.ambientTintStrength}
                  min={0}
                  max={22}
                  unit="%"
                  onChange={(v) => props.onPatchOrder({ shadows: { ...order.shadows, ambientTintStrength: v } })}
                />
              </div>
            </>
          )}
        </div>
      )}

      {stepId === "signature-mount" && (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">签名与左墙排版</h3>

          <SegmentedPills<"font" | "uploaded" | "none">
            ariaLabel="署名方式"
            columns={3}
            value={order.signature.kind}
            onChange={(kind) => {
              if (kind === "none") props.onPatchOrder({ signature: { kind: "none" } });
              else if (kind === "uploaded")
                props.onPatchOrder({
                  signature: { kind: "uploaded", imageDataUrl: "", sourceName: "", followCopyInk: true },
                });
              else props.onUpdateFontSignature("", "zhimangxing", "A03", true);
            }}
            options={[
              { value: "font", label: "手写字库" },
              { value: "uploaded", label: "拍照提墨" },
              { value: "none", label: "不署名" },
            ]}
          />

          {order.signature.kind === "font" && (
            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className={SECTION_LABEL} htmlFor="sg-sig-text">
                    落款姓名
                  </label>
                  {activeFontLoading && (
                    <span className="mb-1 text-[12px] text-[var(--sg-text-muted)]">
                      正在加载{activeSigFont.name}…
                    </span>
                  )}
                </div>
                <input
                  id="sg-sig-text"
                  type="text"
                  maxLength={12}
                  value={order.signature.text}
                  onChange={(e) => {
                    if (order.signature.kind === "font") {
                      props.onUpdateFontSignature(
                        e.target.value,
                        order.signature.fontId,
                        order.signature.presetId,
                        order.signature.followCopyInk,
                        order.signature.inkHex,
                      );
                    }
                  }}
                  placeholder="输入姓名（留空不显示）"
                  className={INPUT_FIELD}
                />
              </div>

              <button
                type="button"
                onClick={props.onOpenSigPresetsModal}
                className="flex w-full items-center justify-between rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 py-2 text-left hover:border-[var(--sg-accent)]"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[var(--sg-text)]">
                    {formatSignatureCardCode(activeFontIdx, activePresetIdx)} · {activeSigFont.name}
                  </div>
                  <div className="text-[13px] text-[var(--sg-text-muted)]">{activeSigPreset.label}</div>
                </div>
                <span className="shrink-0 text-[13px] font-medium text-[var(--sg-accent-text)]">换字体</span>
              </button>
            </div>
          )}

          {order.signature.kind === "uploaded" && (
            <label
              data-drop-zone="shiguang-signature-upload"
              data-drop-active={sigDrop.isDragOver ? "true" : undefined}
              {...sigDrop.dropHandlers}
              className={[
                "relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed p-3.5 text-center transition-colors",
                sigDrop.isDragOver
                  ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                  : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] hover:border-[var(--sg-accent)]",
              ].join(" ")}
            >
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) props.onUploadPaperOrPngSignature(f);
                  e.target.value = "";
                }}
              />
              <Upload className="h-4 w-4 text-[var(--sg-accent)]" />
              <span className="text-[13px] font-medium text-[var(--sg-text)]">
                {order.signature.sourceName || "上传白纸黑字拍照或透明签名"}
              </span>
              {sigDrop.isDragOver && <ShiguangDropOverlay label="松手上传签名图" />}
            </label>
          )}

          <div className="space-y-2.5 border-t border-[var(--sg-border-subtle)] pt-3.5">
            <ShiguangInkColorPicker
              label="文字颜色"
              value={order.mount.inkChoice}
              officialInkHex={activeWallStyle.ink}
              showSmartModes
              onChange={(nextInk) => props.onPatchOrder({ mount: { ...order.mount, inkChoice: nextInk } })}
            />

            {order.signature.kind !== "none" && (
              <div className="space-y-2.5 pt-0.5">
                <WarmCheckToggle
                  checked={sigFollowCopyInk}
                  onChange={(checked) => {
                    if (order.signature.kind === "font") {
                      props.onPatchOrder({
                        signature: {
                          ...order.signature,
                          followCopyInk: checked,
                          inkHex: checked
                            ? order.signature.inkHex
                            : order.signature.inkHex ?? resolvedCopyInkHex,
                        },
                      });
                    } else if (order.signature.kind === "uploaded") {
                      props.onPatchOrder({
                        signature: {
                          ...order.signature,
                          followCopyInk: checked,
                        },
                      });
                    }
                  }}
                  label="签名颜色与文案一致"
                />

                {!sigFollowCopyInk && (
                  <div className="rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
                    <ShiguangInkColorPicker
                      label="签名独立颜色"
                      value={
                        order.signature.kind === "uploaded"
                          ? order.signature.inkHex ?? "original"
                          : order.signature.inkHex ?? "#1E1612"
                      }
                      officialInkHex={resolvedCopyInkHex}
                      allowOriginal={order.signature.kind === "uploaded"}
                      onChange={(nextInk) => {
                        if (order.signature.kind === "none") return;
                        props.onPatchOrder({
                          signature: {
                            ...order.signature,
                            inkHex: nextInk === "original" ? undefined : nextInk,
                          },
                        });
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2.5 border-t border-[var(--sg-border-subtle)] pt-3.5">
            {order.copy.kind !== "none" && (
              <div className="space-y-1.5">
                <span className={SECTION_LABEL}>文案落位</span>
                <SegmentedPills<ShiguangCopyPlacement>
                  ariaLabel="文案落位"
                  columns={3}
                  value={order.mount.copyPlacement ?? "left-wall"}
                  onChange={(copyPlacement) =>
                    props.onPatchOrder({
                      mount: {
                        ...order.mount,
                        copyPlacement,
                        shiftPct: 0,
                        verticalShiftPct: 0,
                      },
                    })
                  }
                  options={[
                    { value: "left-wall", label: "左墙" },
                    { value: "bottom-left", label: "左下" },
                    { value: "vertical", label: "竖排" },
                  ]}
                />
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold text-[var(--sg-text)]">墙面贴合</span>
              <button
                type="button"
                onClick={props.onResetMountToPreset}
                className="inline-flex items-center gap-1 text-[12.5px] text-[var(--sg-accent-text)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复贴合默认</span>
              </button>
            </div>
            <CompactSlider
              label="墙面弧度"
              value={order.mount.curvePct ?? 0}
              min={-10}
              max={10}
              step={0.2}
              formatValue={(v) => `${v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}%`}
              onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, curvePct: v } })}
            />
            <CompactSlider
              label="墙面透视"
              value={order.mount.perspectivePct ?? 0}
              min={-10}
              max={10}
              step={0.2}
              formatValue={(v) => `${v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}%`}
              onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, perspectivePct: v } })}
            />
            <CompactSlider
              label="旋转倾角"
              value={order.mount.angleDeg}
              min={-8}
              max={8}
              step={0.1}
              formatValue={(v) => `${v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}°`}
              onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, angleDeg: v } })}
            />
            <CompactSlider
              label="文案大小"
              value={order.mount.scalePct}
              min={SHIGUANG_COPY_SCALE_MIN}
              max={SHIGUANG_COPY_SCALE_MAX}
              unit="%"
              onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, scalePct: v } })}
            />
            {order.signature.kind !== "none" && (
              <CompactSlider
                label="签名大小"
                value={order.mount.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT}
                min={SHIGUANG_SIG_SCALE_MIN}
                max={SHIGUANG_SIG_SCALE_MAX}
                unit="%"
                onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, sigScalePct: v } })}
              />
            )}
            <WarmCheckToggle
              checked={Boolean(props.showSeamGuide)}
              onChange={(checked) => props.onToggleSeamGuide?.(checked)}
              label="显示跨页中缝参考线"
            />
          </div>
        </div>
      )}

      {stepId === "export" && (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">导出成片</h3>

          {props.aiBusyLabel ? (
            <div className="rounded-[8px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3 py-2.5 text-[13px] text-[var(--sg-accent-text)]">
              <div className="flex items-center gap-2 font-medium">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span>{props.aiBusyLabel}，完成后即可导出</span>
              </div>
            </div>
          ) : hasBlocks ? (
            <div className="space-y-2">
              {blockingItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-[8px] border border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] px-3 py-2.5 text-[13px] text-[var(--sg-danger-text)]"
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </div>
                  <p className="mt-1 text-[13px]">{item.detail}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3.5 py-3 space-y-2 text-[13px]">
              <div className="flex items-center justify-between text-[var(--sg-text)]">
                <span className="font-medium">竖版摆台</span>
                <span className="tabular-nums text-[var(--sg-text-muted)]">20 × 25 cm</span>
              </div>
              <div className="flex items-center justify-between text-[var(--sg-text)]">
                <span className="font-medium">相册跨页</span>
                <span className="tabular-nums text-[var(--sg-text-muted)]">60 × 30 cm</span>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <div>
              <label className={SECTION_LABEL} htmlFor="sg-export-order-no">
                顾客编号 / 单号（选填）
              </label>
              <input
                id="sg-export-order-no"
                type="text"
                maxLength={40}
                value={order.orderNo}
                onChange={(e) => props.onPatchOrder({ orderNo: e.target.value })}
                placeholder="用于制作记录分组与导出命名"
                className={INPUT_FIELD}
              />
            </div>

            <div>
              <label className={SECTION_LABEL} htmlFor="sg-export-name">
                客户姓名备注（选填）
              </label>
              <input
                id="sg-export-name"
                type="text"
                maxLength={32}
                value={order.customerName}
                onChange={(e) => props.onPatchOrder({ customerName: e.target.value })}
                placeholder="用于导出压缩包命名"
                className={INPUT_FIELD}
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={exportDisabled}
              onClick={props.onExportZip}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[7px] bg-[var(--sg-primary-bg)] px-4 text-[14px] font-semibold text-[var(--sg-primary-fg)] hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
            >
              <Download className="h-4 w-4" />
              <span>
                {props.exportBusy
                  ? "正在生成双图..."
                  : props.aiBusyLabel
                    ? `${props.aiBusyLabel}…`
                    : "导出双图 ZIP"}
              </span>
            </button>

            <div className={props.standalone ? "grid grid-cols-2 gap-1.5" : "grid grid-cols-3 gap-1.5"}>
              <button
                type="button"
                disabled={exportDisabled}
                onClick={() => props.onExportSingleJpg("vertical")}
                className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-1 text-[13px] font-medium text-[var(--sg-text)] hover:border-[var(--sg-accent)] disabled:opacity-45"
              >
                单下竖版
              </button>
              <button
                type="button"
                disabled={exportDisabled}
                onClick={() => props.onExportSingleJpg("crosspage")}
                className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-1 text-[13px] font-medium text-[var(--sg-text)] hover:border-[var(--sg-accent)] disabled:opacity-45"
              >
                单下跨页
              </button>
              {!props.standalone && (
                <button
                  type="button"
                  disabled={exportDisabled}
                  onClick={props.onSaveToKadaDeliverables}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-[6px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-1 text-[13px] font-medium text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)] disabled:opacity-45"
                >
                  <FolderOutput className="h-3.5 w-3.5 shrink-0" />
                  <span>存成片墙</span>
                </button>
              )}
            </div>
          </div>

          {props.lastExportReceipt && (
            <div className="rounded-[7px] border border-[var(--sg-ok-border)] bg-[var(--sg-ok-bg)] px-3 py-2 text-[13px] text-[var(--sg-ok-text)]">
              {props.lastExportReceipt}
            </div>
          )}
        </div>
      )}
    </>
  );
}
