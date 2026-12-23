"use client";

import React from "react";
import { RotateCcw } from "lucide-react";
import { getShiguangStyleById, SHIGUANG_WALL_TINT_SWATCHES, type ShiguangOrderState } from "@/data/shiguang-catalog";
import {
  hasCustomWallTone,
  normalizeHexColor,
  rgbToHex,
  SHIGUANG_WALL_SHADE_MAX,
  SHIGUANG_WALL_SHADE_MIN,
} from "@/lib/shiguang-tone";
import { CompactSlider } from "./ShiguangWarmPrimitives";

export function ShiguangWallToneControls({ order, onPatchOrder }: {
  readonly order: ShiguangOrderState;
  readonly onPatchOrder: (patch: Partial<ShiguangOrderState>) => void;
}) {
  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const wallTintHex = normalizeHexColor(order.wallTone?.tintHex);
  const wallShade = order.wallTone?.shade ?? 0;
  const wallToneActive = hasCustomWallTone(order.wallTone);
  const wallPickerValue = wallTintHex ?? rgbToHex(style.wallToneRgb[0], style.wallToneRgb[1], style.wallToneRgb[2]);

  const patchWallTone = (nextTint: string | undefined, nextShade: number) => {
    const cleanTint = normalizeHexColor(nextTint) ?? undefined;
    if (!cleanTint && nextShade === 0) {
      onPatchOrder({ wallTone: undefined });
      return;
    }
    onPatchOrder({ wallTone: { tintHex: cleanTint, shade: nextShade } });
  };

  return (
    <div className="space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
          背景调色与深浅
        </span>
        {wallToneActive && (
          <button
            type="button"
            onClick={() => onPatchOrder({ wallTone: undefined })}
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
  );
}
