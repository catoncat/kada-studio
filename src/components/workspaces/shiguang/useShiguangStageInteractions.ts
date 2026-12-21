"use client";

import type React from "react";
import { useEffect, useRef } from "react";
import {
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeSceneGeometry,
  type ResolvedShiguangAssets,
  type SceneGeometry,
} from "@/lib/shiguang-compositor";
import {
  computeCopyGizmoGeometry,
  computeMountPatchFromGizmoDrag,
  getCopyGizmoCursor,
  hitTestCopyGizmo,
  resetGizmoHandleToPreset,
  type CopyGizmoHandleKind,
} from "@/lib/shiguang-copy-gizmo";
import { computeFrameCropDrag } from "@/lib/shiguang-frame-crop";
import { loadHtmlImage } from "@/lib/shiguang-matting";
import type { Point2D } from "@/lib/shiguang-wall-warp";

export interface ShiguangStageInteractionOptions {
  readonly verticalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly order: ShiguangOrderState;
  readonly assets?: ResolvedShiguangAssets;
  readonly onPatchOrder?: (patch: Partial<ShiguangOrderState>) => void;
  readonly onOpenZoom: (target: "vertical" | "crosspage") => void;
  readonly onRequestMainPhoto?: () => void;
  readonly onDragSeamActive?: (active: boolean) => void;
  readonly onCopyGizmoStateChange?: (state: {
    readonly hoveredHandle: CopyGizmoHandleKind | null;
    readonly activeHandle: CopyGizmoHandleKind | null;
  }) => void;
}

type DragKind = "figure" | "frame-crop" | "copy-gizmo" | "signature";

interface DragSession {
  readonly kind: DragKind;
  readonly gizmoHandle?: CopyGizmoHandleKind;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startCanvasPt: Point2D;
  readonly gizmoCenter: Point2D;
  readonly rectW: number;
  readonly rectH: number;
  readonly canvasW: number;
  readonly canvasH: number;
  readonly startOrder: ShiguangOrderState;
  readonly startGeometry: SceneGeometry;
  readonly mainPhotoW: number;
  readonly mainPhotoH: number;
  readonly maxCopyRightNorm: number;
  moved: boolean;
}

const EMPTY_ASSETS: ResolvedShiguangAssets = {
  wallImg: null,
  mainPhotoImg: null,
  cutoutImg: null,
  copyMaskImg: null,
  signatureImg: null,
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function useShiguangStageInteractions({
  verticalCanvasRef,
  crossCanvasRef,
  order,
  assets,
  onPatchOrder,
  onOpenZoom,
  onRequestMainPhoto,
  onDragSeamActive,
  onCopyGizmoStateChange,
}: ShiguangStageInteractionOptions) {
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const hoveredHandleRef = useRef<CopyGizmoHandleKind | null>(null);
  const lastGizmoTapRef = useRef<{
    readonly handle: CopyGizmoHandleKind;
    readonly timeMs: number;
    readonly clientX: number;
    readonly clientY: number;
  } | null>(null);
  const fallbackAssetsRef = useRef<ResolvedShiguangAssets>(EMPTY_ASSETS);
  const orderRef = useRef(order);
  const patchRef = useRef(onPatchOrder);
  const assetsRef = useRef(assets);

  useEffect(() => {
    orderRef.current = order;
    patchRef.current = onPatchOrder;
    assetsRef.current = assets;
  });

  useEffect(() => {
    if (assets) return;
    let cancelled = false;
    if (!order.mainPhotoUrl) {
      fallbackAssetsRef.current = { ...fallbackAssetsRef.current, mainPhotoImg: null };
    } else {
      loadHtmlImage(order.mainPhotoUrl)
        .then((img) => {
          if (!cancelled) fallbackAssetsRef.current = { ...fallbackAssetsRef.current, mainPhotoImg: img };
        })
        .catch(() => {});
    }
    if (!order.cutoutDataUrl) {
      fallbackAssetsRef.current = { ...fallbackAssetsRef.current, cutoutImg: null };
    } else {
      loadHtmlImage(order.cutoutDataUrl)
        .then((img) => {
          if (!cancelled) fallbackAssetsRef.current = { ...fallbackAssetsRef.current, cutoutImg: img };
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [assets, order.mainPhotoUrl, order.cutoutDataUrl]);

  const getEffAssets = () => assetsRef.current ?? fallbackAssetsRef.current;

  useEffect(() => {
    const bindWheel = (el: HTMLCanvasElement | null, target: "vertical" | "crosspage") => {
      if (!el) return () => {};
      const onWheel = (e: WheelEvent) => {
        const patchFn = patchRef.current;
        if (!patchFn) return;
        const rect = el.getBoundingClientRect();
        const px = ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width);
        const py = ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height);
        const cur = orderRef.current;
        const g = computeSceneGeometry(el.width, el.height, cur, getEffAssets());
        const step = e.deltaY < 0 ? 1 : -1;

        if (target === "crosspage" && px < el.width * 0.5) {
          e.preventDefault();
          patchFn({
            mount: { ...cur.mount, scalePct: clamp(Math.round(cur.mount.scalePct + step * 4), 50, 180) },
          });
        } else if (
          g.figW > 0 &&
          g.figH > 0 &&
          px >= g.figX &&
          px <= g.figX + g.figW &&
          py >= g.figY &&
          py <= g.figY + g.figH
        ) {
          e.preventDefault();
          patchFn({
            placement: {
              ...cur.placement,
              heightPct: clamp(Number((cur.placement.heightPct + step * 2).toFixed(1)), 25, 85),
            },
          });
        } else if (
          cur.frameFit === "cover" &&
          cur.mainPhotoUrl &&
          px >= g.innerX &&
          px <= g.innerX + g.innerW &&
          py >= g.innerY &&
          py <= g.innerY + g.innerH
        ) {
          e.preventDefault();
          patchFn({
            frameCrop: {
              ...cur.frameCrop,
              zoom: clamp(
                Number((cur.frameCrop.zoom + step * 0.08).toFixed(2)),
                SHIGUANG_FRAME_ZOOM_MIN,
                SHIGUANG_FRAME_ZOOM_MAX,
              ),
            },
          });
        }
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    };
    const uV = bindWheel(verticalCanvasRef.current, "vertical");
    const uC = bindWheel(crossCanvasRef.current, "crosspage");
    return () => {
      uV();
      uC();
    };
  }, [verticalCanvasRef, crossCanvasRef]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>, target: "vertical" | "crosspage") => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width);
    const py = ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height);
    const curOrder = orderRef.current;
    const effAssets = getEffAssets();
    const g = computeSceneGeometry(el.width, el.height, curOrder, effAssets);

    if (
      !curOrder.mainPhotoUrl &&
      onRequestMainPhoto &&
      px >= g.fx &&
      px <= g.fx + g.fw &&
      py >= g.fy &&
      py <= g.fy + g.fh
    ) {
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
      onRequestMainPhoto();
      return;
    }

    if (!onPatchOrder) return;
    let kind: DragKind | null = null;
    let gizmoHandle: CopyGizmoHandleKind | undefined;
    let gizmoCenter: Point2D = { x: el.width * 0.245, y: el.height * 0.42 };
    let maxCopyRightNorm = 0.38;

    const gizmo =
      target === "crosspage"
        ? computeCopyGizmoGeometry(el.width, el.height, curOrder, effAssets.copyMaskImg)
        : null;
    if (gizmo) gizmoCenter = gizmo.center;
    const hitGizmo = gizmo ? hitTestCopyGizmo(px, py, gizmo) : null;

    if (hitGizmo && hitGizmo !== "body") {
      const now = performance.now();
      const prevTap = lastGizmoTapRef.current;
      if (
        prevTap &&
        prevTap.handle === hitGizmo &&
        now - prevTap.timeMs <= 420 &&
        Math.hypot(e.clientX - prevTap.clientX, e.clientY - prevTap.clientY) <= 12
      ) {
        lastGizmoTapRef.current = null;
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 180);
        onPatchOrder({ mount: resetGizmoHandleToPreset(curOrder, hitGizmo) });
        onCopyGizmoStateChange?.({ hoveredHandle: hitGizmo, activeHandle: null });
        return;
      }
      lastGizmoTapRef.current = {
        handle: hitGizmo,
        timeMs: now,
        clientX: e.clientX,
        clientY: e.clientY,
      };
      kind = "copy-gizmo";
      gizmoHandle = hitGizmo;
      suppressClickRef.current = true;
    } else {
      lastGizmoTapRef.current = null;
      if (
        g.figW > 0 &&
        g.figH > 0 &&
        px >= g.figX &&
        px <= g.figX + g.figW &&
        py >= g.figY &&
        py <= g.figY + g.figH
      ) {
        kind = "figure";
      } else if (
        curOrder.frameFit === "cover" &&
        curOrder.mainPhotoUrl &&
        px >= g.innerX &&
        px <= g.innerX + g.innerW &&
        py >= g.innerY &&
        py <= g.innerY + g.innerH
      ) {
        kind = "frame-crop";
      } else if (target === "crosspage" && px < el.width * 0.5) {
        const bounds = computeCrossPageMountedBounds(el.width, el.height, curOrder, effAssets);
        const u = px / el.width;
        const v = py / el.height;
        const sigB = bounds.find((b) => b.kind === "signature");
        const copyB = bounds.find((b) => b.kind === "copy");
        if (copyB) maxCopyRightNorm = copyB.rightNorm;
        if (
          sigB &&
          u >= sigB.leftNorm - 0.015 &&
          u <= sigB.rightNorm + 0.015 &&
          v >= sigB.topNorm - 0.02 &&
          v <= sigB.bottomNorm + 0.02
        ) {
          kind = "signature";
        } else if (hitGizmo === "body" || copyB || curOrder.copy.kind !== "none") {
          kind = "copy-gizmo";
          gizmoHandle = "body";
        }
      }
    }

    if (!kind) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (kind === "copy-gizmo" || kind === "signature") {
      onDragSeamActive?.(true);
    }
    if (kind === "copy-gizmo" && gizmoHandle) {
      el.style.cursor = getCopyGizmoCursor(gizmoHandle, true);
      onCopyGizmoStateChange?.({ hoveredHandle: gizmoHandle, activeHandle: gizmoHandle });
    }
    const mainImg = effAssets.mainPhotoImg;
    dragRef.current = {
      kind,
      gizmoHandle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCanvasPt: { x: px, y: py },
      gizmoCenter,
      rectW: Math.max(1, rect.width),
      rectH: Math.max(1, rect.height),
      canvasW: el.width,
      canvasH: el.height,
      startOrder: curOrder,
      startGeometry: g,
      mainPhotoW: mainImg ? Math.max(1, mainImg.naturalWidth || mainImg.width) : 0,
      mainPhotoH: mainImg ? Math.max(1, mainImg.naturalHeight || mainImg.height) : 0,
      maxCopyRightNorm,
      moved: false,
    };
  };

  const handlePointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
    target: "vertical" | "crosspage",
  ) => {
    const el = e.currentTarget;
    const d = dragRef.current;
    if (!d) {
      if (target === "crosspage") {
        const rect = el.getBoundingClientRect();
        const px = ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width);
        const py = ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height);
        const gizmo = computeCopyGizmoGeometry(
          el.width,
          el.height,
          orderRef.current,
          getEffAssets().copyMaskImg,
        );
        const hit = hitTestCopyGizmo(px, py, gizmo);
        el.style.cursor = hit ? getCopyGizmoCursor(hit, false) : "";
        if (hit !== hoveredHandleRef.current) {
          hoveredHandleRef.current = hit;
          onCopyGizmoStateChange?.({ hoveredHandle: hit, activeHandle: null });
        }
      }
      return;
    }

    if (!onPatchOrder) return;
    const dxPx = e.clientX - d.startClientX;
    const dyPx = e.clientY - d.startClientY;
    if (Math.hypot(dxPx, dyPx) >= 3) {
      d.moved = true;
      lastGizmoTapRef.current = null;
    }
    if (!d.moved) return;

    const dxNorm = dxPx / d.rectW;
    const dyNorm = dyPx / d.rectH;
    const s = d.startOrder;
    if (d.kind === "figure") {
      const zoneRatio = (d.canvasH * 0.8) / d.canvasW;
      onPatchOrder({
        placement: {
          ...s.placement,
          gapPct: clamp(Number((s.placement.gapPct + (dxNorm / Math.max(0.1, zoneRatio)) * 100).toFixed(1)), -10, 40),
          footOffsetPct: clamp(Number((s.placement.footOffsetPct + dyNorm * 100).toFixed(1)), -10, 6),
        },
      });
    } else if (d.kind === "frame-crop") {
      if (d.mainPhotoW > 0 && d.mainPhotoH > 0 && d.startGeometry.photoSrcW > 0 && d.startGeometry.photoSrcH > 0) {
        const dxCanvasPx = (dxPx * d.canvasW) / d.rectW;
        const dyCanvasPx = (dyPx * d.canvasH) / d.rectH;
        onPatchOrder({
          frameCrop: computeFrameCropDrag({
            startCrop: s.frameCrop,
            dxCanvasPx,
            dyCanvasPx,
            innerW: d.startGeometry.innerW,
            innerH: d.startGeometry.innerH,
            photoSrcW: d.startGeometry.photoSrcW,
            photoSrcH: d.startGeometry.photoSrcH,
            mainPhotoW: d.mainPhotoW,
            mainPhotoH: d.mainPhotoH,
            faceDirection: s.faceDirection,
          }),
        });
      } else {
        const xSign = s.faceDirection === "left" ? 1 : -1;
        onPatchOrder({
          frameCrop: {
            ...s.frameCrop,
            panX: clamp(Number((s.frameCrop.panX + xSign * dxNorm * 2.2).toFixed(3)), -1, 1),
            panY: clamp(Number((s.frameCrop.panY - dyNorm * 2.2).toFixed(3)), -1, 1),
          },
        });
      }
    } else if (d.kind === "signature") {
      onPatchOrder({
        mount: {
          ...s.mount,
          sigOffsetXPct: clamp(Number(((s.mount.sigOffsetXPct ?? 0) + dxNorm * 100).toFixed(1)), -40, 40),
          sigOffsetYPct: clamp(Number(((s.mount.sigOffsetYPct ?? 0) + dyNorm * 100).toFixed(1)), -40, 40),
        },
      });
    } else {
      const rect = el.getBoundingClientRect();
      const curCanvasPt: Point2D = {
        x: ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width),
        y: ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height),
      };
      onPatchOrder({
        mount: computeMountPatchFromGizmoDrag({
          handle: d.gizmoHandle ?? "body",
          startOrder: s,
          dxNorm,
          dyNorm,
          startCanvasPt: d.startCanvasPt,
          curCanvasPt,
          gizmoCenter: d.gizmoCenter,
          maxCopyRightNorm: d.maxCopyRightNorm,
        }),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    if (el.hasPointerCapture?.(e.pointerId)) {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore released capture
      }
    }
    const d = dragRef.current;
    if (d?.kind === "copy-gizmo" || d?.kind === "signature") {
      onDragSeamActive?.(false);
    }
    if (d?.kind === "copy-gizmo") {
      el.style.cursor = hoveredHandleRef.current ? getCopyGizmoCursor(hoveredHandleRef.current, false) : "";
      onCopyGizmoStateChange?.({ hoveredHandle: hoveredHandleRef.current, activeHandle: null });
    }
    if (d?.moved || (d?.kind === "copy-gizmo" && d.gizmoHandle && d.gizmoHandle !== "body")) {
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 140);
    }
    dragRef.current = null;
  };

  const handleCrossPointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) return;
    e.currentTarget.style.cursor = "";
    if (hoveredHandleRef.current !== null) {
      hoveredHandleRef.current = null;
      onCopyGizmoStateChange?.({ hoveredHandle: null, activeHandle: null });
    }
  };

  const handleCrossDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onPatchOrder) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * el.width) / Math.max(1, rect.width);
    const py = ((e.clientY - rect.top) * el.height) / Math.max(1, rect.height);
    const curOrder = orderRef.current;
    const gizmo = computeCopyGizmoGeometry(el.width, el.height, curOrder, getEffAssets().copyMaskImg);
    const hit = hitTestCopyGizmo(px, py, gizmo);
    if (hit && hit !== "body") {
      e.stopPropagation();
      lastGizmoTapRef.current = null;
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 160);
      onPatchOrder({ mount: resetGizmoHandleToPreset(curOrder, hit) });
    }
  };

  const openZoomSafe = (target: "vertical" | "crosspage") => {
    if (!suppressClickRef.current) onOpenZoom(target);
  };

  return {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleCrossPointerLeave,
    handleCrossDoubleClick,
    openZoomSafe,
  };
}
