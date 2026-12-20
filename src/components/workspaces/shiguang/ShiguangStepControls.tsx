"use client";

import React from "react";
import type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangStepEarlyControls } from "./ShiguangStepEarlyControls";
import { ShiguangStepFigureControls } from "./ShiguangStepFigureControls";
import { ShiguangStepFinishControls } from "./ShiguangStepFinishControls";

export type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";

export function ShiguangStepControls(props: ShiguangStepControlsProps) {
  const isEarly = props.stepId === "photo" || props.stepId === "wall-copy";
  const isFirst = props.currentStepIdx <= 0;
  const isLast = props.currentStepIdx >= props.totalSteps - 1;

  return (
    <aside
      style={{ colorScheme: "light" }}
      className="flex w-full md:w-[264px] shrink-0 flex-col min-h-0 border-r border-[#E3DBD0] bg-[#FDFBF8] text-[#2E221B]"
    >
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {isEarly ? (
          <ShiguangStepEarlyControls {...props} />
        ) : props.stepId === "figure" ? (
          <ShiguangStepFigureControls {...props} />
        ) : (
          <ShiguangStepFinishControls {...props} />
        )}
      </div>

      <div className="shrink-0 border-t border-[#E6DDD2] bg-[#FDFBF8] px-4 py-3 flex items-center gap-2">
        {!isFirst && (
          <button
            type="button"
            onClick={props.onPrevStep}
            className="h-9 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-3.5 text-[13px] font-medium text-[#4A3A30] hover:border-[#895533]"
          >
            上一步
          </button>
        )}

        {!isLast ? (
          <button
            type="button"
            onClick={props.onNextStep}
            className="h-9 flex-1 rounded-[6px] bg-[#38261B] px-4 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
          >
            下一步
          </button>
        ) : (
          props.onNextCustomerWithRecipe && (
            <button
              type="button"
              onClick={props.onNextCustomerWithRecipe}
              className="h-9 flex-1 rounded-[6px] border border-[#C7B39C] bg-[#F8F1E7] px-3 text-[13px] font-medium text-[#5A3A22] hover:bg-[#EFE4D4]"
            >
              保留版式 · 下一单
            </button>
          )
        )}
      </div>
    </aside>
  );
}
