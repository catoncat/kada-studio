import fs from "node:fs";
import path from "node:path";
import type {
  PublicReleaseNote,
  ReleaseCostModelBreakdown,
  ReleaseCostMonthBreakdown,
  ReleaseCostNoteItem,
  ReleaseCostsSummary,
} from "@/types/shipbox";

interface RawReleaseCostDetail {
  usd?: number;
  rate?: number;
  turns?: number;
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  models?: Array<{ name?: string; cny?: number }>;
  note?: string;
}

interface RawReleaseNote {
  id: string;
  date: string;
  time?: string;
  title: string;
  items: string[];
  nav?: string;
  costCny?: number;
  costEstimated?: boolean;
  costDetail?: RawReleaseCostDetail;
  commit?: string;
}

interface CachedReleaseData {
  signature: string;
  rawNotes: RawReleaseNote[];
  publicNotes: PublicReleaseNote[];
}

let cachedBuildId: string | null = null;
let cachedData: CachedReleaseData | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function finiteNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function nonEmptyString(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  return trimmed ? trimmed : undefined;
}

function compareNotesDesc(a: RawReleaseNote, b: RawReleaseNote): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  const ta = a.time ?? "";
  const tb = b.time ?? "";
  if (ta !== tb) return tb.localeCompare(ta);
  return b.id.localeCompare(a.id);
}

/**
 * Single source of truth for the running Next.js build identity.
 * Reads `.next/BUILD_ID` once per process (falls back to `"dev"` in next dev).
 */
export function getAppBuildId(): string {
  if (cachedBuildId !== null) return cachedBuildId;
  try {
    const buildIdPath = path.join(process.cwd(), ".next", "BUILD_ID");
    const content = fs.readFileSync(buildIdPath, "utf8").trim();
    cachedBuildId = content || "dev";
  } catch {
    cachedBuildId = "dev";
  }
  return cachedBuildId;
}

function parseRawNote(fileName: string, parsed: unknown): RawReleaseNote | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  const id = nonEmptyString(rec.id) ?? fileName.replace(/\.json$/i, "");
  const date = nonEmptyString(rec.date);
  const title = nonEmptyString(rec.title);
  if (!id || !date || !title) return null;

  const items = Array.isArray(rec.items)
    ? rec.items
        .map((item) => nonEmptyString(item))
        .filter((item): item is string => Boolean(item))
    : [];
  if (items.length === 0) return null;

  const rawDetail =
    rec.costDetail && typeof rec.costDetail === "object" && !Array.isArray(rec.costDetail)
      ? (rec.costDetail as RawReleaseCostDetail)
      : undefined;

  return {
    id,
    date,
    time: nonEmptyString(rec.time),
    title,
    items,
    nav: nonEmptyString(rec.nav),
    costCny: finiteNumber(rec.costCny),
    costEstimated: rec.costEstimated === true,
    costDetail: rawDetail,
    commit: nonEmptyString(rec.commit),
  };
}

function loadReleaseData(): CachedReleaseData {
  const dir = path.join(process.cwd(), "release-notes");
  let entries: string[];
  try {
    entries = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json") && !name.startsWith("."))
      .sort();
  } catch {
    const empty: CachedReleaseData = { signature: "", rawNotes: [], publicNotes: [] };
    cachedData = empty;
    return empty;
  }

  const statParts: string[] = [];
  for (const name of entries) {
    try {
      const st = fs.statSync(path.join(dir, name));
      statParts.push(`${name}:${st.size}:${Math.trunc(st.mtimeMs)}`);
    } catch {
      // Ignore vanished file
    }
  }
  const signature = statParts.join("|");
  if (cachedData && cachedData.signature === signature) {
    return cachedData;
  }

  const rawNotes: RawReleaseNote[] = [];
  for (const name of entries) {
    try {
      const text = fs.readFileSync(path.join(dir, name), "utf8");
      const note = parseRawNote(name, JSON.parse(text));
      if (note) rawNotes.push(note);
    } catch {
      // Ignore malformed JSON file so runtime never crashes
    }
  }
  rawNotes.sort(compareNotesDesc);

  // Strictly strip all cost, commit, and watermark fields for user-facing surfaces.
  const publicNotes: PublicReleaseNote[] = rawNotes.map((note) => ({
    id: note.id,
    date: note.date,
    ...(note.time ? { time: note.time } : {}),
    title: note.title,
    items: note.items,
    ...(note.nav ? { nav: note.nav } : {}),
  }));

  cachedData = { signature, rawNotes, publicNotes };
  return cachedData;
}

export function getPublicReleaseNotes(): readonly PublicReleaseNote[] {
  return loadReleaseData().publicNotes;
}

export function getLatestReleaseNoteId(): string | null {
  const notes = loadReleaseData().publicNotes;
  return notes.length > 0 ? notes[0].id : null;
}

/**
 * Admin-only server aggregation of AI dev costs from `release-notes/*.json`.
 * Never call or serialize this outside admin-authorized routes.
 */
export function getReleaseCostsSummary(): ReleaseCostsSummary {
  const { rawNotes } = loadReleaseData();

  let measuredNotes = 0;
  let estimatedNotes = 0;
  let unmeasuredNotes = 0;
  let totalCostCny = 0;
  let measuredCostCny = 0;
  let estimatedCostCny = 0;
  let totalUsd = 0;
  let totalTurns = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;

  const monthMap = new Map<string, { notes: number; costCny: number; turns: number }>();
  const modelMap = new Map<string, number>();

  const notes: ReleaseCostNoteItem[] = rawNotes.map((note) => {
    const cny = note.costCny;
    const isEstimated = note.costEstimated === true;
    const detail = note.costDetail;

    if (typeof cny === "number" && cny > 0) {
      totalCostCny += cny;
      if (isEstimated) {
        estimatedNotes += 1;
        estimatedCostCny += cny;
      } else {
        measuredNotes += 1;
        measuredCostCny += cny;
      }
    } else if (isEstimated) {
      estimatedNotes += 1;
    } else {
      unmeasuredNotes += 1;
    }

    const usd = finiteNumber(detail?.usd);
    const turns = finiteNumber(detail?.turns);
    const inTok = finiteNumber(detail?.inputTokens);
    const crTok = finiteNumber(detail?.cacheReadTokens);
    const cwTok = finiteNumber(detail?.cacheWriteTokens);
    const outTok = finiteNumber(detail?.outputTokens);

    if (usd !== undefined) totalUsd += usd;
    if (turns !== undefined) totalTurns += turns;
    if (inTok !== undefined) inputTokens += inTok;
    if (crTok !== undefined) cacheReadTokens += crTok;
    if (cwTok !== undefined) cacheWriteTokens += cwTok;
    if (outTok !== undefined) outputTokens += outTok;

    const monthKey = note.date.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(monthKey)) {
      const cur = monthMap.get(monthKey) ?? { notes: 0, costCny: 0, turns: 0 };
      cur.notes += 1;
      cur.costCny += cny ?? 0;
      cur.turns += turns ?? 0;
      monthMap.set(monthKey, cur);
    }

    const models: ReleaseCostModelBreakdown[] = [];
    if (Array.isArray(detail?.models)) {
      for (const m of detail.models) {
        const mName = nonEmptyString(m?.name);
        const mCny = finiteNumber(m?.cny);
        if (!mName || mCny === undefined) continue;
        models.push({ name: mName, cny: round2(mCny) });
        modelMap.set(mName, (modelMap.get(mName) ?? 0) + mCny);
      }
    }

    return {
      id: note.id,
      date: note.date,
      ...(note.time ? { time: note.time } : {}),
      title: note.title,
      itemsCount: note.items.length,
      ...(cny !== undefined ? { costCny: round2(cny) } : {}),
      ...(isEstimated ? { costEstimated: true } : {}),
      ...(usd !== undefined ? { usd: round2(usd) } : {}),
      ...(turns !== undefined ? { turns } : {}),
      ...(inTok !== undefined ? { inputTokens: inTok } : {}),
      ...(crTok !== undefined ? { cacheReadTokens: crTok } : {}),
      ...(cwTok !== undefined ? { cacheWriteTokens: cwTok } : {}),
      ...(outTok !== undefined ? { outputTokens: outTok } : {}),
      ...(models.length > 0 ? { models } : {}),
      ...(nonEmptyString(detail?.note) ? { note: nonEmptyString(detail?.note) } : {}),
      ...(note.commit ? { commit: note.commit } : {}),
    };
  });

  const byMonth: ReleaseCostMonthBreakdown[] = [...monthMap.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, v]) => ({
      month,
      notes: v.notes,
      costCny: round2(v.costCny),
      turns: v.turns,
    }));

  const byModel: ReleaseCostModelBreakdown[] = [...modelMap.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([name, cny]) => ({ name, cny: round2(cny) }));

  return {
    totalNotes: rawNotes.length,
    measuredNotes,
    estimatedNotes,
    unmeasuredNotes,
    totalCostCny: round2(totalCostCny),
    measuredCostCny: round2(measuredCostCny),
    estimatedCostCny: round2(estimatedCostCny),
    totalUsd: round2(totalUsd),
    totalTurns,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    byMonth,
    byModel,
    notes,
  };
}
