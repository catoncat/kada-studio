"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, FolderOpen, Scissors, Sparkles, Upload } from "lucide-react";
import {
  getShiguangNewbornEdition,
  SHIGUANG_POSE_OPTIONS,
  type ShiguangCutoutPreviewBg,
  type ShiguangStandingZone,
} from "@/data/shiguang-catalog";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills, ShiguangDropOverlay, useShiguangPhotoDrop, WarmCheckToggle } from "./ShiguangWarmPrimitives";

const FIGURE_CARDS: readonly {
  readonly value: "ai" | "ai-matting" | "second" | "none";
  readonly title: string;
  readonly sub: string;
}[] = [
  { value: "ai", title: "AI 全身对望", sub: "半身补腿转头" },
  { value: "ai-matting", title: "AI 锁姿抠图", sub: "全身锁姿去背" },
  { value: "second", title: "透明图 / 圈选", sub: "传图或手动圈" },
  { value: "none", title: "不放人物", sub: "仅保留挂画" },
];

export function ShiguangStepFigureControls(props: ShiguangStepControlsProps) {
  const { order, rawPool, jevState } = props;
  const secondRefDrop = useShiguangPhotoDrop(props.onUploadSecondRefFile);
  const cutoutDrop = useShiguangPhotoDrop((f) => props.onUploadDirectCutoutFile(f, false));
  const cutoutQc = jevState?.cutoutQc;
  const showCutoutWarn = Boolean(
    cutoutQc?.available && (cutoutQc.passed === false || cutoutQc.suggestHighFidelityMatting),
  );
  const normalizedFigTab: "ai" | "ai-matting" | "second" | "none" =
    order.figureSource === "first" ? "second" : order.figureSource;
  const [modeMenuOpen, setModeMenuOpen] = useState(() => normalizedFigTab !== "ai");
  const [textEditInstruction, setTextEditInstruction] = useState("");
  const isDefaultAiMode = normalizedFigTab === "ai";
  const figureKind = normalizedFigTab === "ai-matting" ? "matting" : "outside";
  const generationDisabled = Boolean(props.aiBusyLabel) || (!order.mainPhotoUrl && !order.secondRefUrl);
  const activeCard = FIGURE_CARDS.find((c) => c.value === normalizedFigTab) ?? FIGURE_CARDS[0];
  const editionPreset = getShiguangNewbornEdition(order.edition);
  const standingZone: ShiguangStandingZone = order.placement.standingZone ?? "single";

  const handleEdgeRefine = (patch: Partial<typeof order.edgeRefine>) => {
    const next = { ...order.edgeRefine, ...patch };
    if (props.onChangeEdgeRefine) props.onChangeEdgeRefine(next);
    else props.onPatchOrder({ edgeRefine: next });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">全身照</h3>
          {editionPreset && (
            <span className="truncate rounded-[4px] bg-[var(--sg-accent-soft)] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--sg-accent-text)]">
              {editionPreset.outsideRoleLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setModeMenuOpen((open) => !open)}
          aria-expanded={modeMenuOpen}
          className="inline-flex items-center gap-1 text-[13px] text-[var(--sg-text-secondary)] transition-colors hover:text-[var(--sg-accent-text)]"
        >
          <span>{isDefaultAiMode ? (modeMenuOpen ? "收起方式" : "其他方式") : activeCard.title}</span>
          {modeMenuOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {modeMenuOpen && (
        <div className="grid grid-cols-2 gap-1.5">
          {FIGURE_CARDS.map((card) => {
            const active = normalizedFigTab === card.value;
            return (
              <button
                key={card.value}
                type="button"
                onClick={() => {
                  props.onPatchOrder({ figureSource: card.value });
                  if (card.value === "ai") setModeMenuOpen(false);
                }}
                className={[
                  "rounded-[7px] border px-2.5 py-2 text-left transition-colors",
                  active
                    ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] text-[var(--sg-text)]"
                    : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
                ].join(" ")}
              >
                <div className="text-[13px] font-semibold">{card.title}</div>
                <div className="truncate text-[13px] text-[var(--sg-text-muted)]">{card.sub}</div>
              </button>
            );
          })}
        </div>
      )}

      {order.figureSource !== "none" && (
        <>
          {editionPreset && (
            <div className="rounded-[8px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3 py-2 text-[12.5px] leading-[1.5] text-[var(--sg-text-secondary)]">
              {editionPreset.figureTip}
            </div>
          )}

          <div>
            <span className={SECTION_LABEL}>站位区模板</span>
            <SegmentedPills<ShiguangStandingZone>
              ariaLabel="站位区模板"
              value={standingZone}
              onChange={(nextZone) =>
                props.onPatchOrder({
                  placement: { ...order.placement, standingZone: nextZone },
                })
              }
              options={[
                { value: "single", label: "标准单人" },
                { value: "couple", label: "双人宽站位" },
              ]}
            />
          </div>
          {(normalizedFigTab === "ai" || normalizedFigTab === "ai-matting") && (
            <div className="space-y-3">
              {!order.secondRefUrl ? (
                <div className="space-y-2">
                  <label
                    data-drop-zone="shiguang-figure-ref"
                    data-drop-active={secondRefDrop.isDragOver ? "true" : undefined}
                    {...secondRefDrop.dropHandlers}
                    className={[
                      "relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed px-3 py-4 text-center transition-colors",
                      secondRefDrop.isDragOver
                        ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                        : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]",
                    ].join(" ")}
                  >
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) props.onUploadSecondRefFile(f);
                        e.target.value = "";
                      }}
                    />
                    <Upload className="h-4 w-4 text-[var(--sg-accent-text)]" />
                    <span className="text-[13.5px] font-medium text-[var(--sg-text)]">上传照片</span>
                    <span className="text-[12.5px] text-[var(--sg-text-muted)]">
                      {order.mainPhotoUrl ? "不上传时默认使用框内照片" : "支持 JPG / PNG / WebP"}
                    </span>
                    {secondRefDrop.isDragOver && <ShiguangDropOverlay label="松手上传照片" />}
                  </label>

                  {rawPool.length > 0 && (
                    <button
                      type="button"
                      onClick={() => props.onOpenRawPickerModal("second")}
                      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-3 text-[13px] text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
                      <span>从客单选图 ({rawPool.length})</span>
                    </button>
                  )}
                </div>
              ) : (
                <div
                  data-drop-zone="shiguang-figure-ref"
                  data-drop-active={secondRefDrop.isDragOver ? "true" : undefined}
                  {...secondRefDrop.dropHandlers}
                  className={[
                    "relative flex flex-col gap-2 rounded-[8px] border p-2.5 transition-colors",
                    secondRefDrop.isDragOver
                      ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                      : "border-[var(--sg-border)] bg-[var(--sg-bg-subtle)]",
                  ].join(" ")}
                >
                  <div className="flex items-center gap-2.5">
                    <div className="h-12 w-10 shrink-0 overflow-hidden rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-canvas-well)]">
                      <ThumbnailImg
                        src={order.secondRefUrl}
                        maxSide={160}
                        alt={order.secondRefName || "已上传全身照"}
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-[var(--sg-text)]">
                        {order.secondRefName || "已上传全身照"}
                      </div>
                      <button
                        type="button"
                        onClick={() => props.onPatchOrder({ secondRefUrl: "", secondRefName: "" })}
                        className="mt-0.5 text-[12.5px] text-[var(--sg-text-muted)] transition-colors hover:text-[var(--sg-text)] hover:underline"
                      >
                        重置为框内照片
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) props.onUploadSecondRefFile(f);
                          e.target.value = "";
                        }}
                      />
                      <Upload className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
                      <span>上传照片</span>
                    </label>
                    {rawPool.length > 0 && (
                      <button
                        type="button"
                        onClick={() => props.onOpenRawPickerModal("second")}
                        className="h-8 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
                      >
                        客单选图
                      </button>
                    )}
                  </div>
                  {secondRefDrop.isDragOver && <ShiguangDropOverlay label="松手替换照片" />}
                </div>
              )}

              {normalizedFigTab === "ai" && (() => {
                const presetPoses = SHIGUANG_POSE_OPTIONS.slice(0, 4);
                const isPresetPose = presetPoses.some((p) => p === order.poseInstruction);
                const customPoseValue = isPresetPose ? "" : order.poseInstruction;
                return (
                  <div className="space-y-2">
                    <span className={SECTION_LABEL}>人物姿态</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {presetPoses.map((p) => {
                        const short = p.split("，")[0];
                        const active = order.poseInstruction === p;
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => props.onPatchOrder({ poseInstruction: p })}
                            className={[
                              "rounded-[6px] border px-2 py-1.5 text-[13px] transition-colors",
                              active
                                ? "border-[var(--sg-accent)] bg-[var(--sg-bg-card)] font-medium text-[var(--sg-text)]"
                                : "border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
                            ].join(" ")}
                          >
                            {short}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      aria-label="自定义动作提示词"
                      rows={2}
                      value={customPoseValue}
                      onChange={(e) => {
                        const next = e.target.value;
                        props.onPatchOrder({
                          poseInstruction: next === "" ? SHIGUANG_POSE_OPTIONS[0] : next,
                        });
                      }}
                      placeholder="自定义动作提示词（如：双手背在身后俏皮歪头、单手轻提裙摆）"
                      className={[
                        "w-full resize-none rounded-[6px] border px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:outline-none",
                        !isPresetPose && customPoseValue.trim()
                          ? "border-[var(--sg-accent)] bg-[var(--sg-bg-card)]"
                          : "border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] focus:border-[var(--sg-accent)] focus:bg-[var(--sg-bg-card)]",
                      ].join(" ")}
                    />
                  </div>
                );
              })()}

              {props.unconfirmedFigure === undefined ? (
                <button
                  type="button"
                  disabled={generationDisabled}
                  onClick={() => props.onRunAiFigure(figureKind)}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-[7px] bg-[var(--sg-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)] disabled:opacity-45"
                >
                  <Sparkles className="h-4 w-4 text-[var(--sg-primary-icon)]" />
                  <span>
                    {props.aiBusyLabel || (figureKind === "matting" ? "AI 锁姿抠出人物" : "AI 生成全身照")}
                  </span>
                </button>
              ) : (
                <div className="space-y-2 rounded-[8px] border border-[var(--sg-accent-border)] px-3 py-2 text-[13px] text-[var(--sg-text-secondary)]">
                  <p role="status">
                    这次等待时间过长，暂未收到结果，可能是生成服务此刻比较忙。请稍等片刻，没有结果再点下方重新生成；如担心重复计费，请把排障编号发给管理员。
                    {props.unconfirmedFigure && <span className="block">排障编号 {props.unconfirmedFigure}</span>}
                  </p>
                  <details className="space-y-2">
                    <summary className="cursor-pointer text-[var(--sg-accent-text)]">重新生成</summary>
                    <button
                      type="button"
                      disabled={generationDisabled}
                      onClick={() => props.onRunAiFigure(figureKind, true)}
                      className="rounded-[6px] border border-[var(--sg-border-strong)] px-2.5 py-1.5 disabled:opacity-45"
                    >
                      仍要重新生成（可能重复计费）
                    </button>
                  </details>
                </div>
              )}
            </div>
          )}

          {normalizedFigTab === "second" && (
            <div className="space-y-2">
              <label
                data-drop-zone="shiguang-figure-cutout"
                data-drop-active={cutoutDrop.isDragOver ? "true" : undefined}
                {...cutoutDrop.dropHandlers}
                className={[
                  "relative flex cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-dashed px-3 py-3 text-[13px] font-medium text-[var(--sg-text)] transition-colors",
                  cutoutDrop.isDragOver
                    ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                    : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]",
                ].join(" ")}
              >
                <input
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadDirectCutoutFile(f, false);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[var(--sg-accent-text)]" />
                <span>上传已抠透明 PNG</span>
                {cutoutDrop.isDragOver && <ShiguangDropOverlay label="松手上传透明图" />}
              </label>

              {(order.mainPhotoUrl || order.secondRefUrl) && (
                <button
                  type="button"
                  onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
                >
                  <Scissors className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
                  <span>手动圈选 / 画笔抠图</span>
                </button>
              )}
            </div>
          )}

          {order.cutoutDataUrl && (
            <div className="space-y-3 border-t border-[var(--sg-border-subtle)] pt-3.5">
              <div className="space-y-2 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
                <span className={SECTION_LABEL}>文字调整框外人物</span>
                <textarea
                  aria-label="框外人物文字调整要求"
                  rows={2}
                  value={textEditInstruction}
                  onChange={(e) => setTextEditInstruction(e.target.value)}
                  placeholder="例如：把高跟鞋换成白色平底鞋，其他保持不变"
                  className="w-full resize-none rounded-[6px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] leading-[1.4] text-[var(--sg-text-muted)]">
                    以当前框外人物为主图、整张成片为参考，只重新生成框外人物，点一次生成一次。
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(props.aiBusyLabel) || !textEditInstruction.trim()}
                    onClick={() => props.onRunAiTextEdit(textEditInstruction)}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)] disabled:opacity-45"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
                    <span>按文字调整</span>
                  </button>
                </div>
              </div>

              <CompactSlider
                label="人物高度"
                value={order.placement.heightPct}
                min={25}
                max={85}
                step={0.1}
                unit="%"
                onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, heightPct: v } })}
              />

              <CompactSlider
                label="左右位置"
                value={order.placement.gapPct}
                min={-10}
                max={25}
                step={0.5}
                formatValue={(v) =>
                  Math.abs(v) < 0.05
                    ? "紧贴画框"
                    : v > 0
                      ? `右移 ${v.toFixed(1)}%`
                      : `左移 ${Math.abs(v).toFixed(1)}%`
                }
                onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, gapPct: v } })}
              />

              <div className="space-y-1">
                <CompactSlider
                  label="上下位置"
                  value={order.placement.footOffsetPct}
                  min={-10}
                  max={6}
                  step={0.5}
                  formatValue={(v) =>
                    v === 0 ? "自动贴地" : v > 0 ? `下移 ${v.toFixed(1)}%` : `上移 ${Math.abs(v).toFixed(1)}%`
                  }
                  onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, footOffsetPct: v } })}
                />
                {order.placement.footOffsetPct !== 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => props.onPatchOrder({ placement: { ...order.placement, footOffsetPct: 0 } })}
                      className="text-[12.5px] font-medium text-[var(--sg-accent-text)] hover:underline"
                    >
                      恢复自动贴地
                    </button>
                  </div>
                )}
              </div>

              <WarmCheckToggle
                checked={order.placement.mirror}
                onChange={(checked) => props.onPatchOrder({ placement: { ...order.placement, mirror: checked } })}
                label="水平翻转框外人物"
              />

              <details open={showCutoutWarn} className="rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
                <summary className="cursor-pointer select-none text-[13px] font-medium text-[var(--sg-text-secondary)]">
                  边缘细修与底色查边
                </summary>
                <div className="mt-2.5 space-y-2.5">
                  {showCutoutWarn && cutoutQc?.issues?.[0] && (
                    <p className="text-[13px] text-[var(--sg-warn-text)]">{cutoutQc.issues[0]}</p>
                  )}
                  <SegmentedPills<ShiguangCutoutPreviewBg>
                    ariaLabel="查边底色"
                    columns={3}
                    value={order.cutoutPreviewBg}
                    onChange={(bg) => props.onPatchOrder({ cutoutPreviewBg: bg })}
                    options={[
                      { value: "wall", label: "实墙" },
                      { value: "black", label: "黑底" },
                      { value: "white", label: "白底" },
                    ]}
                  />
                  <CompactSlider
                    label="去白边"
                    value={order.edgeRefine.shrinkPx}
                    min={0}
                    max={6}
                    unit="px"
                    onChange={(v) => handleEdgeRefine({ shrinkPx: v })}
                  />
                  <CompactSlider
                    label="边缘羽化"
                    value={order.edgeRefine.featherPx}
                    min={0}
                    max={6}
                    unit="px"
                    onChange={(v) => handleEdgeRefine({ featherPx: v })}
                  />
                  {(order.mainPhotoUrl || order.secondRefUrl) && (
                    <button
                      type="button"
                      onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")}
                      className="w-full rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] py-1.5 text-[13px] text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
                    >
                      画笔修补边缘
                    </button>
                  )}
                </div>
              </details>
            </div>
          )}
        </>
      )}
    </div>
  );
}
