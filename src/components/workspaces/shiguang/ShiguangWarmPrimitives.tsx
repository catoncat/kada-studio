"use client";

import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { isFileDragTransfer } from "@/components/ui/dcc-primitives";

export function WarmCheckToggle({
  checked,
  onChange,
  label,
  description,
  tone = "warm",
  disabled = false,
  className = "",
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: React.ReactNode;
  readonly description?: string;
  readonly tone?: "warm" | "green";
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  const checkedBg = tone === "green" ? "var(--sg-ok)" : "var(--sg-primary-bg)";
  const checkedBorder = tone === "green" ? "var(--sg-ok)" : "var(--sg-primary-bg)";
  const checkStroke = tone === "green" ? "#FFFFFF" : "var(--sg-primary-fg)";

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={[
        "flex w-full items-start gap-2.5 text-left transition-opacity disabled:cursor-not-allowed disabled:opacity-50",
        className,
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors"
        style={{
          backgroundColor: checked ? checkedBg : "var(--sg-bg-input)",
          borderColor: checked ? checkedBorder : "var(--sg-border-strong)",
        }}
      >
        {checked && (
          <svg
            viewBox="0 0 12 10"
            className="h-3 w-3"
            fill="none"
            stroke={checkStroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M1.5 5.2L4.4 8.1L10.5 1.8" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-[13px] font-medium leading-[1.4] text-[var(--sg-text)]">
          {label}
        </span>
        {description && (
          <span className="block text-[12.5px] leading-[1.4] text-[var(--sg-text-muted)]">
            {description}
          </span>
        )}
      </span>
    </button>
  );
}

export interface SegmentedPillOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly badge?: string;
}

export function SegmentedPills<T extends string>({
  options,
  value,
  onChange,
  columns = 2,
  ariaLabel,
  className = "",
}: {
  readonly options: readonly SegmentedPillOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly columns?: 1 | 2 | 3 | 4;
  readonly ariaLabel?: string;
  readonly className?: string;
}) {
  const gridClass =
    columns === 1
      ? "grid-cols-1"
      : columns === 3
        ? "grid-cols-3"
        : columns === 4
          ? "grid-cols-4"
          : "grid-cols-2";

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={[
        "grid gap-1 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1",
        gridClass,
        className,
      ].join(" ")}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={[
              "rounded-[5px] border px-2.5 py-1.5 text-center text-[13px] font-medium leading-[1.3] transition-all",
              active
                ? "border-[var(--sg-accent-border)] bg-[var(--sg-bg-seg-active)] text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
                : "border-transparent bg-transparent text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]",
            ].join(" ")}
          >
            <span>{opt.label}</span>
            {opt.badge && (
              <span className="ml-1 inline-block rounded-[4px] bg-[var(--sg-accent-soft)] px-1 text-[12px] text-[var(--sg-accent-text)]">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CompactSlider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  formatValue,
  unit = "",
  disabled = false,
  className = "",
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
  readonly formatValue?: (v: number) => string;
  readonly unit?: string;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;

  return (
    <div className={["space-y-1", disabled ? "opacity-45" : "", className].join(" ")}>
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="text-[var(--sg-text-secondary)]">{label}</span>
        <span className="shrink-0 font-medium tabular-nums text-[var(--sg-text)]">{display}</span>
      </div>
      <div className="relative flex h-5 items-center">
        <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--sg-border-strong)]">
          <div className="h-full rounded-full bg-[var(--sg-accent)]" style={{ width: `${pct}%` }} />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-[var(--sg-accent)] bg-[var(--sg-bg-card)] shadow-sm"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          className={[
            "absolute inset-0 h-full w-full opacity-0",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
          ].join(" ")}
        />
      </div>
    </div>
  );
}

const ACCEPTED_SHIGUANG_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/pjpeg",
  "image/png",
  "image/webp",
]);
const ACCEPTED_SHIGUANG_IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp"]);

export function isAcceptedShiguangImageFile(file: File | null | undefined): file is File {
  if (!file) return false;
  const type = file.type.toLowerCase();
  if (type && type !== "application/octet-stream" && type !== "binary/octet-stream") {
    return ACCEPTED_SHIGUANG_IMAGE_TYPES.has(type);
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return ACCEPTED_SHIGUANG_IMAGE_EXTS.has(ext);
}

export function useShiguangPhotoDrop(onDropFile: (file: File, all: readonly File[]) => void) {
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (!isDragOver) return;
    const reset = () => {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    };
    window.addEventListener("drop", reset);
    window.addEventListener("dragend", reset);
    return () => {
      window.removeEventListener("drop", reset);
      window.removeEventListener("dragend", reset);
    };
  }, [isDragOver]);

  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!isFileDragTransfer(e.dataTransfer)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!isFileDragTransfer(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!isDragOver) setIsDragOver(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!isFileDragTransfer(e.dataTransfer)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!isFileDragTransfer(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      const files = [...(e.dataTransfer.files ?? [])];
      const file = files[0];
      if (!isAcceptedShiguangImageFile(file)) {
        toast.error("仅支持拖入 JPG、PNG 或 WebP 图片");
        return;
      }
      onDropFile(file, files.filter(isAcceptedShiguangImageFile));
    },
  };

  return { isDragOver, dropHandlers };
}

export function ShiguangDropOverlay({ label }: { readonly label: string }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 rounded-[inherit] border border-dashed border-[var(--sg-accent)] bg-[var(--sg-bg-card)]/90 px-2 text-[13px] font-semibold text-[var(--sg-accent-text)] backdrop-blur-[2px]"
    >
      <Upload className="h-4 w-4 shrink-0" />
      <span>{label}</span>
    </div>
  );
}
