import type { ShiguangWallTone } from "@/data/shiguang-catalog";

/** AI 看图配出的一套方案，理由由 AI 写，和成片对不上时换成程序按结果写的。 */
export interface ShiguangAgentLook {
  readonly wallId: string;
  readonly wallTone?: ShiguangWallTone;
  readonly copyNo: string;
  readonly whyWall: string;
  readonly whyTone: string;
  readonly whyCopy: string;
}

/** 第一套用于成片，其余是备选。 */
export interface ShiguangAgentPick {
  readonly saw: string;
  readonly looks: readonly ShiguangAgentLook[];
}
