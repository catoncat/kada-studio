"use client";

import React from "react";
import type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangStepEarlyControls } from "./ShiguangStepEarlyControls";
import { ShiguangStepFinishControls } from "./ShiguangStepFinishControls";

export type { ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";

export function ShiguangStepControls(props: ShiguangStepControlsProps) {
  const isEarly =
    props.stepId === "photo" || props.stepId === "wall-copy" || props.stepId === "figure";

  return (
    <aside className="w-full md:w-[348px] shrink-0 overflow-y-auto border-r border-[#E3DBD0] bg-[#FDFBF8] p-5 text-[#2E221B] space-y-5">
      {isEarly ? (
        <ShiguangStepEarlyControls {...props} />
      ) : (
        <ShiguangStepFinishControls {...props} />
      )}
    </aside>
  );
}
