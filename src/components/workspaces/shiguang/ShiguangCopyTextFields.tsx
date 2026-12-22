"use client";

import React from "react";
import {
  isShiguangCopyTextEdited,
  resolveShiguangCopyTextRows,
} from "@/lib/shiguang-copy-text";
import type { ShiguangCopyTextLayout, ShiguangCopyTextOverride } from "@/data/shiguang-copy-text";
import { INPUT_FIELD } from "./ShiguangStepControlsTypes";

interface ShiguangCopyTextFieldsProps {
  readonly layout: ShiguangCopyTextLayout;
  readonly override?: ShiguangCopyTextOverride;
  readonly onPatch: (rows: readonly string[] | null) => void;
}

/** 左侧「左墙文案」里的逐行改字输入，与画布就地编辑共用同一份文案。 */
export function ShiguangCopyTextFields({ layout, override, onPatch }: ShiguangCopyTextFieldsProps) {
  const rows = resolveShiguangCopyTextRows(layout, override);
  const edited = isShiguangCopyTextEdited(layout, override);
  const patchRow = (index: number, value: string) =>
    onPatch(rows.map((text, i) => (i === index ? value : text)));

  return (
    <div className="space-y-1.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[12.5px] font-medium text-[var(--sg-text-secondary)]">
          文案文字
        </span>
        {edited && (
          <button
            type="button"
            onClick={() => onPatch(null)}
            className="shrink-0 text-[11.5px] text-[var(--sg-accent-text)] hover:underline"
          >
            恢复预设
          </button>
        )}
      </div>
      {layout.rows.map(([text], index) => (
        <label key={index} className="flex items-center gap-2">
          <span className="w-10 shrink-0 text-[11.5px] text-[var(--sg-text-muted)]">
            {index < layout.titleRows
              ? layout.titleRows > 1
                ? `标题${index + 1}`
                : "标题"
              : `正文${index - layout.titleRows + 1}`}
          </span>
          <input
            value={rows[index] ?? text}
            onChange={(e) => patchRow(index, e.target.value)}
            spellCheck={false}
            className={INPUT_FIELD}
          />
        </label>
      ))}
    </div>
  );
}
