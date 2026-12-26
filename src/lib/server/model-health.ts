import {
  isDefinitivePoolExhaustedError,
  isModelPoolUnavailableError,
} from "@/lib/upstream-errors";
import { db } from "./database";

const MODEL_COOLDOWN_MS = 5 * 60_000;
const FAILURE_WINDOW_MS = 2 * 60_000;
const HYDRATE_LOOKBACK_MS = 10 * 60_000;

interface ModelHealthEntry {
  consecutive: number;
  lastFailureAt: number;
  until: number;
}

const modelHealthMap = new Map<string, ModelHealthEntry>();
let hydrated = false;

function normalizeModelKey(modelId?: string): string {
  return (modelId || "").trim().toLowerCase();
}

function hydrateFromUsage(now: number) {
  if (hydrated) return;
  hydrated = true;
  try {
    const rows = db()
      .prepare(
        `SELECT model_id, status, upstream_status, error_message, started_at, reported_at
         FROM usage
         WHERE kind = 'image' AND status IN ('success', 'failed') AND started_at >= ?
         ORDER BY id DESC
         LIMIT 200`,
      )
      .all(now - HYDRATE_LOOKBACK_MS) as Array<{
      model_id: string;
      status: string;
      upstream_status: number | null;
      error_message: string | null;
      started_at: number;
      reported_at: number | null;
    }>;

    const settledModels = new Set<string>();
    const streakByModel = new Map<
      string,
      { count: number; definitive: boolean; latestFailureAt: number }
    >();

    for (const row of rows) {
      const key = normalizeModelKey(row.model_id);
      if (!key || settledModels.has(key)) continue;
      if (row.status === "success") {
        settledModels.add(key);
        continue;
      }
      const status = row.upstream_status ?? 0;
      const err = row.error_message || "";
      const ts = row.reported_at && row.reported_at > row.started_at ? row.reported_at : row.started_at;
      const streak = streakByModel.get(key) ?? {
        count: 0,
        definitive: false,
        latestFailureAt: ts,
      };
      if (isDefinitivePoolExhaustedError(status, err)) {
        streak.definitive = true;
        streak.count += 1;
        streak.latestFailureAt = Math.max(streak.latestFailureAt, ts);
        streakByModel.set(key, streak);
      } else if (isModelPoolUnavailableError(status, err)) {
        streak.count += 1;
        streak.latestFailureAt = Math.max(streak.latestFailureAt, ts);
        streakByModel.set(key, streak);
      }
    }

    for (const [key, streak] of streakByModel) {
      if (settledModels.has(key)) continue;
      if (streak.definitive || streak.count >= 2) {
        const until = Math.min(now + MODEL_COOLDOWN_MS, streak.latestFailureAt + MODEL_COOLDOWN_MS);
        if (until > now) {
          modelHealthMap.set(key, {
            consecutive: streak.count,
            lastFailureAt: streak.latestFailureAt,
            until,
          });
        }
      }
    }
  } catch {
    // Graceful fallback if DB is not initialized (e.g. isolated unit checks).
  }
}

export function recordImageModelFailure(
  modelId: string,
  upstreamStatus?: number,
  errorMessage?: string,
  now = Date.now(),
) {
  const key = normalizeModelKey(modelId);
  if (!key) return;
  const status = upstreamStatus ?? 0;
  const detail = errorMessage || "";
  if (isDefinitivePoolExhaustedError(status, detail)) {
    const prev = modelHealthMap.get(key);
    modelHealthMap.set(key, {
      consecutive: (prev?.consecutive ?? 0) + 1,
      lastFailureAt: now,
      until: now + MODEL_COOLDOWN_MS,
    });
    return;
  }
  if (!isModelPoolUnavailableError(status, detail)) return;
  const prev = modelHealthMap.get(key);
  const withinWindow = prev && now - prev.lastFailureAt <= FAILURE_WINDOW_MS;
  const consecutive = withinWindow ? prev.consecutive + 1 : 1;
  modelHealthMap.set(key, {
    consecutive,
    lastFailureAt: now,
    until: consecutive >= 2 ? now + MODEL_COOLDOWN_MS : prev?.until && prev.until > now ? prev.until : 0,
  });
}

export function recordImageModelSuccess(modelId: string) {
  const key = normalizeModelKey(modelId);
  if (!key) return;
  modelHealthMap.delete(key);
}

export function getCooledDownImageModelIds(now = Date.now()): string[] {
  hydrateFromUsage(now);
  const cooled: string[] = [];
  for (const [key, entry] of modelHealthMap) {
    if (entry.until > now) {
      cooled.push(key);
    } else if (now - entry.lastFailureAt > FAILURE_WINDOW_MS) {
      modelHealthMap.delete(key);
    }
  }
  return cooled;
}

export function resetModelHealthForTests() {
  modelHealthMap.clear();
  hydrated = false;
}
