"use client";

import React, { useState } from "react";
import { Pipette } from "lucide-react";
import { SHIGUANG_INK_SWATCHES } from "@/data/shiguang-catalog";
import {
  normalizeHexColor,
  pickColorWithEyeDropper,
  useEyeDropperSupported,
} from "@/lib/color-picker";

export interface ShiguangInkColorPickerProps {
  readonly label: string;
  readonly value: string;
  readonly officialInkHex: string;
  readonly showSmartModes?: boolean;
  readonly allowOriginal?: boolean;
  readonly onChange: (nextValue: string) => void;
}

export function ShiguangInkColorPicker({
  label,
  value,
  officialInkHex,
  showSmartModes = false,
  allowOriginal = false,
  onChange,
}: ShiguangInkColorPickerProps) {
  const eyeDropperReady = useEyeDropperSupported();
  const [hexDraft, setHexDraft] = useState<string | null>(null);

  const normalizedValue = value.startsWith("#") ? normalizeHexColor(value) : null;
  const resolvedHex = normalizedValue ?? normalizeHexColor(officialInkHex) ?? "#342118";
  const matchedSwatch = normalizedValue
    ? SHIGUANG_INK_SWATCHES.find((s) => s.value.toUpperCase() === normalizedValue)
    : undefined;
  const isCustomHex = Boolean(normalizedValue && !matchedSwatch);

  const activeCaption =
    value === "preset"
      ? "样片官配"
      : value === "auto"
        ? "随墙自动"
        : value === "original"
          ? "原签名色"
          : matchedSwatch?.label ?? resolvedHex;

  const displayHexInput = hexDraft !== null ? hexDraft : resolvedHex;

  const commitHexDraft = (raw: string) => {
    const parsed = normalizeHexColor(raw);
    if (parsed) onChange(parsed);
    setHexDraft(null);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-[var(--sg-text)]">{label}</span>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--sg-text-muted)]">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/25 dark:border-white/25"
            style={{
              background:
                value === "auto"
                  ? "linear-gradient(135deg, #3A2A1F 50%, #E7D2B5 50%)"
                  : value === "original"
                    ? "conic-gradient(#D97757, #EAB308, #4D9E7A, #5B8FD9, #D97757)"
                    : resolvedHex,
            }}
          />
          <span className="tabular-nums">{activeCaption}</span>
        </span>
      </div>

      {showSmartModes && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            aria-pressed={value === "preset"}
            onClick={() => {
              setHexDraft(null);
              onChange("preset");
            }}
            className={[
              "flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[13px] transition-colors",
              value === "preset"
                ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
                : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)]",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-full border border-black/25 dark:border-white/25"
              style={{ backgroundColor: normalizeHexColor(officialInkHex) ?? "#342118" }}
            />
            <span className="truncate">样片官配</span>
          </button>

          <button
            type="button"
            aria-pressed={value === "auto"}
            onClick={() => {
              setHexDraft(null);
              onChange("auto");
            }}
            className={[
              "flex items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[13px] transition-colors",
              value === "auto"
                ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
                : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)]",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-full border border-black/25 dark:border-white/25"
              style={{ background: "linear-gradient(135deg, #3A2A1F 50%, #E7D2B5 50%)" }}
            />
            <span className="truncate">随墙自动</span>
          </button>
        </div>
      )}

      {allowOriginal && (
        <button
          type="button"
          aria-pressed={value === "original"}
          onClick={() => {
            setHexDraft(null);
            onChange("original");
          }}
          className={[
            "flex w-full items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
            value === "original"
              ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] font-medium text-[var(--sg-text)]"
              : "border-[var(--sg-border)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-border-strong)]",
          ].join(" ")}
        >
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 rounded-full border border-black/25 dark:border-white/25"
            style={{ background: "conic-gradient(#D97757, #EAB308, #4D9E7A, #5B8FD9, #D97757)" }}
          />
          <span>保留上传签名原色</span>
        </button>
      )}

      <div
        role="group"
        aria-label={`${label}常用色板`}
        className="grid grid-cols-6 gap-1.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2"
      >
        {SHIGUANG_INK_SWATCHES.map((swatch) => {
          const active = normalizedValue === swatch.value.toUpperCase();
          return (
            <button
              key={swatch.value}
              type="button"
              title={swatch.label}
              aria-label={swatch.label}
              aria-pressed={active}
              onClick={() => {
                setHexDraft(null);
                onChange(swatch.value);
              }}
              className={[
                "mx-auto h-6 w-6 rounded-full border transition-transform hover:scale-110 focus:outline-none",
                active
                  ? "scale-105 border-[var(--sg-accent)] ring-2 ring-[var(--sg-accent)] ring-offset-1 ring-offset-[var(--sg-bg-subtle)]"
                  : "border-black/25 dark:border-white/25",
              ].join(" ")}
              style={{ backgroundColor: swatch.value }}
            />
          );
        })}
      </div>

      <div className="flex items-center gap-1.5">
        <label
          title="自由选色"
          className={[
            "relative flex h-8 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[6px] border transition-colors",
            isCustomHex
              ? "border-[var(--sg-accent)] ring-1 ring-[var(--sg-accent)]"
              : "border-[var(--sg-border-strong)] hover:border-[var(--sg-accent)]",
          ].join(" ")}
          style={{ backgroundColor: resolvedHex }}
        >
          <input
            type="color"
            aria-label={`${label}自定义取色`}
            value={resolvedHex}
            onChange={(e) => {
              const next = normalizeHexColor(e.target.value);
              if (next) {
                setHexDraft(null);
                onChange(next);
              }
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>

        <input
          type="text"
          aria-label={`${label}色值`}
          value={displayHexInput}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => {
            const raw = e.target.value;
            setHexDraft(raw);
            if (/^#?[0-9a-fA-F]{6}$/.test(raw.trim())) {
              const parsed = normalizeHexColor(raw);
              if (parsed) onChange(parsed);
            }
          }}
          onBlur={() => {
            if (hexDraft !== null) commitHexDraft(hexDraft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hexDraft !== null) {
              commitHexDraft(hexDraft);
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              setHexDraft(null);
              e.currentTarget.blur();
            }
          }}
          placeholder="#342118"
          className="h-8 min-w-0 flex-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] px-2.5 font-mono text-[12.5px] uppercase text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none"
        />

        {eyeDropperReady && (
          <button
            type="button"
            title="吸管取色（从画面吸取颜色）"
            aria-label={`${label}吸管取色`}
            onClick={() => {
              void pickColorWithEyeDropper().then((picked) => {
                if (picked) {
                  setHexDraft(null);
                  onChange(picked);
                }
              });
            }}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
          >
            <Pipette className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
