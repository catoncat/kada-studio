"use client";

import React, { useMemo, useState } from "react";
import { Check, Search, Upload, X } from "lucide-react";
import type { RawPhotoItem } from "@/types/kada";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";

export interface ShiguangRawPickerModalProps {
  readonly target: "main" | "second";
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

  const title = target === "main" ? "选择框内原片" : "选择框外人物照片";

  return (
    <div
      style={{ colorScheme: "light" }}
      className="flex max-h-[86vh] w-full max-w-[1060px] flex-col overflow-hidden rounded-[12px] border border-[#DDD3C6] bg-[#FDFBF8] text-[#2E221B] shadow-2xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5DDD2] px-5 py-3.5">
        <div className="flex items-baseline gap-2.5">
          <h3 className="text-[17px] font-semibold text-[#241A14]">{title}</h3>
          <span className="text-[13px] tabular-nums text-[#7A685B]">
            共 {rawPool.length} 张
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rawPool.length > 8 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E7D70]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜照片编号或文件名..."
                aria-label="搜索照片文件名"
                className="h-8 w-48 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] pl-8 pr-2.5 text-[13px] text-[#261B14] placeholder:text-[#9D8D7F] focus:border-[#895533] focus:outline-none"
              />
            </div>
          )}

          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[#D4C8BA] bg-[#FAF6F0] px-3 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]">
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
            <Upload className="h-3.5 w-3.5 text-[#895533]" />
            <span>从电脑上传</span>
          </label>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭选图窗口"
            className="rounded-[6px] p-1.5 text-[#6E5E53] hover:bg-[#EFE9E0]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 bg-[#F6F3EE]">
        {filtered.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 text-[14px] text-[#7A685B]">
            <p>{rawPool.length === 0 ? "当前尚未打开客单原片文件夹" : "没有匹配该编号的照片"}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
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
                    "group relative flex flex-col overflow-hidden rounded-[8px] border bg-[#FDFBF8] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#895533]",
                    active
                      ? "border-[#895533] ring-2 ring-[#895533]/30"
                      : "border-[#E1D8CC] hover:border-[#A87D56]",
                  ].join(" ")}
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#EDE6DC]">
                    <ThumbnailImg
                      src={raw.dataUrl}
                      maxSide={360}
                      alt={raw.name}
                      className="h-full w-full object-contain"
                    />
                    {active && (
                      <span className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#38261B] text-[#FDFBF8] shadow-sm">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-[13px]">
                    <span className="truncate font-medium tabular-nums text-[#2E221B]">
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
