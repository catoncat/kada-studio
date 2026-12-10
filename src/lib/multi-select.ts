"use client";

import { useCallback, useRef, useSyncExternalStore } from "react";

export interface ModifierLabels {
  isMac: boolean;
  primary: string;
  primaryClick: string;
  selectAll: string;
  settings: string;
}

const SERVER_MODIFIER_LABELS: ModifierLabels = {
  isMac: false,
  primary: "Ctrl",
  primaryClick: "Ctrl+点击",
  selectAll: "Ctrl+A",
  settings: "Ctrl+,",
};

const MAC_MODIFIER_LABELS: ModifierLabels = {
  isMac: true,
  primary: "⌘",
  primaryClick: "⌘+点击",
  selectAll: "⌘+A",
  settings: "⌘,",
};

const WIN_MODIFIER_LABELS: ModifierLabels = {
  isMac: false,
  primary: "Ctrl",
  primaryClick: "Ctrl+点击",
  selectAll: "Ctrl+A",
  settings: "Ctrl+,",
};

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaDataPlatform = (
    navigator as Navigator & { userAgentData?: { platform?: string } }
  ).userAgentData?.platform;
  const raw = (uaDataPlatform || navigator.platform || navigator.userAgent || "").toLowerCase();
  return raw.includes("mac") || raw.includes("iphone") || raw.includes("ipad");
}

function subscribeNoop() {
  return () => {};
}

function getClientModifierLabels(): ModifierLabels {
  return isMacPlatform() ? MAC_MODIFIER_LABELS : WIN_MODIFIER_LABELS;
}

function getServerModifierLabels(): ModifierLabels {
  return SERVER_MODIFIER_LABELS;
}

export function useModifierLabels(): ModifierLabels {
  return useSyncExternalStore(
    subscribeNoop,
    getClientModifierLabels,
    getServerModifierLabels
  );
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return Boolean(
    target.isContentEditable || target.closest("[contenteditable='true']")
  );
}

export function hasOpenOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      '[role="dialog"], [data-kada-overlay="true"], [data-shipbox-root="true"][data-sheet-open]'
    )
  );
}

export function isPrimaryAccelModifier(e: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey?: boolean;
}): boolean {
  return Boolean((e.metaKey || e.ctrlKey) && !e.altKey);
}

export function isSelectAllShortcut(e: KeyboardEvent): boolean {
  return (
    isPrimaryAccelModifier(e) &&
    !e.shiftKey &&
    e.key.toLowerCase() === "a"
  );
}

export interface UseListMultiSelectOptions {
  orderedIds: string[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  /** Minimum number of selected items to retain when toggling off (e.g. 1 for raw pool). */
  minSelected?: number;
  /** Maximum number of selected items allowed (e.g. 5 for layout raw picker). */
  maxSelect?: number;
  /** Fallback anchor ID when no anchor has been explicitly clicked yet. */
  fallbackAnchorId?: string | null;
  /**
   * Behavior when clicking an item without Shift / Ctrl / Cmd:
   * - "replace": select only clicked item (file-manager / raw filmstrip style)
   * - "toggle": toggle clicked item (picker modal / slice grid style)
   * - "focus-only": keep current selection unchanged, only update anchor (deliverable wall style)
   */
  plainClickBehavior?: "replace" | "toggle" | "focus-only";
}

function appendUniqueWithLimit(
  base: string[],
  additions: string[],
  maxSelect?: number
): string[] {
  const seen = new Set(base);
  const result = [...base];
  for (const id of additions) {
    if (seen.has(id)) continue;
    if (typeof maxSelect === "number" && maxSelect > 0 && result.length >= maxSelect) {
      break;
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function useListMultiSelect({
  orderedIds,
  selectedIds,
  onChange,
  minSelected = 0,
  maxSelect,
  fallbackAnchorId = null,
  plainClickBehavior = "replace",
}: UseListMultiSelectOptions) {
  const anchorIdRef = useRef<string | null>(null);
  const shiftBaseIdsRef = useRef<string[] | null>(null);

  const setAnchor = useCallback((id: string | null, baseIds?: string[]) => {
    anchorIdRef.current = id;
    shiftBaseIdsRef.current = baseIds ?? null;
  }, []);

  const applyRangeSelect = useCallback(
    (targetId: string, additiveWithCurrent: boolean) => {
      const targetIdx = orderedIds.indexOf(targetId);
      if (targetIdx < 0) return;

      const candidateAnchor =
        (anchorIdRef.current && orderedIds.includes(anchorIdRef.current)
          ? anchorIdRef.current
          : null) ??
        (fallbackAnchorId && orderedIds.includes(fallbackAnchorId)
          ? fallbackAnchorId
          : null) ??
        selectedIds[selectedIds.length - 1] ??
        null;

      const anchorIdx = candidateAnchor ? orderedIds.indexOf(candidateAnchor) : -1;
      if (anchorIdx < 0) {
        anchorIdRef.current = targetId;
        const base = additiveWithCurrent ? selectedIds : [];
        const next = appendUniqueWithLimit(base, [targetId], maxSelect);
        shiftBaseIdsRef.current = base;
        onChange(next);
        return;
      }

      anchorIdRef.current = candidateAnchor;
      const start = Math.min(anchorIdx, targetIdx);
      const end = Math.max(anchorIdx, targetIdx);
      const rangeIds = orderedIds.slice(start, end + 1);
      // Preserve direction from anchor toward target so maxSelect keeps items closest to anchor.
      const directedRange = anchorIdx <= targetIdx ? rangeIds : [...rangeIds].reverse();

      const base =
        additiveWithCurrent
          ? selectedIds
          : (shiftBaseIdsRef.current ??
            (plainClickBehavior === "replace" ? [] : selectedIds));

      if (!additiveWithCurrent && shiftBaseIdsRef.current === null) {
        shiftBaseIdsRef.current = base;
      }

      const next = appendUniqueWithLimit(base, directedRange, maxSelect);
      onChange(next);
    },
    [
      orderedIds,
      fallbackAnchorId,
      selectedIds,
      maxSelect,
      plainClickBehavior,
      onChange,
    ]
  );

  const applyToggle = useCallback(
    (targetId: string) => {
      let next: string[];
      if (selectedIds.includes(targetId)) {
        if (selectedIds.length <= minSelected) {
          next = selectedIds;
        } else {
          next = selectedIds.filter((id) => id !== targetId);
        }
      } else if (
        typeof maxSelect === "number" &&
        maxSelect > 0 &&
        selectedIds.length >= maxSelect
      ) {
        next = selectedIds;
      } else {
        next = [...selectedIds, targetId];
      }
      anchorIdRef.current = targetId;
      shiftBaseIdsRef.current = next;
      onChange(next);
    },
    [selectedIds, minSelected, maxSelect, onChange]
  );

  const handleItemClick = useCallback(
    (
      targetId: string,
      e: Pick<React.MouseEvent, "shiftKey" | "metaKey" | "ctrlKey" | "altKey">
    ) => {
      const accel = isPrimaryAccelModifier(e);
      if (e.shiftKey) {
        applyRangeSelect(targetId, accel);
        return;
      }
      if (accel) {
        applyToggle(targetId);
        return;
      }
      if (plainClickBehavior === "replace") {
        anchorIdRef.current = targetId;
        shiftBaseIdsRef.current = [];
        onChange([targetId]);
        return;
      }
      if (plainClickBehavior === "toggle") {
        applyToggle(targetId);
        return;
      }
      // "focus-only": do not alter existing checkmarks, just set anchor for upcoming Shift-click
      anchorIdRef.current = targetId;
      shiftBaseIdsRef.current = selectedIds;
    },
    [applyRangeSelect, applyToggle, plainClickBehavior, onChange, selectedIds]
  );

  const handleCheckboxClick = useCallback(
    (
      targetId: string,
      e: Pick<React.MouseEvent, "shiftKey" | "metaKey" | "ctrlKey" | "altKey">
    ) => {
      if (e.shiftKey) {
        applyRangeSelect(targetId, true);
        return;
      }
      applyToggle(targetId);
    },
    [applyRangeSelect, applyToggle]
  );

  const selectAll = useCallback(() => {
    if (orderedIds.length === 0) return;
    const next = appendUniqueWithLimit([], orderedIds, maxSelect);
    shiftBaseIdsRef.current = next;
    onChange(next);
  }, [orderedIds, maxSelect, onChange]);

  return {
    handleItemClick,
    handleCheckboxClick,
    selectAll,
    setAnchor,
    anchorIdRef,
  };
}
