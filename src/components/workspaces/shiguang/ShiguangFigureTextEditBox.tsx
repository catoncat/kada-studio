"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

export interface ShiguangFigureTextEditBoxProps {
  readonly projectId?: string;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onSubmit: (instruction: string) => Promise<boolean>;
  readonly compact?: boolean;
  readonly activeVersionLabel?: string;
  readonly isOlderVersion?: boolean;
}

const QUICK_CHIPS = [
  "眼神看画框",
  "换浅色平底鞋",
  "整理发丝碎发",
  "站姿更自然",
] as const;

const draftByProject = new Map<string, string>();

function appendChipText(current: string, chip: string): string {
  const trimmedEnd = current.trimEnd();
  if (!trimmedEnd) return chip;
  if (trimmedEnd.includes(chip)) return current;
  const separator = /[，,、；;]$/.test(trimmedEnd) ? "" : "，";
  return `${trimmedEnd}${separator}${chip}`;
}

export function ShiguangFigureTextEditBox({
  projectId,
  disabled,
  busy,
  onSubmit,
  compact = false,
  activeVersionLabel,
  isOlderVersion = false,
}: ShiguangFigureTextEditBoxProps) {
  const projectKey = projectId || "__default__";
  const currentProjectKeyRef = useRef(projectKey);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [draftState, setDraftState] = useState<{
    readonly key: string;
    readonly value: string;
  }>(() => ({
    key: projectKey,
    value: draftByProject.get(projectKey) ?? "",
  }));

  useLayoutEffect(() => {
    currentProjectKeyRef.current = projectKey;
  }, [projectKey]);

  const instruction =
    draftState.key === projectKey
      ? draftState.value
      : (draftByProject.get(projectKey) ?? "");
  const trimmed = instruction.trim();

  function updateDraft(next: string) {
    if (next) {
      draftByProject.set(projectKey, next);
    } else {
      draftByProject.delete(projectKey);
    }
    setDraftState({ key: projectKey, value: next });
  }

  function handleChipClick(chip: string) {
    if (disabled) return;
    const next = appendChipText(instruction, chip);
    updateDraft(next);
    textareaRef.current?.focus();
  }

  async function run() {
    if (disabled || !trimmed) return;
    const reqProjectKey = projectKey;
    const ok = await onSubmit(trimmed);
    if (!ok) return;
    draftByProject.delete(reqProjectKey);
    if (currentProjectKeyRef.current === reqProjectKey) {
      setDraftState({ key: reqProjectKey, value: "" });
    }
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
        <span className="text-[12.5px] font-medium text-[var(--sg-text-secondary)]">用一句话修改框外人物</span>
        <span className="text-[11px] text-[var(--sg-text-muted)]">不满意可切回旧版</span>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="常用修改要求">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={disabled}
            onClick={() => handleChipClick(chip)}
            className="rounded-full border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2 py-0.5 text-[11px] text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-accent-soft)] hover:text-[var(--sg-accent-text)] disabled:opacity-45"
          >
            {chip}
          </button>
        ))}
      </div>

      <textarea
        ref={textareaRef}
        aria-label="用一句话修改框外人物"
        rows={2}
        value={instruction}
        disabled={disabled}
        onChange={(e) => updateDraft(e.target.value)}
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

      {isOlderVersion && activeVersionLabel && (
        <p className="text-[11px] text-[var(--sg-text-muted)]">
          当前基于 {activeVersionLabel} 修改，完成后将存为新版本
        </p>
      )}

      <button
        type="button"
        disabled={disabled || !trimmed}
        onClick={() => void run()}
        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)] disabled:opacity-45"
      >
        <Sparkles className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" />
        <span>{busy ? "正在按要求修改…" : "按这句话修改人物"}</span>
      </button>
    </div>
  );
}
