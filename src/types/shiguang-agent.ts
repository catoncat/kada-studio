import type { ShiguangWallTone } from "@/data/shiguang-catalog";

/** AI 看图配出的一套方案，理由是它做决定时写下的。 */
export interface ShiguangAgentLook {
  readonly wallId: string;
  readonly wallTone?: ShiguangWallTone;
  readonly copyNo: string;
  readonly whyWall: string;
  readonly whyTone: string;
  readonly whyCopy: string;
}

export interface ShiguangAgentPick {
  readonly saw: string;
  readonly looks: readonly ShiguangAgentLook[];
}

/** 看过真实小样后的最终选择；choice 从 0 开始。 */
export interface ShiguangAgentVerdict {
  readonly choice: number;
  readonly why: string;
}
