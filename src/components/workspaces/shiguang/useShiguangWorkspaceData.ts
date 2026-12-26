"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  recommendWallStyleIdsForRgb,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import type { ShiguangAssetLoadStatus } from "@/lib/shiguang-geometry";
import { resolveShiguangCopyMask } from "@/lib/shiguang-copy-text";
import type {
  SavedShiguangProjectSummary,
  ShiguangRetentionPressureInfo,
} from "@/lib/shiguang-idb";
import {
  getShiguangOrderStore,
  type ShiguangOrderStore,
  type ShiguangOrderStoreSnapshot,
} from "@/lib/shiguang-order-store";
import type { ShiguangTabRole } from "@/lib/shiguang-tab-lock";
import { loadHtmlImage, samplePhotoAverageRgb } from "@/lib/shiguang-matting";
import { BUILTIN_SHIGUANG_WALL_LIBRARY, type ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { loadShiguangWallLibrary } from "@/lib/shiguang-wall-client";
import { toast } from "sonner";

export interface LoadedHtmlImageState {
  readonly img: HTMLImageElement | null;
  readonly status: ShiguangAssetLoadStatus;
  readonly error: string;
}

/**
 * 异步加载 HTMLImageElement，严格校验 src 匹配并在失败时暴露明确错误状态。
 */
export function useLoadedHtmlImageState(srcUrl: string): LoadedHtmlImageState {
  const [state, setState] = useState<{
    readonly src: string;
    readonly img: HTMLImageElement | null;
    readonly status: ShiguangAssetLoadStatus;
    readonly error: string;
  } | null>(null);

  useEffect(() => {
    if (!srcUrl) return;
    let cancelled = false;
    loadHtmlImage(srcUrl)
      .then((img) => {
        if (!cancelled) {
          setState({ src: srcUrl, img, status: "ready", error: "" });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            src: srcUrl,
            img: null,
            status: "error",
            error: err instanceof Error ? err.message : "图片读取失败，请更换清晰的 JPG / PNG / WebP 文件。",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [srcUrl]);

  if (!srcUrl) return { img: null, status: "idle", error: "" };
  if (!state || state.src !== srcUrl) return { img: null, status: "loading", error: "" };
  return { img: state.img, status: state.status, error: state.error };
}

export function useLoadedHtmlImage(srcUrl: string): HTMLImageElement | null {
  return useLoadedHtmlImageState(srcUrl).img;
}

export function useShiguangResolvedAssets(order: ShiguangOrderState): {
  readonly assets: ResolvedShiguangAssets;
  readonly mainPhotoError: string;
  readonly secondaryPhotoError: string;
  readonly copySrcUrl: string;
  readonly sigSrcUrl: string;
} {
  const wallSrcUrl =
    order.wall.kind === "custom" && order.wall.customWallUrl
      ? order.wall.customWallUrl
      : getShiguangStyleById(
          order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
        ).wallUrl;

  const cutoutSrcUrl = order.figureSource === "none" ? "" : order.cutoutDataUrl;

  const copySrcUrl =
    order.copy.kind === "stock"
      ? getShiguangCopyByNo(order.copy.copyNo).maskUrl
      : order.copy.kind === "custom"
        ? order.copy.maskDataUrl
        : "";

  const sigSrcUrl =
    order.signature.kind === "font"
      ? order.signature.renderedDataUrl
      : order.signature.kind === "uploaded"
        ? order.signature.imageDataUrl
        : "";

  const wallImg = useLoadedHtmlImage(wallSrcUrl);
  const mainPhoto = useLoadedHtmlImageState(order.mainPhotoUrl);
  const secondaryPhoto = useLoadedHtmlImageState(order.secondaryPhotoUrl || "");
  const cutoutImg = useLoadedHtmlImage(cutoutSrcUrl);
  const stockBaseImg = useLoadedHtmlImage(copySrcUrl);
  const signatureImg = useLoadedHtmlImage(sigSrcUrl);

  const copyMaskImg = useMemo<ResolvedShiguangAssets["copyMaskImg"]>(
    () =>
      order.copy.kind === "stock"
        ? resolveShiguangCopyMask(
            stockBaseImg,
            order.copy.copyNo,
            order.copy.text,
            order.mount.copyPlacement,
          )
        : stockBaseImg,
    [order.copy, order.mount.copyPlacement, stockBaseImg],
  );

  const assets = useMemo<ResolvedShiguangAssets>(
    () => ({
      wallImg,
      mainPhotoImg: mainPhoto.img,
      mainPhotoStatus: mainPhoto.status,
      secondaryPhotoImg: secondaryPhoto.img,
      secondaryPhotoStatus: secondaryPhoto.status,
      cutoutImg,
      copyMaskImg,
      signatureImg,
    }),
    [
      wallImg,
      mainPhoto.img,
      mainPhoto.status,
      secondaryPhoto.img,
      secondaryPhoto.status,
      cutoutImg,
      copyMaskImg,
      signatureImg,
    ],
  );

  return {
    assets,
    mainPhotoError: mainPhoto.error,
    secondaryPhotoError: secondaryPhoto.error,
    copySrcUrl,
    sigSrcUrl,
  };
}

export function useRecommendedWallIds(sampleTargetUrl: string): readonly string[] {
  const [recState, setRecState] = useState<{
    readonly src: string;
    readonly ids: readonly string[];
  } | null>(null);

  useEffect(() => {
    if (!sampleTargetUrl) return;
    let cancelled = false;
    samplePhotoAverageRgb(sampleTargetUrl)
      .then((rgb) => {
        if (!cancelled) {
          setRecState({ src: sampleTargetUrl, ids: recommendWallStyleIdsForRgb(rgb) });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sampleTargetUrl]);

  if (!sampleTargetUrl || !recState || recState.src !== sampleTargetUrl) return [];
  return recState.ids;
}

/** 全员共用的墙模板库；读取完成前为 null。 */
export function useShiguangWallLibrary(isActive: boolean) {
  const [library, setLibrary] = useState<ShiguangWallLibrary | null>(null);
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    loadShiguangWallLibrary()
      .then((next) => {
        if (!cancelled) setLibrary(next);
      })
      .catch(() => {
        if (cancelled) return;
        setLibrary((prev) => prev ?? BUILTIN_SHIGUANG_WALL_LIBRARY);
        toast.error("墙模板读取失败，门店上传的墙暂时不可用，请刷新重试");
      });
    return () => {
      cancelled = true;
    };
  }, [isActive]);
  return [library, setLibrary] as const;
}

export function useSavedShiguangProjects(accountId: string) {
  const [storeState, setStoreState] = useState<{
    readonly accountId: string;
    readonly store: ShiguangOrderStore | null;
    readonly snapshot: ShiguangOrderStoreSnapshot | null;
  }>({ accountId, store: null, snapshot: null });
  const [overrideState, setOverrideState] = useState<{
    readonly accountId: string;
    readonly items: ReadonlyMap<string, SavedShiguangProjectSummary>;
  }>({ accountId, items: new Map() });
  const [hydrateErrorState, setHydrateErrorState] = useState<{
    readonly accountId: string;
    readonly error: { readonly projectId: string; readonly message: string; readonly at: number };
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const nextStore = getShiguangOrderStore(accountId);
    const sync = () => {
      if (cancelled) return;
      setStoreState({
        accountId,
        store: nextStore,
        snapshot: nextStore.getSnapshot(),
      });
    };
    const unsubscribe = nextStore.subscribe(sync);
    void Promise.resolve().then(sync);
    void nextStore.hydrate()
      .then(() => {
        if (!cancelled) {
          setHydrateErrorState((prev) => (prev?.accountId === accountId ? null : prev));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHydrateErrorState({
          accountId,
          error: {
            projectId: "",
            message: err instanceof Error && err.message ? err.message : "本机制作记录读取失败，请检查浏览器存储权限",
            at: Date.now(),
          },
        });
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [accountId]);

  const activeStore = storeState.accountId === accountId ? storeState.store : null;
  const activeSnapshot = storeState.accountId === accountId ? storeState.snapshot : null;

  const refreshProjects = useCallback(async () => {
    try {
      const targetStore = activeStore ?? getShiguangOrderStore(accountId);
      setOverrideState({ accountId, items: new Map() });
      await targetStore.hydrate();
      setHydrateErrorState((prev) => (prev?.accountId === accountId ? null : prev));
    } catch (err) {
      setHydrateErrorState({
        accountId,
        error: {
          projectId: "",
          message: err instanceof Error && err.message ? err.message : "本机制作记录读取失败，请检查浏览器存储权限",
          at: Date.now(),
        },
      });
    }
  }, [accountId, activeStore]);

  const upsertProjectSummary = useCallback((summary: SavedShiguangProjectSummary) => {
    setOverrideState((prev) => {
      const next = prev.accountId === accountId ? new Map(prev.items) : new Map<string, SavedShiguangProjectSummary>();
      next.set(summary.projectId, summary);
      return { accountId, items: next };
    });
  }, [accountId]);

  const requestTabTakeover = useCallback(async (): Promise<boolean> => {
    const targetStore = activeStore ?? getShiguangOrderStore(accountId);
    const ok = await targetStore.tabLock.requestTakeover();
    if (!ok) {
      toast.error(targetStore.getLastTakeoverError() || "另一标签页暂无法让出编辑权，请稍后再试");
    }
    return ok;
  }, [accountId, activeStore]);

  const projects = useMemo<SavedShiguangProjectSummary[]>(() => {
    const base = activeSnapshot?.summaries ?? [];
    const overrides = overrideState.accountId === accountId ? overrideState.items : null;
    if (!overrides || overrides.size === 0) return [...base];
    const byId = new Map<string, SavedShiguangProjectSummary>();
    for (const item of base) byId.set(item.projectId, item);
    for (const [id, item] of overrides) {
      const existing = byId.get(id);
      if (!existing || item.updatedAt >= existing.updatedAt) {
        byId.set(id, item);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [accountId, activeSnapshot, overrideState]);

  const tabRole: ShiguangTabRole = activeSnapshot?.tabRole ?? "readonly";
  const takeoverEpoch: number = activeSnapshot?.takeoverEpoch ?? 0;
  const retentionWarning = activeSnapshot?.retentionWarning ?? false;
  const retentionPressure: ShiguangRetentionPressureInfo | null = activeSnapshot?.retentionPressure ?? null;
  const activeHydrateError = hydrateErrorState?.accountId === accountId ? hydrateErrorState.error : null;
  const lastSaveError = activeSnapshot?.lastSaveError ?? activeHydrateError;

  return {
    projects,
    refreshProjects,
    upsertProjectSummary,
    store: activeStore,
    tabRole,
    takeoverEpoch,
    retentionWarning,
    retentionPressure,
    lastSaveError,
    requestTabTakeover,
  };
}
