"use client";
/* eslint-disable @next/next/no-img-element */

import React from "react";
import { RotateCcw, Upload } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangFrameById,
  getShiguangStyleById,
  SHIGUANG_COPY_SCALE_MAX,
  SHIGUANG_COPY_SCALE_MIN,
  SHIGUANG_FRAME_COLOR_SWATCHES,
  SHIGUANG_FRAME_PRESETS,
  SHIGUANG_WALL_TINT_SWATCHES,
} from "@/data/shiguang-catalog";
import {
  hasCustomFrameTone,
  hasCustomWallTone,
  normalizeHexColor,
  resolveEffectiveFrameColors,
  rgbToHex,
  SHIGUANG_FRAME_SHADE_MAX,
  SHIGUANG_FRAME_SHADE_MIN,
  SHIGUANG_WALL_SHADE_MAX,
  SHIGUANG_WALL_SHADE_MIN,
} from "@/lib/shiguang-tone";
import { isLeftMountAtPreset } from "@/lib/shiguang-wall-warp";
import type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangInkColorPicker } from "./ShiguangInkColorPicker";
import { ShiguangCopyTextFields } from "./ShiguangCopyTextFields";
import { getShiguangCopyTextLayout } from "@/data/shiguang-copy-text";
import { CompactSlider, SegmentedPills, ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";

export function ShiguangStepWallCopyControls(props: ShiguangStepControlsProps) {
  const { order } = props;
  const customCopyDrop = useShiguangPhotoDrop(props.onUploadCustomCopyFile);
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const copyTemplate =
    order.copy.kind === "stock" ? getShiguangCopyByNo(order.copy.copyNo) : null;
  const copyTextLayout =
    order.copy.kind === "stock" ? getShiguangCopyTextLayout(order.copy.copyNo) : null;
  const framePreset = getShiguangFrameById(order.framePresetId);
  const effectiveFrame = resolveEffectiveFrameColors(framePreset, order.frameTone);

  const wallTintHex = normalizeHexColor(order.wallTone?.tintHex);
  const wallShade = order.wallTone?.shade ?? 0;
  const wallToneActive = hasCustomWallTone(order.wallTone);
  const wallPickerValue =
    wallTintHex ??
    rgbToHex(style.wallToneRgb[0], style.wallToneRgb[1], style.wallToneRgb[2]);

  const frameColorHex = normalizeHexColor(order.frameTone?.colorHex);
  const frameShade = order.frameTone?.shade ?? 0;
  const frameToneActive = hasCustomFrameTone(order.frameTone);
  const framePickerValue = frameColorHex ?? framePreset.frontHex;

  const patchWallTone = (nextTint: string | undefined, nextShade: number) => {
    const cleanTint = normalizeHexColor(nextTint) ?? undefined;
    if (!cleanTint && nextShade === 0) {
      props.onPatchOrder({ wallTone: undefined });
      return;
    }
    props.onPatchOrder({ wallTone: { tintHex: cleanTint, shade: nextShade } });
  };

  const patchFrameTone = (nextColor: string | undefined, nextShade: number) => {
    const cleanColor = normalizeHexColor(nextColor) ?? undefined;
    if (!cleanColor && nextShade === 0) {
      props.onPatchOrder({ frameTone: undefined });
      return;
    }
    props.onPatchOrder({ frameTone: { colorHex: cleanColor, shade: nextShade } });
  };

  return (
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

        <div className="space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
              背景调色与深浅
            </span>
            {wallToneActive && (
              <button
                type="button"
                onClick={() => props.onPatchOrder({ wallTone: undefined })}
                className="inline-flex items-center gap-1 text-[12.5px] text-[var(--sg-accent-text)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>复位</span>
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => patchWallTone(undefined, wallShade)}
              aria-pressed={!wallTintHex}
              className={[
                "h-6 rounded-[5px] border px-2 text-[12px] font-medium transition-colors",
                !wallTintHex
                  ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] text-[var(--sg-text)]"
                  : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
              ].join(" ")}
            >
              原色
            </button>
            {SHIGUANG_WALL_TINT_SWATCHES.map((sw) => {
              const active = wallTintHex === sw.hex;
              return (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.label}
                  aria-label={`背景调色：${sw.label}`}
                  aria-pressed={active}
                  onClick={() => patchWallTone(sw.hex, wallShade)}
                  className={[
                    "h-6 w-6 rounded-[5px] border transition-transform hover:scale-105",
                    active
                      ? "border-[var(--sg-accent)] ring-2 ring-[var(--sg-accent)] ring-offset-1 ring-offset-[var(--sg-bg-subtle)]"
                      : "border-[var(--sg-border-strong)]",
                  ].join(" ")}
                  style={{ backgroundColor: sw.hex }}
                />
              );
            })}
            <label
              title="自定义背景颜色"
              className={[
                "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 text-[12px] transition-colors",
                wallTintHex && !SHIGUANG_WALL_TINT_SWATCHES.some((s) => s.hex === wallTintHex)
                  ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
                  : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-[3px] border border-[var(--sg-border-strong)]"
                style={{ backgroundColor: wallPickerValue }}
              />
              <span>取色</span>
              <input
                type="color"
                aria-label="自定义背景颜色"
                value={wallPickerValue}
                onChange={(e) => patchWallTone(e.target.value, wallShade)}
                className="sr-only"
              />
            </label>
          </div>
          <CompactSlider
            label="背景深浅"
            value={wallShade}
            min={SHIGUANG_WALL_SHADE_MIN}
            max={SHIGUANG_WALL_SHADE_MAX}
            step={1}
            formatValue={(v) => (v === 0 ? "原亮度" : v > 0 ? `浅 +${v}` : `深 ${v}`)}
            onChange={(v) => patchWallTone(wallTintHex ?? undefined, v)}
          />
        </div>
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

        {order.copy.kind === "stock" && copyTextLayout && props.onPatchCopyText && (
          <ShiguangCopyTextFields
            layout={copyTextLayout}
            override={order.copy.text}
            onPatch={props.onPatchCopyText}
          />
        )}

        {order.copy.kind === "custom" && (
          <label
            data-drop-zone="shiguang-custom-copy"
            data-drop-active={customCopyDrop.isDragOver ? "true" : undefined}
            {...customCopyDrop.dropHandlers}
            className={[
              "relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed p-3.5 text-center transition-colors",
              customCopyDrop.isDragOver
                ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]",
            ].join(" ")}
          >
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
            {customCopyDrop.isDragOver && <ShiguangDropOverlay label="松手上传文案稿" />}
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
            <CompactSlider
              label="文案大小"
              value={order.mount.scalePct}
              min={SHIGUANG_COPY_SCALE_MIN}
              max={SHIGUANG_COPY_SCALE_MAX}
              unit="%"
              onChange={(v) => props.onPatchOrder({ mount: { ...order.mount, scalePct: v } })}
            />
            <div className="border-t border-[var(--sg-border)] pt-2.5">
              <ShiguangInkColorPicker
                label="文字颜色"
                value={order.mount.inkChoice}
                officialInkHex={style.ink}
                showSmartModes
                onChange={(nextInk) => props.onPatchOrder({ mount: { ...order.mount, inkChoice: nextInk } })}
              />
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2.5 border-t border-[var(--sg-border-subtle)] pt-3.5">
        <span className="block text-[14px] font-semibold text-[var(--sg-text)]">画框款式</span>
        <div className="grid grid-cols-2 gap-1.5">
          {SHIGUANG_FRAME_PRESETS.map((fp) => {
            const active = order.framePresetId === fp.id;
            return (
              <button
                key={fp.id}
                type="button"
                onClick={() => props.onPatchOrder({ framePresetId: fp.id, frameTone: undefined })}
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

        <div className="space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
              画框颜色与深浅
            </span>
            {frameToneActive && (
              <button
                type="button"
                onClick={() => props.onPatchOrder({ frameTone: undefined })}
                className="inline-flex items-center gap-1 text-[12.5px] text-[var(--sg-accent-text)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>复位</span>
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SHIGUANG_FRAME_COLOR_SWATCHES.map((sw) => {
              const active = frameColorHex === sw.hex;
              return (
                <button
                  key={sw.hex}
                  type="button"
                  title={sw.label}
                  aria-label={`画框颜色：${sw.label}`}
                  aria-pressed={active}
                  onClick={() => patchFrameTone(sw.hex, frameShade)}
                  className={[
                    "h-6 w-6 rounded-[5px] border transition-transform hover:scale-105",
                    active
                      ? "border-[var(--sg-accent)] ring-2 ring-[var(--sg-accent)] ring-offset-1 ring-offset-[var(--sg-bg-subtle)]"
                      : "border-[var(--sg-border-strong)]",
                  ].join(" ")}
                  style={{ backgroundColor: sw.hex }}
                />
              );
            })}
            <label
              title="自定义画框颜色"
              className={[
                "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 text-[12px] transition-colors",
                frameColorHex && !SHIGUANG_FRAME_COLOR_SWATCHES.some((s) => s.hex === frameColorHex)
                  ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
                  : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)] hover:text-[var(--sg-text)]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-[3px] border border-[var(--sg-border-strong)]"
                style={{ backgroundColor: effectiveFrame.frontHex }}
              />
              <span>取色</span>
              <input
                type="color"
                aria-label="自定义画框颜色"
                value={framePickerValue}
                onChange={(e) => patchFrameTone(e.target.value, frameShade)}
                className="sr-only"
              />
            </label>
          </div>
          <CompactSlider
            label="画框深浅"
            value={frameShade}
            min={SHIGUANG_FRAME_SHADE_MIN}
            max={SHIGUANG_FRAME_SHADE_MAX}
            step={1}
            formatValue={(v) => (v === 0 ? "默认" : v > 0 ? `浅 +${v}` : `深 ${v}`)}
            onChange={(v) => patchFrameTone(frameColorHex ?? undefined, v)}
          />
        </div>
      </div>
    </div>
  );
}
