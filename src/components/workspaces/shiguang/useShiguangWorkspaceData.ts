"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  recommendWallStyleIdsForRgb,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import { resolveShiguangCopyMask } from "@/lib/shiguang-copy-text";
import {
  listShiguangProjects,
  type SavedShiguangProjectSummary,
} from "@/lib/shiguang-idb";
import { loadHtmlImage, samplePhotoAverageRgb } from "@/lib/shiguang-matting";
import { BUILTIN_SHIGUANG_WALL_LIBRARY, type ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import { loadShiguangWallLibrary } from "@/lib/shiguang-wall-client";
import { toast } from "sonner";

/**
 * 异步加载 HTMLImageElement，切换或清空 URL 时同步返回 null，不在 useEffect 同步调用 setState。
 */
export function useLoadedHtmlImage(srcUrl: string): HTMLImageElement | null {
  const [loaded, setLoaded] = useState<{ readonly src: string; readonly img: HTMLImageElement } | null>(null);

  useEffect(() => {
    if (!srcUrl) return;
    let cancelled = false;
    loadHtmlImage(srcUrl)
      .then((img) => {
        if (!cancelled) {
          setLoaded({ src: srcUrl, img });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [srcUrl]);

  if (!srcUrl || !loaded) return null;
  return loaded.img;
}

export function useShiguangResolvedAssets(order: ShiguangOrderState): {
  readonly assets: ResolvedShiguangAssets;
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
  const mainPhotoImg = useLoadedHtmlImage(order.mainPhotoUrl);
  const secondaryPhotoImg = useLoadedHtmlImage(order.secondaryPhotoUrl || "");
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
    () => ({ wallImg, mainPhotoImg, secondaryPhotoImg, cutoutImg, copyMaskImg, signatureImg }),
    [wallImg, mainPhotoImg, secondaryPhotoImg, cutoutImg, copyMaskImg, signatureImg],
  );

  return { assets, copySrcUrl, sigSrcUrl };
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
  const [projects, setProjects] = useState<SavedShiguangProjectSummary[]>([]);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await listShiguangProjects(accountId);
      setProjects(list);
    } catch {
      // Ignore IDB errors in restricted environments
    }
  }, [accountId]);

  const upsertProjectSummary = useCallback((summary: SavedShiguangProjectSummary) => {
    setProjects((prev) => {
      const rest = prev.filter((item) => item.projectId !== summary.projectId);
      return [summary, ...rest].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    listShiguangProjects(accountId)
      .then((list) => {
        if (!cancelled) setProjects(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return { projects, refreshProjects, upsertProjectSummary };
}
