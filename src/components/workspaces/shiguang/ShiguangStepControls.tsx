"use client";

import React from "react";
import { ShiguangAutoFooter, ShiguangAutoResultPanel, type ShiguangAutoActions } from "./ShiguangAutoResultPanel";
import type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangStepEarlyControls } from "./ShiguangStepEarlyControls";
import { ShiguangStepFigureControls } from "./ShiguangStepFigureControls";
import { ShiguangStepFinishControls } from "./ShiguangStepFinishControls";

export type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";

export function ShiguangStepControls({ auto, ...props }: ShiguangStepControlsProps & {
  /** 自动出片的单子才传。 */
  readonly auto?: ShiguangAutoActions;
}) {
  const isEarly = props.stepId === "photo" || props.stepId === "wall-copy";
  const isFirst = props.currentStepIdx <= 0;
  const isLast = props.currentStepIdx >= props.totalSteps - 1;

  return (
    <aside className="flex w-full md:w-[264px] shrink-0 flex-col min-h-0 border-r border-[var(--sg-border)] bg-[var(--sg-bg-panel)] text-[var(--sg-text)]">
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {auto && props.stepId === "result" ? (
          <ShiguangAutoResultPanel {...props} auto={auto} />
        ) : isEarly ? (
          <ShiguangStepEarlyControls {...props} />
        ) : props.stepId === "figure" ? (
          <ShiguangStepFigureControls {...props} />
        ) : (
          <ShiguangStepFinishControls {...props} />
        )}
      </div>

      <div className="shrink-0 border-t border-[var(--sg-border)] bg-[var(--sg-bg-panel)] px-4 py-3 flex items-center gap-2">
        {auto && <ShiguangAutoFooter {...props} auto={auto} />}
        {!auto && !isFirst && (
          <button
            type="button"
            onClick={props.onPrevStep}
            className="h-9 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-3.5 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
          >
            上一步
          </button>
        )}

        {auto ? null : !isLast ? (
          <button
            type="button"
            onClick={props.onNextStep}
            className="h-9 flex-1 rounded-[6px] bg-[var(--sg-primary-bg)] px-4 text-[13.5px] font-semibold text-[var(--sg-primary-fg)] transition-colors hover:bg-[var(--sg-primary-hover)]"
          >
            下一步
          </button>
        ) : (
          props.onNextCustomerWithRecipe && (
            <button
              type="button"
              onClick={props.onNextCustomerWithRecipe}
              className="h-9 flex-1 rounded-[6px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3 text-[13px] font-medium text-[var(--sg-accent-text)] transition-colors hover:bg-[var(--sg-accent-soft-hover)]"
            >
              保留版式 · 下一单
            </button>
          )
        )}
      </div>
    </aside>
  );
}
