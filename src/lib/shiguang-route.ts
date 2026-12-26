import type { WorkspaceId } from "@/types/kada";

export type ShiguangRouteView = "new" | "orders" | "order" | "walls";
export type ShiguangOrderPanel = "result" | "refine";

export interface ShiguangRouteState {
  readonly view: ShiguangRouteView;
  readonly projectId?: string;
  readonly panel?: ShiguangOrderPanel;
}

export interface NavSeqGuard {
  next(): number;
  isLatest(seq: number): boolean;
  current(): number;
}

const VALID_WORKSPACES: ReadonlySet<WorkspaceId> = new Set<WorkspaceId>([
  "theme",
  "replicate",
  "creative",
  "color",
  "upscale-crop",
  "layout-studio",
  "shiguang",
]);

const VIEW_ALIASES: Readonly<Record<string, ShiguangRouteView>> = {
  new: "new",
  start: "new",
  samples: "new",
  orders: "orders",
  projects: "orders",
  order: "order",
  editor: "order",
  walls: "walls",
};

const RESERVED_KEYS = ["ws", "v", "id", "panel"] as const;

function normalizePathname(pathname?: string): string {
  const trimmed = pathname?.trim();
  return trimmed ? trimmed : "/";
}

function normalizeShiguangRoute(route: ShiguangRouteState): ShiguangRouteState {
  if (route.view === "order") {
    const projectId = route.projectId?.trim() ?? "";
    if (!projectId) {
      return { view: "new" };
    }
    return route.panel === "refine"
      ? { view: "order", projectId, panel: "refine" }
      : { view: "order", projectId };
  }
  return { view: route.view };
}

function formatUrl(pathname: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function parseWorkspaceFromSearch(search: string): WorkspaceId | null {
  const params = new URLSearchParams(search);
  const raw = params.get("ws")?.trim();
  if (!raw) return null;
  return VALID_WORKSPACES.has(raw as WorkspaceId) ? (raw as WorkspaceId) : null;
}

export function parseShiguangRouteFromSearch(search: string): ShiguangRouteState {
  const params = new URLSearchParams(search);
  const rawView = params.get("v")?.trim().toLowerCase() ?? "";
  const view = VIEW_ALIASES[rawView] ?? "new";
  if (view !== "order") {
    return { view };
  }
  const projectId = params.get("id")?.trim() ?? "";
  if (!projectId) {
    return { view: "new" };
  }
  const rawPanel = params.get("panel")?.trim().toLowerCase() ?? "";
  return rawPanel === "refine"
    ? { view: "order", projectId, panel: "refine" }
    : { view: "order", projectId };
}

export function buildShiguangUrl(
  route: ShiguangRouteState,
  options: {
    readonly standalone: boolean;
    readonly currentSearch?: string;
    readonly currentPathname?: string;
  }
): string {
  const pathname = normalizePathname(options.currentPathname);
  const params = new URLSearchParams(options.currentSearch ?? "");
  for (const key of RESERVED_KEYS) {
    params.delete(key);
  }

  if (!options.standalone) {
    params.set("ws", "shiguang");
  }

  const normalized = normalizeShiguangRoute(route);
  params.set("v", normalized.view);
  if (normalized.view === "order" && normalized.projectId) {
    params.set("id", normalized.projectId);
    if (normalized.panel === "refine") {
      params.set("panel", "refine");
    }
  }

  return formatUrl(pathname, params);
}

export function buildKadaWorkspaceUrl(
  workspace: WorkspaceId,
  options?: {
    readonly currentSearch?: string;
    readonly currentPathname?: string;
    readonly shiguangRoute?: ShiguangRouteState;
  }
): string {
  if (workspace === "shiguang") {
    if (options?.shiguangRoute) {
      return buildShiguangUrl(options.shiguangRoute, {
        standalone: false,
        currentSearch: options.currentSearch,
        currentPathname: options.currentPathname,
      });
    }
    const pathname = normalizePathname(options?.currentPathname);
    const params = new URLSearchParams(options?.currentSearch ?? "");
    const existingView = params.get("v");
    const existingId = params.get("id");
    const existingPanel = params.get("panel");
    for (const key of RESERVED_KEYS) {
      params.delete(key);
    }
    params.set("ws", "shiguang");
    if (existingView !== null) params.set("v", existingView);
    if (existingId !== null) params.set("id", existingId);
    if (existingPanel !== null) params.set("panel", existingPanel);
    return formatUrl(pathname, params);
  }

  const pathname = normalizePathname(options?.currentPathname);
  const params = new URLSearchParams(options?.currentSearch ?? "");
  for (const key of RESERVED_KEYS) {
    params.delete(key);
  }
  params.set("ws", workspace);
  return formatUrl(pathname, params);
}

export function commitBrowserUrl(nextUrl: string, mode: "push" | "replace"): void {
  if (typeof window === "undefined" || !window.history) return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === nextUrl) return;
  if (mode === "push") {
    window.history.pushState(window.history.state, "", nextUrl);
  } else {
    window.history.replaceState(window.history.state, "", nextUrl);
  }
}

export function getNavigationHistoryMode(
  prev: ShiguangRouteState,
  next: ShiguangRouteState
): "push" | "replace" {
  const a = normalizeShiguangRoute(prev);
  const b = normalizeShiguangRoute(next);
  if (a.view !== b.view) {
    return "push";
  }
  if (a.view === "order" && b.view === "order" && a.projectId !== b.projectId) {
    return "push";
  }
  return "replace";
}

export function createNavSeqGuard(): NavSeqGuard {
  let seq = 0;
  return {
    next() {
      seq += 1;
      return seq;
    },
    isLatest(candidate: number) {
      return candidate === seq;
    },
    current() {
      return seq;
    },
  };
}
