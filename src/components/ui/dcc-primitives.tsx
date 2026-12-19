"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderUp,
  Loader2,
  RotateCcw,
} from "lucide-react";

/** Tiny local className joiner to avoid external runtime dependencies */
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* -------------------------------------------------------------------------- */
/* 1. PanelSection — 齐平折叠属性抽屉                                          */
/* -------------------------------------------------------------------------- */

export interface PanelSectionProps {
  title: string;
  badge?: React.ReactNode;
  rightAction?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function PanelSection({
  title,
  badge,
  rightAction,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
  bodyClassName,
}: PanelSectionProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;
  const contentId = useId();

  const toggle = useCallback(() => {
    const next = !isOpen;
    if (!isControlled) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  }, [isControlled, isOpen, onOpenChange]);

  return (
    <section
      className={cx(
        "border-b border-[#0B0B0C] bg-[#1B1B1D] text-[#E4E4E8]",
        className
      )}
    >
      <div className="flex h-[28px] items-center justify-between px-2.5 bg-[#1B1B1D] hover:bg-[#202023] transition-colors">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={contentId}
          onClick={toggle}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left py-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352] rounded-[2px]"
        >
          {isOpen ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-[#8E8E96]" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-[#686870]" />
          )}
          <span className="truncate text-[11px] font-medium tracking-[0.02em] text-[#C8C8D0]">
            {title}
          </span>
          {badge !== undefined && badge !== null && (
            <span className="dcc-mono inline-flex items-center px-1.5 py-[1px] text-[10px] leading-none rounded-[2px] bg-[#111113] border border-[#262629] text-[#9E9EA6]">
              {badge}
            </span>
          )}
        </button>
        {rightAction && (
          <div
            className="ml-2 flex shrink-0 items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {rightAction}
          </div>
        )}
      </div>

      {isOpen && (
        <div
          id={contentId}
          className={cx(
            "border-t border-[#222226] px-2.5 py-2 space-y-2",
            bodyClassName
          )}
        >
          {children}
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. ScrubSlider — E3 本地确定性像素/几何/3D 引擎专用专业滑块                 */
/*    ⚠️ 仅限 E3 引擎使用；严禁用于 E1 生成大模型捏造伪滑块！                  */
/* -------------------------------------------------------------------------- */

export interface ScrubSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  onChange: (value: number) => void;
  disabled?: boolean;
  className?: string;
}

function getStepPrecision(step: number): number {
  const s = step.toString();
  const idx = s.indexOf(".");
  return idx === -1 ? 0 : s.length - idx - 1;
}

function clampAndSnap(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, raw));
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  const precision = getStepPrecision(step);
  const fixed = Number(snapped.toFixed(precision));
  return Math.min(max, Math.max(min, fixed));
}

export function ScrubSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  unit,
  onChange,
  disabled = false,
  className,
}: ScrubSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const precision = getStepPrecision(step);

  const safeSpan = max - min > 0 ? max - min : 1;
  const ratio = Math.min(1, Math.max(0, (value - min) / safeSpan));
  const isBipolar = min < 0 && max > 0;
  const zeroRatio = isBipolar ? Math.min(1, Math.max(0, (0 - min) / safeSpan)) : 0;

  const formattedValue = Number.isFinite(value)
    ? value.toFixed(precision)
    : "0";

  const isModified =
    defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-6;

  const handleReset = useCallback(() => {
    if (disabled || defaultValue === undefined) return;
    onChange(clampAndSnap(defaultValue, min, max, step));
  }, [defaultValue, disabled, max, min, onChange, step]);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const track = trackRef.current;
      if (!track || disabled) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const raw = min + pct * (max - min);
      onChange(clampAndSnap(raw, min, max, step));
    },
    [disabled, max, min, onChange, step]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || disabled) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
  };

  const startEditing = () => {
    if (disabled) return;
    setDraft(formattedValue);
    setIsEditing(true);
  };

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commitDraft = () => {
    setIsEditing(false);
    const parsed = Number.parseFloat(draft.trim());
    if (!Number.isNaN(parsed)) {
      onChange(clampAndSnap(parsed, min, max, step));
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setIsEditing(false);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const mult = e.shiftKey ? 10 : 1;
      const delta = (e.key === "ArrowUp" ? 1 : -1) * step * mult;
      const base = Number.parseFloat(draft);
      const current = Number.isNaN(base) ? value : base;
      const next = clampAndSnap(current + delta, min, max, step);
      setDraft(next.toFixed(precision));
      onChange(next);
    }
  };

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const mult = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onChange(clampAndSnap(value + step * mult, min, max, step));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onChange(clampAndSnap(value - step * mult, min, max, step));
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(min);
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(max);
    }
  };

  const fillLeftPct = isBipolar
    ? Math.min(zeroRatio, ratio) * 100
    : 0;
  const fillWidthPct = isBipolar
    ? Math.abs(ratio - zeroRatio) * 100
    : ratio * 100;

  return (
    <div
      className={cx(
        "group flex flex-col gap-1",
        disabled && "opacity-45 pointer-events-none",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <span
            onDoubleClick={handleReset}
            title={
              defaultValue !== undefined
                ? `${label}（双击复位至 ${defaultValue}${unit ?? ""}）`
                : label
            }
            className="truncate text-[11px] text-[#B4B4BC] group-hover:text-[#E4E4E8] transition-colors cursor-default"
          >
            {label}
          </span>
          {defaultValue !== undefined && isModified && (
            <button
              type="button"
              onClick={handleReset}
              title={`复位至 ${defaultValue}${unit ?? ""}`}
              aria-label={`复位 ${label}`}
              className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#C89352] transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isEditing ? (
            <input
              ref={inputRef}
              type="text"
              inputMode="decimal"
              aria-label={label}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={handleInputKeyDown}
              className="dcc-mono h-[20px] w-[44px] rounded-[2px] border border-[#C89352] bg-[#111113] px-1 text-right text-[11px] text-[#E4E4E8] focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={startEditing}
              title="点击直接输入数值"
              className="dcc-mono h-[20px] w-[44px] rounded-[2px] border border-[#262629] bg-[#111113] px-1 text-right text-[11px] text-[#DCDCE0] hover:border-[#3A3A40] focus-visible:border-[#C89352] focus-visible:outline-none transition-colors"
            >
              {formattedValue}
            </button>
          )}
          {unit && (
            <span className="text-[10px] text-[#787880] min-w-[10px]">
              {unit}
            </span>
          )}
        </div>
      </div>

      {/* 14px invisible hit box wrapping the 2px metallic darkroom rail */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleSliderKeyDown}
        className="relative flex h-[14px] w-full cursor-ew-resize items-center touch-none focus-visible:outline-none group/track"
      >
        <div className="relative h-[2px] w-full bg-[#2E2E32]">
          {isBipolar && (
            <div
              className="absolute top-[-2px] h-[6px] w-[1px] bg-[#46464D]"
              style={{ left: `${zeroRatio * 100}%` }}
            />
          )}
          <div
            className="absolute top-0 h-[2px] bg-[#C4C4CA] group-hover/track:bg-[#DCDCE0] transition-colors"
            style={{
              left: `${fillLeftPct}%`,
              width: `${fillWidthPct}%`,
            }}
          />
          <div
            className={cx(
              "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-[9px] w-[5px] rounded-[1px] border transition-colors",
              isDragging
                ? "bg-[#C89352] border-[#E4E4E8]"
                : "bg-[#DCDCE0] border-[#111113] group-hover/track:bg-[#FFFFFF]"
            )}
            style={{ left: `${ratio * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. SegmentedControl — 紧凑连体分段切换器                                    */
/* -------------------------------------------------------------------------- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  count?: number;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "xs" | "sm" | "md";
  fullWidth?: boolean;
  className?: string;
}

const SEGMENT_SIZE_STYLES: Record<"xs" | "sm" | "md", string> = {
  xs: "h-[20px] px-1.5 text-[11px]",
  sm: "h-[24px] px-2 text-[11px]",
  md: "h-[28px] px-2.5 text-[12px]",
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  fullWidth = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      className={cx(
        "inline-flex items-center rounded-[2px] border border-[#262629] bg-[#111113] p-[1px] gap-[1px]",
        fullWidth && "w-full",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => !opt.disabled && onChange(opt.value)}
            className={cx(
              "inline-flex items-center justify-center gap-1 rounded-[2px] font-medium transition-colors whitespace-nowrap",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]",
              SEGMENT_SIZE_STYLES[size],
              fullWidth && "flex-1 min-w-0",
              opt.disabled && "opacity-40 cursor-not-allowed",
              active
                ? "bg-[#2A2A2F] text-[#E4E4E8] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                : "text-[#8E8E96] hover:bg-[#1C1C20] hover:text-[#C8C8D0]"
            )}
          >
            {opt.icon && (
              <span className="shrink-0 inline-flex items-center">{opt.icon}</span>
            )}
            <span className="truncate">{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={cx(
                  "dcc-mono text-[10px] leading-none px-1 py-[1px] rounded-[2px]",
                  active
                    ? "bg-[#18181B] text-[#C89352]"
                    : "bg-[#18181A] text-[#6E6E76]"
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. DccCheckbox — 13×13px 锐利方形桌面复选框                                 */
/* -------------------------------------------------------------------------- */

export interface DccCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

export function DccCheckbox({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className,
}: DccCheckboxProps) {
  const id = useId();

  return (
    <label
      htmlFor={id}
      className={cx(
        "flex items-start gap-2 select-none",
        disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer",
        className
      )}
    >
      <span className="relative mt-[2px] flex h-[13px] w-[13px] shrink-0 items-center justify-center">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          className={cx(
            "flex h-[13px] w-[13px] items-center justify-center rounded-[2px] border transition-colors",
            "peer-focus-visible:ring-1 peer-focus-visible:ring-[#C89352] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[#1B1B1D]",
            checked
              ? "border-[#C89352] bg-[#C89352] text-[#111113]"
              : "border-[#38383E] bg-[#111113] hover:border-[#52525B]"
          )}
        >
          {checked && <Check className="h-[10px] w-[10px]" strokeWidth={3} />}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] leading-[16px] text-[#DCDCE0]">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] leading-[15px] text-[#7E7E86]">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. DccButton — 紧凑桌面按钮                                                 */
/* -------------------------------------------------------------------------- */

export type DccButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "accent"
  | "danger";

export type DccButtonSize = "xs" | "sm" | "md";

export interface DccButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: DccButtonVariant;
  size?: DccButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const BUTTON_VARIANT_STYLES: Record<DccButtonVariant, string> = {
  primary:
    "bg-[#DCDCE0] text-[#111113] border border-[#DCDCE0] hover:bg-[#EAEAEF] active:bg-[#C6C6CC] font-medium",
  secondary:
    "bg-[#242428] text-[#E4E4E8] border border-[#343439] hover:bg-[#2C2C31] hover:border-[#424248] active:bg-[#1E1E22]",
  ghost:
    "bg-transparent text-[#A4A4AC] border border-transparent hover:bg-[#222226] hover:text-[#E4E4E8] active:bg-[#19191C]",
  accent:
    "bg-[#C89352] text-[#111113] border border-[#C89352] hover:bg-[#D4A162] active:bg-[#B48142] font-medium",
  danger:
    "bg-[#361D1F] text-[#F0A0A4] border border-[#613034] hover:bg-[#442326] hover:border-[#7A3B40] active:bg-[#2C1719]",
};

const BUTTON_SIZE_STYLES: Record<DccButtonSize, string> = {
  xs: "h-[22px] px-2 text-[11px] gap-1 rounded-[2px]",
  sm: "h-[26px] px-2.5 text-[11px] gap-1.5 rounded-[2px]",
  md: "h-[30px] px-3 text-[12px] gap-1.5 rounded-[3px]",
};

export function DccButton({
  variant = "secondary",
  size = "sm",
  loading = false,
  icon,
  disabled,
  children,
  className,
  type = "button",
  ...rest
}: DccButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={cx(
        "inline-flex items-center justify-center whitespace-nowrap transition-colors select-none",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]",
        "disabled:opacity-45 disabled:pointer-events-none",
        BUTTON_VARIANT_STYLES[variant],
        BUTTON_SIZE_STYLES[size],
        className
      )}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : icon ? (
        <span className="shrink-0 inline-flex items-center">{icon}</span>
      ) : null}
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. DccSelect — 紧凑 24px #111113 凹陷原生感下拉选择器                        */
/* -------------------------------------------------------------------------- */

export interface DccSelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface DccSelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options?: DccSelectOption<T>[];
  children?: React.ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  className?: string;
}

export function DccSelect<T extends string = string>({
  value,
  onChange,
  options,
  children,
  disabled = false,
  ariaLabel,
  title,
  className,
}: DccSelectProps<T>) {
  return (
    <div className={cx("relative inline-flex items-center", className)}>
      <select
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        title={title}
        onChange={(e) => onChange(e.target.value as T)}
        className={cx(
          "h-[24px] w-full appearance-none rounded-[2px] border border-[#262629] bg-[#111113] pl-2 pr-6 text-[11px] text-[#E4E4E8]",
          "hover:border-[#38383E] focus:border-[#C89352] focus:outline-none transition-colors",
          "disabled:opacity-45 disabled:cursor-not-allowed"
        )}
      >
        {options
          ? options.map((opt) => (
              <option
                key={opt.value}
                value={opt.value}
                disabled={opt.disabled}
                className="bg-[#1B1B1D] text-[#E4E4E8]"
              >
                {opt.label}
              </option>
            ))
          : children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-[#7E7E86]" />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. EmptyDropZone + collectImageFilesFromDataTransfer                       */
/* -------------------------------------------------------------------------- */

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "bmp",
  "gif",
  "avif",
  "tif",
  "tiff",
  "heic",
  "heif",
]);

function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.has(ext);
}

async function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    entries.push(...batch);
  }
  return entries;
}

const SKIP_DROP_DIR_NAMES = new Set(["特效", "精修", "导出", "成片", "KADA"]);

async function traverseEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.name?.startsWith(".")) return;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    if (isImageFile(file)) {
      out.push(file);
    }
    return;
  }
  if (entry.isDirectory) {
    if (SKIP_DROP_DIR_NAMES.has(entry.name)) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readAllDirectoryEntries(reader);
    for (const child of children) {
      await traverseEntry(child, out);
    }
  }
}

/**
 * 判断 DragEvent 的 DataTransfer 是否包含外部文件拖拽（过滤页面内图片、文本或控件误拖）。
 */
export function isFileDragTransfer(
  dataTransfer: DataTransfer | null | undefined
): boolean {
  if (!dataTransfer) return false;
  if (dataTransfer.types && Array.from(dataTransfer.types).includes("Files")) {
    return true;
  }
  if (
    dataTransfer.items &&
    Array.from(dataTransfer.items).some((item) => item.kind === "file")
  ) {
    return true;
  }
  return false;
}

export interface DroppedPayload {
  dirHandle: FileSystemDirectoryHandle | null;
  files: File[];
}

interface DataTransferItemWithHandle extends DataTransferItem {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
}

/**
 * Extracts either a single writable FileSystemDirectoryHandle (when supported) or image File[]
 * while preserving Transient User Activation on drop.
 * IMPORTANT: calls getAsFileSystemHandle() and webkitGetAsEntry() synchronously before any await.
 */
export async function extractDroppedPayload(
  dataTransfer: DataTransfer | null | undefined,
  options?: { requestDirReadWrite?: boolean }
): Promise<DroppedPayload> {
  if (!dataTransfer) return { dirHandle: null, files: [] };

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const handlePromises = items.map((rawItem) => {
    const item = rawItem as DataTransferItemWithHandle;
    if (typeof item.getAsFileSystemHandle === "function") {
      try {
        return item.getAsFileSystemHandle().catch(() => null);
      } catch {
        return Promise.resolve(null);
      }
    }
    return Promise.resolve(null);
  });
  const entrySnapshot = items
    .map((item) =>
      typeof item.webkitGetAsEntry === "function"
        ? item.webkitGetAsEntry()
        : null
    )
    .filter((entry): entry is FileSystemEntry => entry !== null);
  const rawFilesSnapshot = Array.from(dataTransfer.files ?? []).filter(isImageFile);

  const handles = (await Promise.all(handlePromises)).filter(
    (h): h is FileSystemHandle => h !== null
  );
  if (handles.length === 1 && handles[0].kind === "directory") {
    const dirHandle = handles[0] as FileSystemDirectoryHandle;
    if (options?.requestDirReadWrite) {
      const ext = dirHandle as FileSystemDirectoryHandle & {
        requestPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
      };
      try {
        if (typeof ext.requestPermission === "function") {
          await ext.requestPermission({ mode: "readwrite" });
        }
      } catch {
        // Caller inspects queryPermission if denied/unsupported
      }
    }
    return { dirHandle, files: [] };
  }

  if (entrySnapshot.length > 0) {
    const collected: File[] = [];
    for (const entry of entrySnapshot) {
      try {
        await traverseEntry(entry, collected);
      } catch {
        // ignore unreadable individual entries
      }
    }
    if (collected.length > 0) {
      return { dirHandle: null, files: collected };
    }
  }

  return { dirHandle: null, files: rawFilesSnapshot };
}

/**
 * 从浏览器 Drag & Drop DataTransfer 中提取图片文件，支持多图与文件夹递归读取。
 */
export async function collectImageFilesFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): Promise<File[]> {
  if (!dataTransfer) return [];

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) =>
      typeof item.webkitGetAsEntry === "function"
        ? item.webkitGetAsEntry()
        : null
    )
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length > 0) {
    const collected: File[] = [];
    for (const entry of entries) {
      try {
        await traverseEntry(entry, collected);
      } catch {
        // 忽略无权限或损坏的单个条目，继续读取其余文件
      }
    }
    if (collected.length > 0) {
      return collected;
    }
  }

  return Array.from(dataTransfer.files ?? []).filter(isImageFile);
}

export interface EmptyDropZoneProps {
  onFiles: (files: File[]) => void;
  title?: string;
  subtitle?: string;
  hint?: string;
  accept?: string;
  multiple?: boolean;
  icon?: React.ReactNode;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export function EmptyDropZone({
  onFiles,
  title = "拖入图片或文件夹",
  subtitle = "点击选择本地文件",
  hint,
  accept = "image/*",
  multiple = true,
  icon,
  compact = false,
  disabled = false,
  className,
  children,
}: EmptyDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const handleOpenPicker = () => {
    if (disabled) return;
    inputRef.current?.click();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter(isImageFile);
    if (files.length > 0) {
      onFiles(files);
    }
    e.target.value = "";
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled || !isFileDragTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled || !isFileDragTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const nextTarget = e.relatedTarget as Node | null;
    if (!nextTarget || !e.currentTarget.contains(nextTarget)) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const files = await collectImageFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) {
      onFiles(files);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleOpenPicker();
    }
  };

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={handleOpenPicker}
      onKeyDown={handleKeyDown}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cx(
        "group flex flex-col items-center justify-center rounded-[2px] border border-dashed text-center transition-colors",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#C89352]",
        compact ? "px-3 py-4 gap-1.5" : "px-5 py-8 gap-2",
        disabled
          ? "opacity-45 cursor-not-allowed border-[#242428] bg-[#151517]"
          : isDragOver
          ? "cursor-copy border-[#C89352] bg-[#C89352]/[0.07]"
          : "cursor-pointer border-[#2C2C30] bg-[#161618] hover:border-[#424248] hover:bg-[#19191C]",
        className
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={handleInputChange}
        className="sr-only"
      />
      <div
        className={cx(
          "flex items-center justify-center rounded-[2px] border border-[#262629] bg-[#111113] transition-colors",
          compact ? "h-7 w-7" : "h-9 w-9",
          isDragOver
            ? "border-[#C89352]/60 text-[#C89352]"
            : "text-[#7E7E86] group-hover:text-[#DCDCE0]"
        )}
      >
        {icon ?? (
          <FolderUp className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        )}
      </div>

      <div className="space-y-0.5">
        <div
          className={cx(
            "font-medium",
            compact ? "text-[11px]" : "text-[12px]",
            isDragOver ? "text-[#C89352]" : "text-[#DCDCE0]"
          )}
        >
          {title}
        </div>
        {subtitle && (
          <div className="text-[11px] text-[#8E8E96]">{subtitle}</div>
        )}
        {hint && <div className="text-[10px] text-[#686870]">{hint}</div>}
      </div>

      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. DccContextMenu — 暗房高密度桌面右键上下文菜单（支持二级子菜单与视口翻转） */
/* -------------------------------------------------------------------------- */

export type DccContextMenuEntry =
  | {
      type: "separator";
      id?: string;
    }
  | {
      type?: "item";
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      badge?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      onSelect?: () => void;
      children?: DccContextMenuEntry[];
    };

export interface DccContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  header?: string;
  headerSub?: string;
  items: DccContextMenuEntry[];
  onClose: () => void;
}

type DccContextMenuItemEntry = Extract<DccContextMenuEntry, { id: string }>;

export function DccContextMenu({
  open,
  x,
  y,
  header,
  headerSub,
  items,
  onClose,
}: DccContextMenuProps): React.JSX.Element | null {
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <DccContextMenuContent
      key={`${x}:${y}`}
      x={x}
      y={y}
      header={header}
      headerSub={headerSub}
      items={items}
      onClose={onClose}
    />,
    document.body
  );
}

function DccContextMenuContent({
  x,
  y,
  header,
  headerSub,
  items,
  onClose,
}: Omit<DccContextMenuProps, "open">) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let nextLeft = x;
    if (x + rect.width > vw - margin) {
      nextLeft = Math.max(margin, x - rect.width);
      if (nextLeft + rect.width > vw - margin) {
        nextLeft = Math.max(margin, vw - rect.width - margin);
      }
    }
    if (nextLeft < margin) nextLeft = margin;

    let nextTop = y;
    if (y + rect.height > vh - margin) {
      nextTop = Math.max(margin, y - rect.height);
      if (nextTop + rect.height > vh - margin) {
        nextTop = Math.max(margin, vh - rect.height - margin);
      }
    }
    if (nextTop < margin) nextTop = margin;

    setPos({ left: nextLeft, top: nextTop });
  }, [x, y, items, header, headerSub]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        onClose();
      }
    };
    const handleWindowClose = () => {
      onClose();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("resize", handleWindowClose);
    window.addEventListener("blur", handleWindowClose);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("resize", handleWindowClose);
      window.removeEventListener("blur", handleWindowClose);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      data-kada-overlay="true"
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[95] min-w-[188px] max-w-[252px] rounded-[2px] border border-[#343439] bg-[#1C1C1F] py-1 text-[11px] text-[#E4E4E8] shadow-[0_12px_32px_rgba(0,0,0,0.68)]"
    >
      {(header || headerSub) && (
        <div className="mb-1 border-b border-[#262629] px-2.5 py-1 select-none">
          {header && (
            <div className="truncate text-[10px] font-medium text-[#8E8E96]">
              {header}
            </div>
          )}
          {headerSub && (
            <div className="truncate text-[10px] text-[#686870]">
              {headerSub}
            </div>
          )}
        </div>
      )}

      <DccContextMenuList items={items} onClose={onClose} />
    </div>
  );
}

function DccContextMenuList({
  items,
  onClose,
}: {
  items: DccContextMenuEntry[];
  onClose: () => void;
}) {
  const [openSubId, setOpenSubId] = useState<string | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const scheduleCloseSub = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpenSubId(null);
    }, 100);
  }, [clearCloseTimer]);

  const handleEnterItem = useCallback(
    (entry: DccContextMenuItemEntry) => {
      clearCloseTimer();
      if (!entry.disabled && entry.children && entry.children.length > 0) {
        setOpenSubId(entry.id);
      } else {
        setOpenSubId(null);
      }
    },
    [clearCloseTimer]
  );

  return (
    <div className="flex flex-col">
      {items.map((entry, idx) => {
        if (entry.type === "separator") {
          return (
            <div
              key={entry.id ?? `sep-${idx}`}
              role="separator"
              className="my-1 h-[1px] bg-[#262629]"
            />
          );
        }

        const hasChildren = Boolean(entry.children && entry.children.length > 0);
        const isSubOpen = hasChildren && openSubId === entry.id && !entry.disabled;

        return (
          <div
            key={entry.id}
            className="relative"
            onMouseEnter={() => handleEnterItem(entry)}
            onMouseLeave={() => {
              if (hasChildren) {
                scheduleCloseSub();
              }
            }}
          >
            <button
              type="button"
              role="menuitem"
              aria-disabled={entry.disabled || undefined}
              aria-haspopup={hasChildren ? "menu" : undefined}
              aria-expanded={hasChildren ? isSubOpen : undefined}
              disabled={entry.disabled}
              onClick={() => {
                if (entry.disabled) return;
                if (hasChildren) {
                  clearCloseTimer();
                  setOpenSubId((curr) => (curr === entry.id ? null : entry.id));
                  return;
                }
                entry.onSelect?.();
                onClose();
              }}
              className={cx(
                "flex w-full items-center gap-2 px-2.5 py-[5px] text-left transition-colors select-none",
                "focus-visible:outline-none focus-visible:bg-[#2A2A30]",
                entry.disabled
                  ? "cursor-not-allowed opacity-40"
                  : entry.danger
                  ? "text-[#F09A9E] hover:bg-[#3A2023] hover:text-[#FFB8BC]"
                  : isSubOpen
                  ? "bg-[#2A2A30] text-[#F4F4F8]"
                  : "text-[#E4E4E8] hover:bg-[#28282E] hover:text-[#FFFFFF]"
              )}
            >
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {entry.checked ? (
                  <Check className="h-3 w-3 text-[#C89352]" strokeWidth={2.5} />
                ) : entry.icon ? (
                  entry.icon
                ) : null}
              </span>

              <span className="min-w-0 flex-1 truncate">{entry.label}</span>

              {entry.badge && (
                <span className="dcc-mono shrink-0 rounded-[2px] border border-[#2C2C32] bg-[#141416] px-1 py-[1px] text-[9.5px] leading-none text-[#9E9EA6]">
                  {entry.badge}
                </span>
              )}

              {entry.shortcut && (
                <span className="dcc-mono shrink-0 text-[10px] text-[#7E7E86]">
                  {entry.shortcut}
                </span>
              )}

              {hasChildren && (
                <ChevronRight className="h-3 w-3 shrink-0 text-[#8E8E96]" />
              )}
            </button>

            {isSubOpen && entry.children && (
              <DccContextSubmenu
                items={entry.children}
                onClose={onClose}
                onMouseEnter={clearCloseTimer}
                onMouseLeave={scheduleCloseSub}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function DccContextSubmenu({
  items,
  onClose,
  onMouseEnter,
  onMouseLeave,
}: {
  items: DccContextMenuEntry[];
  onClose: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  const subRef = useRef<HTMLDivElement>(null);
  const [flipLeft, setFlipLeft] = useState(false);
  const [offsetY, setOffsetY] = useState(0);

  useLayoutEffect(() => {
    const el = subRef.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;

    const parentRect = parent.getBoundingClientRect();
    const subRect = el.getBoundingClientRect();
    const margin = 8;

    const shouldFlipLeft =
      parentRect.right + subRect.width > window.innerWidth - margin &&
      parentRect.left - subRect.width >= margin;
    setFlipLeft(shouldFlipLeft);

    const overflowBottom =
      parentRect.top + subRect.height - (window.innerHeight - margin);
    if (overflowBottom > 0) {
      const maxUp = parentRect.top - margin;
      setOffsetY(-Math.min(overflowBottom, Math.max(0, maxUp)));
    } else {
      setOffsetY(0);
    }
  }, [items]);

  return (
    <div
      ref={subRef}
      role="menu"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        ...(flipLeft
          ? { right: "calc(100% - 2px)" }
          : { left: "calc(100% - 2px)" }),
        top: `${offsetY - 4}px`,
      }}
      className="absolute z-[96] min-w-[176px] max-w-[244px] rounded-[2px] border border-[#343439] bg-[#1C1C1F] py-1 text-[11px] text-[#E4E4E8] shadow-[0_12px_32px_rgba(0,0,0,0.72)]"
    >
      <DccContextMenuList items={items} onClose={onClose} />
    </div>
  );
}

export {
  DeliverablePickerModal,
  type DeliverablePickerModalProps,
  type PickedDeliverableItem,
} from "./DeliverablePickerModal";
