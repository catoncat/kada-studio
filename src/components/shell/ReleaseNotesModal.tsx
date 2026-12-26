"use client";

import React, { useCallback, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, History, X } from "lucide-react";
import type { PublicReleaseNote } from "@/types/shipbox";
import type { WorkspaceId } from "@/types/kada";
import { WORKSPACE_ITEMS } from "@/types/kada";

const STORAGE_KEY = "kada:release-notes-seen";
const SEEN_CHANGE_EVENT = "kada:release-notes-seen-change";

const WORKSPACE_LABELS = new Map<WorkspaceId, string>(
  WORKSPACE_ITEMS.map((item) => [item.id, item.label]),
);

function isWorkspaceId(nav: string | undefined): nav is WorkspaceId {
  return Boolean(nav && WORKSPACE_LABELS.has(nav as WorkspaceId));
}

function readSeenId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markReleaseNotesSeen(latestId: string | null): void {
  if (typeof window === "undefined" || !latestId) return;
  try {
    if (window.localStorage.getItem(STORAGE_KEY) !== latestId) {
      window.localStorage.setItem(STORAGE_KEY, latestId);
      window.dispatchEvent(new Event(SEEN_CHANGE_EVENT));
    }
  } catch {
    // Ignore private-mode storage errors
  }
}

function subscribeSeenStore(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onChange = () => callback();
  window.addEventListener("storage", onChange);
  window.addEventListener(SEEN_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SEEN_CHANGE_EVENT, onChange);
  };
}

/**
 * Tracks whether a newer release note exists since the user's baseline visit.
 * On first visit, silently establishes the latest note as baseline without nagging.
 */
export function useUnseenReleaseNotes(notes: readonly PublicReleaseNote[]): {
  hasUnseen: boolean;
  markSeen: () => void;
} {
  const latestId = notes[0]?.id ?? null;

  useEffect(() => {
    if (!latestId) return;
    if (readSeenId() === null) {
      markReleaseNotesSeen(latestId);
    }
  }, [latestId]);

  const seenId = useSyncExternalStore(
    subscribeSeenStore,
    () => readSeenId(),
    () => latestId,
  );

  const markSeen = useCallback(() => {
    markReleaseNotesSeen(latestId);
  }, [latestId]);

  const hasUnseen = Boolean(latestId && seenId !== null && seenId !== latestId);
  return { hasUnseen, markSeen };
}

export interface ReleaseNotesModalProps {
  open: boolean;
  onClose: () => void;
  notes: readonly PublicReleaseNote[];
  onNavigateWorkspace?: (workspace: WorkspaceId) => void;
  brandName?: string;
}

export function ReleaseNotesModal({
  open,
  onClose,
  notes,
  onNavigateWorkspace,
  brandName = "KADA Studio",
}: ReleaseNotesModalProps) {
  useEffect(() => {
    if (!open) return;
    markReleaseNotesSeen(notes[0]?.id ?? null);
  }, [open, notes]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="更新日志"
      data-kada-overlay="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <div
        data-kada-overlay="true"
        className="flex max-h-[82vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[3px] border border-[#36363B] bg-[#1B1B1D] text-[#E4E4E8] shadow-[0_20px_56px_rgba(0,0,0,0.75)]"
      >
        <div className="flex items-center justify-between border-b border-[#262629] bg-[#18181A] px-4 py-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#C89352]" />
            <div>
              <h2 className="text-[13px] font-semibold text-[#F0F0F4]">更新日志</h2>
              <p className="text-[11px] text-[#8E8E96]">
                {brandName} 近期功能与体验改进
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭更新日志"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] text-[#9E9EA6] hover:bg-[#2C2C31] hover:text-[#F0F0F4]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 select-text">
          {notes.length === 0 ? (
            <p className="py-10 text-center text-[12px] text-[#8E8E96]">
              暂无更新记录。
            </p>
          ) : (
            <ol className="space-y-3">
              {notes.map((note, idx) => {
                const targetWorkspace = isWorkspaceId(note.nav) ? note.nav : null;
                return (
                  <li
                    key={note.id}
                    className="rounded-[2px] border border-[#2A2A2E] bg-[#151517] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="dcc-mono text-[11px] text-[#C89352]">
                          {note.date}
                          {note.time ? ` ${note.time}` : ""}
                        </span>
                        {idx === 0 && (
                          <span className="rounded-[2px] border border-[#C89352]/40 bg-[#C89352]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#E4B87E]">
                            最新
                          </span>
                        )}
                      </div>
                      {targetWorkspace && onNavigateWorkspace && (
                        <button
                          type="button"
                          onClick={() => {
                            onNavigateWorkspace(targetWorkspace);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-[2px] border border-[#36363B] bg-[#242428] px-2 py-0.5 text-[11px] text-[#DCDCE0] hover:border-[#C89352]/70 hover:text-[#F4CE98]"
                        >
                          <span>前往「{WORKSPACE_LABELS.get(targetWorkspace)}」</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-[13px] font-semibold text-[#F0F0F4]">
                      {note.title}
                    </h3>
                    <ul className="mt-2 space-y-1.5 pl-4 text-[12px] leading-[1.55] text-[#C8C8D0] list-disc marker:text-[#686870]">
                      {note.items.map((item, itemIdx) => (
                        <li key={`${note.id}-${itemIdx}`}>{item}</li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
