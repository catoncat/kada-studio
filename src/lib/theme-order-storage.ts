import type { ThemeIntentMode } from "@/types/kada";

export interface ThemeIntentOrderPref {
  pinnedIds: string[];
  orderIds: string[];
}

export type ThemeOrderStore = Partial<
  Record<ThemeIntentMode, ThemeIntentOrderPref>
>;

const STORAGE_KEY = "kada.theme_order.v1";
const EMPTY_STORE: ThemeOrderStore = {};

let cachedRaw: string | null | undefined = undefined;
let cachedStore: ThemeOrderStore = EMPTY_STORE;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeThemeOrderStore(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      listeners.delete(listener);
    };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cachedRaw = undefined;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getThemeOrderServerSnapshot(): ThemeOrderStore {
  return EMPTY_STORE;
}

export function loadThemeOrderStore(): ThemeOrderStore {
  if (typeof window === "undefined") return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedStore;
    cachedRaw = raw;
    if (!raw) {
      cachedStore = EMPTY_STORE;
      return cachedStore;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      cachedStore = EMPTY_STORE;
      return cachedStore;
    }
    const result: ThemeOrderStore = {};
    for (const [mode, val] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (!val || typeof val !== "object") continue;
      const rec = val as Record<string, unknown>;
      const pinnedIds = Array.isArray(rec.pinnedIds)
        ? rec.pinnedIds.filter((x): x is string => typeof x === "string")
        : [];
      const orderIds = Array.isArray(rec.orderIds)
        ? rec.orderIds.filter((x): x is string => typeof x === "string")
        : [];
      if (pinnedIds.length > 0 || orderIds.length > 0) {
        result[mode as ThemeIntentMode] = {
          pinnedIds: Array.from(new Set(pinnedIds)),
          orderIds: Array.from(new Set(orderIds)),
        };
      }
    }
    cachedStore = result;
    return cachedStore;
  } catch {
    cachedStore = EMPTY_STORE;
    return cachedStore;
  }
}

export function saveThemeOrderStore(store: ThemeOrderStore): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(store);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedStore = store;
    notifyListeners();
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

export function applyThemeOrder<T extends { id: string }>(
  themes: T[],
  pref: ThemeIntentOrderPref | undefined
): T[] {
  if (!pref || (pref.pinnedIds.length === 0 && pref.orderIds.length === 0)) {
    return themes;
  }

  const byId = new Map<string, T>();
  for (const t of themes) byId.set(t.id, t);

  const used = new Set<string>();
  const pinned: T[] = [];
  for (const id of pref.pinnedIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      pinned.push(item);
      used.add(id);
    }
  }

  const orderedRest: T[] = [];
  for (const id of pref.orderIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      orderedRest.push(item);
      used.add(id);
    }
  }

  const remaining: T[] = [];
  for (const t of themes) {
    if (!used.has(t.id)) {
      remaining.push(t);
    }
  }

  return [...pinned, ...orderedRest, ...remaining];
}

export function togglePinnedTheme(
  pref: ThemeIntentOrderPref | undefined,
  themeId: string
): ThemeIntentOrderPref {
  const prevPinned = pref?.pinnedIds ?? [];
  const prevOrder = pref?.orderIds ?? [];
  const isPinned = prevPinned.includes(themeId);
  if (isPinned) {
    return {
      pinnedIds: prevPinned.filter((id) => id !== themeId),
      orderIds: prevOrder,
    };
  }
  return {
    pinnedIds: [themeId, ...prevPinned.filter((id) => id !== themeId)],
    orderIds: prevOrder,
  };
}

export function reorderThemesByDrag(
  currentOrderedIds: string[],
  pref: ThemeIntentOrderPref | undefined,
  dragId: string,
  targetId: string
): ThemeIntentOrderPref {
  if (!dragId || !targetId || dragId === targetId) {
    return pref ?? { pinnedIds: [], orderIds: [] };
  }
  const fromIdx = currentOrderedIds.indexOf(dragId);
  const toIdx = currentOrderedIds.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0) {
    return pref ?? { pinnedIds: [], orderIds: [] };
  }

  const nextIds = [...currentOrderedIds];
  nextIds.splice(fromIdx, 1);
  nextIds.splice(toIdx, 0, dragId);

  const prevPinnedSet = new Set(pref?.pinnedIds ?? []);
  const targetWasPinned = prevPinnedSet.has(targetId);

  if (targetWasPinned) {
    prevPinnedSet.add(dragId);
  } else {
    prevPinnedSet.delete(dragId);
  }

  const nextPinnedIds = nextIds.filter((id) => prevPinnedSet.has(id));
  const nextOrderIds = nextIds.filter((id) => !prevPinnedSet.has(id));

  return {
    pinnedIds: nextPinnedIds,
    orderIds: nextOrderIds,
  };
}
