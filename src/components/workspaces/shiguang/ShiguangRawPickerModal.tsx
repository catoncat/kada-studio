"use client";

import React, { useMemo, useState } from "react";
import { Check, Search, Upload, X } from "lucide-react";
import type { RawPhotoItem } from "@/types/kada";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export interface ShiguangRawPickerModalProps {
  readonly target: "main" | "secondary" | "second";
  readonly rawPool: readonly RawPhotoItem[];
  readonly selectedRawId?: string;
  readonly onPickRaw: (raw: RawPhotoItem) => void;
  readonly onUploadLocalFile: (file: File) => void;
  readonly onClose: () => void;
}

export function ShiguangRawPickerModal({
  target,
  rawPool,
  selectedRawId,
  onPickRaw,
  onUploadLocalFile,
  onClose,
}: ShiguangRawPickerModalProps) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rawPool;
    return rawPool.filter((item) => item.name.toLowerCase().includes(q));
  }, [query, rawPool]);

  const title =
    target === "main"
      ? "选择框内照片"
      : target === "secondary"
        ? "选择右框照片"
        : "选择全身照";

  return (
    <div className="flex max-h-[86vh] w-full max-w-[1060px] flex-col overflow-hidden rounded-[12px] border border-[var(--sg-border)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sg-border)] px-5 py-3.5">
        <div className="flex items-baseline gap-2.5">
          <h3 className="text-[17px] font-semibold text-[var(--sg-text)]">{title}</h3>
          <span className="text-[13px] tabular-nums text-[var(--sg-text-muted)]">
            共 {rawPool.length} 张
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rawPool.length > 8 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--sg-text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜照片编号或文件名..."
                aria-label="搜索照片文件名"
                className="h-8 w-48 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] pl-8 pr-2.5 text-[13px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none"
              />
            </div>
          )}

          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-3 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  onUploadLocalFile(f);
                  onClose();
                }
                e.target.value = "";
              }}
            />
            <Upload className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
            <span>从电脑上传</span>
          </label>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭选图窗口"
            className="rounded-[6px] p-1.5 text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--sg-bg-page)] p-4">
        {filtered.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-[14px] text-[var(--sg-text-muted)]">
            <p>{rawPool.length === 0 ? "当前尚未打开客单原片文件夹" : "没有匹配该编号的照片"}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {filtered.map((raw) => {
              const active = selectedRawId === raw.id;
              return (
                <button
                  key={raw.id}
                  type="button"
                  onClick={() => {
                    onPickRaw(raw);
                    onClose();
                  }}
                  className={[
                    "group relative flex flex-col overflow-hidden rounded-[8px] border bg-[var(--sg-bg-card)] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sg-accent)]",
                    active
                      ? "border-[var(--sg-accent)] ring-2 ring-[var(--sg-accent)]/30"
                      : "border-[var(--sg-border)] hover:border-[var(--sg-border-strong)]",
                  ].join(" ")}
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--sg-bg-canvas-well)]">
                    <ThumbnailImg
                      src={raw.dataUrl}
                      maxSide={360}
                      alt={raw.name}
                      className="h-full w-full object-contain"
                    />
                    {active && (
                      <span className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--sg-primary-bg)] text-[var(--sg-primary-fg)] shadow-sm">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-[13px]">
                    <span className="truncate font-medium tabular-nums text-[var(--sg-text)]">
                      {raw.name}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
