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
    <aside
      style={{ colorScheme: "light" }}
      className="w-full md:w-[344px] shrink-0 overflow-y-auto border-r border-[#E3DBD0] bg-[#FDFBF8] p-4 text-[#2E221B] space-y-4"
    >
      {isEarly ? (
        <ShiguangStepEarlyControls {...props} />
      ) : (
        <ShiguangStepFinishControls {...props} />
      )}
    </aside>
  );
}
