"use client";

import React, { useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronUp, Download } from "lucide-react";
import type { ShiguangAutoActions } from "./ShiguangAutoResultPanel";
import type { ShiguangStepControlsProps, ShiguangWorkbenchPanel } from "./ShiguangStepControlsTypes";
import { computeShiguangExportState, ShiguangUnifiedPanel } from "./ShiguangUnifiedPanel";

export type {
  ShiguangNextOrderMode,
  ShiguangRefineSection,
  ShiguangStepControlsProps,
  ShiguangWorkbenchPanel,
} from "./ShiguangStepControlsTypes";

const MD_QUERY = "(min-width: 768px)";

function subscribeMd(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(MD_QUERY);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
}

function getIsMdSnapshot(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia(MD_QUERY).matches;
}

export function ShiguangStepControls({ auto, ...props }: ShiguangStepControlsProps & {
  /** 自动出片的单子才传。 */
  readonly auto?: ShiguangAutoActions;
}) {
  const isDesktop = useSyncExternalStore(subscribeMd, getIsMdSnapshot, () => true);
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const activePanel: ShiguangWorkbenchPanel = props.panel ?? (props.stepId === "result" ? "result" : "refine");
  const busyLabel = auto?.runLabel || props.aiBusyLabel || "";
  const exportState = computeShiguangExportState({
    order: props.order,
    preflightItems: props.preflightItems,
    busyLabel,
    exportBusy: props.exportBusy,
    isReadonlyTab: props.isReadonlyTab,
  });

  const handleSelectPanel = (next: ShiguangWorkbenchPanel) => {
    if (props.onSelectPanel) {
      props.onSelectPanel(next);
    } else {
      props.onSelectStep(
        next === "result" ? "result" : props.stepId === "result" || props.stepId === "export" ? "photo" : props.stepId,
      );
    }
    if (!isDesktop) setMobileExpanded(true);
  };

  if (isDesktop) {
    return (
      <aside className="hidden md:flex md:w-[310px] lg:w-[336px] shrink-0 flex-col min-h-0 border-r border-[var(--sg-border)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)]">
        <ShiguangUnifiedPanel {...props} auto={auto} />
      </aside>
    );
  }

  return (
    <div
      className={[
        "fixed inset-x-0 bottom-0 z-30 flex md:hidden flex-col border-t border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)] shadow-2xl",
        mobileExpanded ? "max-h-[68vh] rounded-t-[12px]" : "",
      ].join(" ")}
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 px-3">
        <div
          role="group"
          aria-label="移动端面板切换"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-0.5"
        >
          {(["result", "refine"] as const).map((tab) => {
            const active = activePanel === tab;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPanel(tab)}
                className={[
                  "h-7 rounded-[5px] border px-2.5 text-[12.5px] font-medium whitespace-nowrap transition-colors",
                  active
                    ? "border-[var(--sg-step-active-border)] bg-[var(--sg-step-active-bg)] text-[var(--sg-step-active-fg)]"
                    : "border-transparent text-[var(--sg-text-secondary)]",
                ].join(" ")}
              >
                {tab === "result" ? "成片" : "精修"}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 min-w-0">
          {!mobileExpanded && (
            <button
              type="button"
              disabled={exportState.exportDisabled}
              onClick={props.onExportZip}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] bg-[var(--sg-primary-bg)] px-2.5 text-[12.5px] font-semibold whitespace-nowrap text-[var(--sg-primary-fg)] disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>{exportState.isGeneratingNewWhileUsable ? "导出当前版" : "导出"}</span>
            </button>
          )}
          <button
            type="button"
            aria-expanded={mobileExpanded}
            aria-label={mobileExpanded ? "收起调整面板" : "展开调整面板"}
            onClick={() => setMobileExpanded((prev) => !prev)}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2 text-[12.5px] font-medium text-[var(--sg-text-secondary)]"
          >
            <span>{mobileExpanded ? "收起" : "调整"}</span>
            {mobileExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {mobileExpanded && (
        <div className="flex flex-1 min-h-0 flex-col border-t border-[var(--sg-border-subtle)]">
          <ShiguangUnifiedPanel {...props} auto={auto} />
        </div>
      )}
    </div>
  );
}
