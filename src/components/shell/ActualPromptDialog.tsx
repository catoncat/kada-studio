"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, X } from "lucide-react";
import type { GenerationJob } from "@/types/kada";
import { cleanPromptForDisplay, splitPromptSections } from "@/lib/prompt-display";
import { formatModelDisplayName } from "@/lib/model-routing";
import { useKadaStore } from "@/store/kada-store";

interface ActualPromptDialogProps {
  job: GenerationJob | null;
  onClose: () => void;
}

export function ActualPromptDialog({ job, onClose }: ActualPromptDialogProps) {
  const { managedModels } = useKadaStore();
  const [copiedJobId, setCopiedJobId] = useState<string | null>(null);

  useEffect(() => {
    if (!job) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [job, onClose]);

  const sections = useMemo(
    () => splitPromptSections(job?.actualPrompt || ""),
    [job?.actualPrompt]
  );

  if (!job || typeof document === "undefined") return null;

  const rawPrompt = cleanPromptForDisplay(job.actualPrompt || "");
  const copied = copiedJobId === job.id;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(job.actualPrompt || "");
      setCopiedJobId(job.id);
      window.setTimeout(() => setCopiedJobId(null), 1600);
    } catch {
      setCopiedJobId(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/65 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="实际发送的提示词"
        className="flex max-h-[76vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[4px] border border-[#2E2E33] bg-[#1B1B1D] shadow-[0_20px_60px_rgba(0,0,0,0.75)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#2A2A2E] bg-[#18181A] px-4 py-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-[#E8E8EC]">
              实际发送的提示词
            </div>
            <div className="mt-0.5 truncate text-[11px] text-[#8E8E96]">
              {job.title}
              {(() => {
                const label = formatModelDisplayName(job.modelId, managedModels);
                return label ? ` · ${label}` : "";
              })()}
              {job.status === "failed" ? " · 请求失败" : ""}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#2A2A2F] hover:text-[#E4E4E8]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!rawPrompt ? (
            <div className="py-6 text-center text-[11px] text-[#6E6E76]">
              这次请求还没有记录到实际提示词
            </div>
          ) : (
            <div className="space-y-3">
              {sections.map((section, index) => (
                <div
                  key={index}
                  className="rounded-[3px] border border-[#26262A] bg-[#151517] px-3 py-2.5"
                >
                  {section.title && (
                    <div className="mb-1 text-[11px] font-medium tracking-wide text-[#C89352]">
                      {section.title}
                    </div>
                  )}
                  {section.lines.length > 0 && (
                    <div className="space-y-1 text-[12px] leading-relaxed text-[#DCDCE0]">
                      {section.lines.map((line, lineIndex) => (
                        <p key={lineIndex} className="break-words whitespace-pre-wrap">
                          {line}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#2A2A2E] bg-[#18181A] px-4 py-2.5">
          <span className="text-[10px] text-[#6E6E76]">
            以上为本次实际拼接并发送给模型的完整提示词
          </span>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!rawPrompt}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#3A3A40] bg-[#222226] px-2 py-1 text-[11px] text-[#DCDCE0] hover:border-[#C89352]/60 hover:text-[#F0F0F4] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[#86B87A]" />
                已复制
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                复制原文
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
