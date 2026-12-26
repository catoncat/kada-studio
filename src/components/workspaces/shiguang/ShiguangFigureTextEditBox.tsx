"use client";

import React, { useState } from "react";
import { Sparkles } from "lucide-react";
import { SECTION_LABEL } from "./ShiguangStepControlsTypes";

export function ShiguangFigureTextEditBox({
  disabled,
  busy,
  onSubmit,
  compact = false,
}: {
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onSubmit: (instruction: string) => Promise<boolean>;
  readonly compact?: boolean;
}) {
  const [instruction, setInstruction] = useState("");
  const trimmed = instruction.trim();

  async function run() {
    if (disabled || !trimmed) return;
    const ok = await onSubmit(trimmed);
    if (ok) setInstruction("");
  }

  return (
    <div
      className={
        compact
          ? "space-y-2 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5"
          : "space-y-2 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className={SECTION_LABEL}>文字微调人物</span>
        <span className="text-[11px] text-[var(--sg-text-muted)]">不满意可点顶部撤销</span>
      </div>
      <textarea
        aria-label="框外人物文字微调要求"
        rows={2}
        value={instruction}
        disabled={disabled}
        onChange={(e) => setInstruction(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void run();
          }
        }}
        placeholder="例如：把高跟鞋换成白色平底鞋 / 脸再往左转一点看画框"
        className="w-full resize-none rounded-[6px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] px-2.5 py-1.5 text-[12.5px] leading-[1.45] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none disabled:opacity-55"
      />
      <button
        type="button"
        disabled={disabled || !trimmed}
        onClick={() => void run()}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)] disabled:opacity-45"
      >
        <Sparkles className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
        <span>{busy ? "正在微调人物…" : "按文字微调人物"}</span>
      </button>
    </div>
  );
}
