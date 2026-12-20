"use client";

import React from "react";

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
  const checkedBg = tone === "green" ? "#3F7A49" : "#38261B";
  const checkedBorder = tone === "green" ? "#34693E" : "#38261B";

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{ colorScheme: "light" }}
      className={[
        "flex w-full items-start gap-2.5 text-left transition-opacity disabled:cursor-not-allowed disabled:opacity-50",
        className,
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors"
        style={{
          backgroundColor: checked ? checkedBg : "#FFFFFF",
          borderColor: checked ? checkedBorder : "#D6C9B8",
        }}
      >
        {checked && (
          <svg
            viewBox="0 0 12 10"
            className="h-3 w-3"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M1.5 5.2L4.4 8.1L10.5 1.8" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-[13px] font-medium leading-[1.4] text-[#2E221B]">
          {label}
        </span>
        {description && (
          <span className="block text-[13px] leading-[1.4] text-[#6E5E53]">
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
      style={{ colorScheme: "light" }}
      className={[
        "grid gap-1.5 rounded-[8px] border border-[#E5DDD2] bg-[#F4EEE6] p-1",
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
              "rounded-[6px] border px-2.5 py-1.5 text-center text-[13px] font-medium leading-[1.3] transition-all",
              active
                ? "border-[#895533] bg-[#FFFFFF] text-[#241A14] shadow-[0_1px_2px_rgba(56,38,27,0.08)]"
                : "border-transparent bg-transparent text-[#6A5A4E] hover:bg-[#FAF6F0] hover:text-[#2E221B]",
            ].join(" ")}
          >
            <span>{opt.label}</span>
            {opt.badge && (
              <span className="ml-1 inline-block rounded-[4px] bg-[#F2E6D7] px-1 text-[13px] text-[#7D4B26]">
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
  readonly className?: string;
}) {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;

  return (
    <div style={{ colorScheme: "light" }} className={["space-y-1", className].join(" ")}>
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="text-[#4A3A30]">{label}</span>
        <span className="shrink-0 font-medium tabular-nums text-[#2E221B]">{display}</span>
      </div>
      <div className="relative flex h-5 items-center">
        <div className="h-[4px] w-full overflow-hidden rounded-full bg-[#E5DCD0]">
          <div className="h-full rounded-full bg-[#7A4D2E]" style={{ width: `${pct}%` }} />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-[#7A4D2E] bg-[#FFFFFF] shadow-sm"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
    </div>
  );
}
