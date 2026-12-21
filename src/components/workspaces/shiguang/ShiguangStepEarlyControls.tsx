"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  SHIGUANG_FRAME_PRESETS,
  type ShiguangFrameFitMode,
  type ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { isLeftMountAtPreset } from "@/lib/shiguang-wall-warp";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills } from "./ShiguangWarmPrimitives";

export function ShiguangStepEarlyControls(props: ShiguangStepControlsProps) {
  const { stepId, order, jevState, rawPool } = props;
  const [probedDims, setProbedDims] = useState<{ readonly url: string; readonly w: number; readonly h: number } | null>(null);

  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const activeRawIdx = order.mainPhotoRawId ? rawPool.findIndex((r) => r.id === order.mainPhotoRawId) : -1;
  const rawMatch = activeRawIdx >= 0 ? rawPool[activeRawIdx] : undefined;

  const mainDims =
    rawMatch && rawMatch.width > 0 && rawMatch.height > 0
      ? { w: rawMatch.width, h: rawMatch.height }
      : probedDims && probedDims.url === order.mainPhotoUrl
        ? { w: probedDims.w, h: probedDims.h }
        : null;
  const isLowRes = Boolean(mainDims && (Math.min(mainDims.w, mainDims.h) < 1200 || Math.max(mainDims.w, mainDims.h) < 1600));

  const copyTemplate = order.copy.kind === "stock" ? getShiguangCopyByNo(order.copy.copyNo) : null;

  return (
    <>
      {stepId === "photo" && (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">框内照片</h3>

          {order.mainPhotoUrl && !rawMatch && (
            <img
              src={order.mainPhotoUrl}
              alt=""
              className="hidden"
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (w > 0 && h > 0) setProbedDims({ url: order.mainPhotoUrl, w, h });
              }}
            />
          )}

          {!order.mainPhotoUrl ? (
            <div className="space-y-2.5">
              {rawPool.length > 0 && (
                <button
                  type="button"
                  onClick={() => props.onOpenRawPickerModal("main")}
                  className="flex w-full items-center justify-between rounded-[8px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3.5 py-3 text-left transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-accent-soft-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 shrink-0 text-[var(--sg-accent-text)]" />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--sg-text)]">从客单原片选图</div>
                      <div className="text-[13px] tabular-nums text-[var(--sg-text-secondary)]">本单共 {rawPool.length} 张照片</div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--sg-accent-text)]" />
                </button>
              )}

              <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-3 py-5 text-center transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadMainFile(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[var(--sg-accent-text)]" />
                <span className="text-[13.5px] font-medium text-[var(--sg-text)]">
                  {rawPool.length > 0 ? "或从电脑上传照片" : "选择照片放入画框"}
                </span>
                <span className="text-[13px] text-[var(--sg-text-muted)]">也可直接将照片拖入右侧画框</span>
              </label>
            </div>
          ) : (
            <>
              <div className="space-y-2 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="h-14 w-11 shrink-0 overflow-hidden rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-canvas-well)]">
                    <ThumbnailImg
                      src={rawMatch ? rawMatch.dataUrl : order.mainPhotoUrl}
                      maxSide={180}
                      alt={order.mainPhotoName}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--sg-text)]">
                      {order.mainPhotoName || "已导入原片"}
                    </div>
                    {activeRawIdx >= 0 && (
                      <div className="text-[13px] tabular-nums text-[var(--sg-text-muted)]">
                        第 {activeRawIdx + 1} / {rawPool.length} 张
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {rawPool.length > 1 && activeRawIdx >= 0 && (
                    <div className="inline-flex items-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)]">
                      <button
                        type="button"
                        disabled={activeRawIdx <= 0}
                        onClick={() => props.onPickMainFromRaw(rawPool[activeRawIdx - 1])}
                        title="上一张原片"
                        aria-label="上一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-35"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="h-4 w-[1px] bg-[var(--sg-border)]" />
                      <button
                        type="button"
                        disabled={activeRawIdx >= rawPool.length - 1}
                        onClick={() => props.onPickMainFromRaw(rawPool[activeRawIdx + 1])}
                        title="下一张原片"
                        aria-label="下一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-35"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {rawPool.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => props.onOpenRawPickerModal("main")}
                      className="h-8 flex-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
                    >
                      换客单图 ({rawPool.length})
                    </button>
                  ) : null}

                  <label className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) props.onUploadMainFile(f);
                        e.target.value = "";
                      }}
                    />
                    <span>{rawPool.length > 0 ? "上传" : "更换照片"}</span>
                  </label>
                </div>
              </div>

              {isLowRes && mainDims && (
                <div className="flex items-start gap-2 rounded-[7px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-2.5 py-2 text-[13px] text-[var(--sg-warn-text)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>照片分辨率偏低（{mainDims.w}×{mainDims.h}），印刷建议换大图。</span>
                </div>
              )}

              <div>
                <span className={SECTION_LABEL}>人数</span>
                <SegmentedPills<ShiguangPeopleKind>
                  ariaLabel="人数"
                  value={order.peopleKind}
                  onChange={(val) =>
                    props.onPatchOrder({
                      peopleKind: val,
                      frameFit: val === "group" ? "contain" : order.frameFit,
                    })
                  }
                  options={[
                    { value: "single", label: "单人" },
                    { value: "group", label: "合影" },
                  ]}
                />
              </div>

              {order.peopleKind === "group" && (
                <div>
                  <label className={SECTION_LABEL} htmlFor="sg-who">
                    对望主角描述
                  </label>
                  <input
                    id="sg-who"
                    type="text"
                    maxLength={80}
                    value={order.groupProtagonistNote}
                    onChange={(e) => props.onPatchOrder({ groupProtagonistNote: e.target.value })}
                    placeholder="如：左一穿红裙的女孩"
                    className={INPUT_FIELD}
                  />
                </div>
              )}

              <div>
                <span className={SECTION_LABEL}>画面朝向</span>
                <SegmentedPills<"right" | "left">
                  ariaLabel="画面朝向"
                  value={order.faceDirection === "left" ? "left" : "right"}
                  onChange={(val) => props.onPatchOrder({ faceDirection: val })}
                  options={[
                    { value: "right", label: "原向" },
                    { value: "left", label: "水平镜像" },
                  ]}
                />
                {order.faceDirection === "left" && jevState?.prefill?.hasReadableTextRisk && (
                  <p className="mt-1.5 text-[13px] text-[var(--sg-warn-text)]">
                    留意画面中的文字或数字镜像后是否反写。
                  </p>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[var(--sg-text-secondary)]">画框裁切</span>
                  {order.frameFit === "cover" &&
                    (order.frameCrop.zoom !== 1 ||
                      order.frameCrop.panX !== 0 ||
                      order.frameCrop.panY !== -0.15) && (
                      <button
                        type="button"
                        onClick={() => props.onPatchOrder({ frameCrop: { panX: 0, panY: -0.15, zoom: 1 } })}
                        className="inline-flex items-center gap-1 text-[13px] text-[var(--sg-accent-text)] hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>重置</span>
                      </button>
                    )}
                </div>
                <SegmentedPills<ShiguangFrameFitMode>
                  ariaLabel="画框裁切"
                  value={order.frameFit}
                  onChange={(val) => props.onPatchOrder({ frameFit: val })}
                  options={[
                    { value: "cover", label: "铺满画框" },
                    { value: "contain", label: "完整留边" },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      )}

      {stepId === "wall-copy" && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">光影墙</h3>
              {order.wall.kind === "custom" ? (
                <button
                  type="button"
                  onClick={props.onRevertBuiltinWall}
                  className="text-[13px] text-[var(--sg-accent-text)] hover:underline"
                >
                  还原预设墙
                </button>
              ) : (
                <label className="cursor-pointer text-[13px] text-[var(--sg-accent-text)] hover:underline">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) props.onUploadCustomWallFile(f);
                      e.target.value = "";
                    }}
                  />
                  自定义空墙
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={props.onOpenWallModal}
              className="flex w-full items-center justify-between gap-2.5 rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] p-2 text-left transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={
                    order.wall.kind === "custom" && order.wall.customWallUrl
                      ? order.wall.customWallUrl
                      : style.thumbUrl
                  }
                  alt={style.label}
                  className="h-11 w-20 shrink-0 rounded-[4px] border border-[var(--sg-border)] object-cover"
                />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[var(--sg-text)]">
                    {order.wall.kind === "custom"
                      ? order.wall.customWallName || "自定义空墙"
                      : `${style.id} ${style.label}`}
                  </div>
                  <div className="text-[13px] text-[var(--sg-text-muted)]">{style.group}</div>
                </div>
              </div>
              <span className="shrink-0 pr-1 text-[13px] font-medium text-[var(--sg-accent-text)]">更换</span>
            </button>
          </div>

          <div className="space-y-2 border-t border-[var(--sg-border-subtle)] pt-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[var(--sg-text)]">左墙文案</span>
              {order.copy.kind === "stock" && order.copy.copyNo !== style.recommendedCopyNo && (
                <button
                  type="button"
                  onClick={props.onMatchOfficialCopy}
                  className="text-[13px] text-[var(--sg-accent-text)] hover:underline"
                >
                  恢复官配
                </button>
              )}
            </div>

            <SegmentedPills<"stock" | "custom" | "none">
              ariaLabel="文案模式"
              columns={3}
              value={order.copy.kind}
              onChange={(mode) => {
                if (mode === "stock") props.onPatchOrder({ copy: { kind: "stock", copyNo: style.recommendedCopyNo } });
                else if (mode === "none") props.onPatchOrder({ copy: { kind: "none" } });
                else
                  props.onPatchOrder({
                    copy: { kind: "custom", maskDataUrl: "", sourceName: "", width: 1, height: 1 },
                  });
              }}
              options={[
                { value: "stock", label: "预设文案" },
                { value: "custom", label: "自备稿" },
                { value: "none", label: "无文案" },
              ]}
            />

            {order.copy.kind === "stock" && copyTemplate && (
              <button
                type="button"
                onClick={props.onOpenCopyModal}
                className="flex w-full items-center justify-between rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3 py-2.5 text-left transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[var(--sg-text)]">
                    {copyTemplate.no} · {copyTemplate.label}
                  </div>
                  <div className="text-[13px] text-[var(--sg-text-muted)]">{copyTemplate.audienceNote}</div>
                </div>
                <span className="shrink-0 text-[13px] font-medium text-[var(--sg-accent-text)]">选款</span>
              </button>
            )}

            {order.copy.kind === "custom" && (
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] p-3.5 text-center transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadCustomCopyFile(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[var(--sg-accent-text)]" />
                <span className="text-[13px] font-medium text-[var(--sg-text)]">
                  {order.copy.sourceName || "上传白底黑字或透明底文案稿"}
                </span>
              </label>
            )}

            {order.copy.kind !== "none" && (
              <div className="space-y-2 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
                    墙面贴合 · 画布可直接拖调
                  </span>
                  {!isLeftMountAtPreset(order) && (
                    <button
                      type="button"
                      onClick={props.onResetMountToPreset}
                      className="inline-flex items-center gap-1 text-[12.5px] text-[var(--sg-accent-text)] hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>复位</span>
                    </button>
                  )}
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
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--sg-border-subtle)] pt-3.5">
            <span className="block text-[14px] font-semibold text-[var(--sg-text)]">画框款式</span>
            <div className="grid grid-cols-2 gap-1.5">
              {SHIGUANG_FRAME_PRESETS.map((fp) => {
                const active = order.framePresetId === fp.id;
                return (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => props.onPatchOrder({ framePresetId: fp.id })}
                    className={[
                      "flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[13px] transition-colors",
                      active
                        ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-semibold text-[var(--sg-text)]"
                        : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-[var(--sg-border-strong)]"
                      style={{ backgroundColor: fp.frontHex }}
                    />
                    <span className="truncate">{fp.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
