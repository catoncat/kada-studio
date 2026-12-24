import type { ShiguangWallTone } from "@/data/shiguang-catalog";

/** AI 看图配出的一套方案，理由由程序按结果写。 */
export interface ShiguangAgentLook {
  readonly wallId: string;
  readonly wallTone?: ShiguangWallTone;
  readonly copyNo: string;
  readonly whyWall: string;
  readonly whyTone: string;
}

/** 第一套用于成片，其余是备选。 */
export interface ShiguangAgentPick {
  readonly looks: readonly ShiguangAgentLook[];
}
