export interface PublicReleaseNote {
  readonly id: string;
  readonly date: string;
  readonly time?: string;
  readonly title: string;
  readonly items: readonly string[];
  readonly nav?: string;
}

export interface ShipboxClientConfig {
  readonly inboxUrl: string;
  readonly appId: string;
  readonly ingestKey: string;
  readonly reporterAssertion: string;
  readonly assertionExp: number;
  readonly release: string;
}

export interface ReleaseCostModelBreakdown {
  readonly name: string;
  readonly cny: number;
}

export interface ReleaseCostMonthBreakdown {
  readonly month: string;
  readonly notes: number;
  readonly costCny: number;
  readonly turns: number;
}

export interface ReleaseCostNoteItem {
  readonly id: string;
  readonly date: string;
  readonly time?: string;
  readonly title: string;
  readonly itemsCount: number;
  readonly costCny?: number;
  readonly costEstimated?: boolean;
  readonly usd?: number;
  readonly turns?: number;
  readonly inputTokens?: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly outputTokens?: number;
  readonly models?: readonly ReleaseCostModelBreakdown[];
  readonly note?: string;
  readonly commit?: string;
}

export interface ReleaseCostsSummary {
  readonly totalNotes: number;
  readonly measuredNotes: number;
  readonly estimatedNotes: number;
  readonly unmeasuredNotes: number;
  readonly totalCostCny: number;
  readonly measuredCostCny: number;
  readonly estimatedCostCny: number;
  readonly totalUsd: number;
  readonly totalTurns: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly outputTokens: number;
  readonly byMonth: readonly ReleaseCostMonthBreakdown[];
  readonly byModel: readonly ReleaseCostModelBreakdown[];
  readonly notes: readonly ReleaseCostNoteItem[];
}
