"use client";

import type React from "react";
import { useEffect, useEffectEvent, useRef } from "react";
import {
  DEFAULT_SHIGUANG_FRAME_CROP,
  SHIGUANG_COPY_SCALE_MAX,
  SHIGUANG_COPY_SCALE_MIN,
  SHIGUANG_DEFAULT_SIG_SCALE_PCT,
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  SHIGUANG_SIG_SCALE_MAX,
  SHIGUANG_SIG_SCALE_MIN,
  type ShiguangFrameSlot,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import {
  computeCrossPageMountedBounds,
  computeSceneGeometry,
  type ResolvedShiguangAssets,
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
import type { Point2D } from "@/lib/shiguang-wall-warp";

export type StageTarget = "vertical" | "crosspage";
export type StageLayer = "figure" | "photo" | "copy" | "signature";
export type FocusTool = StageLayer | "edge";
export type PatchOrder = (patch: Partial<ShiguangOrderState>, gesture?: symbol) => void;

export interface StageEditorProps {
  readonly order: ShiguangOrderState;
  readonly assets: ResolvedShiguangAssets;
  readonly onPatchOrder: PatchOrder;
  readonly onRequestMainPhoto: () => void;
  readonly onRequestSecondaryPhoto?: () => void;
}

export interface InteractionOptions extends StageEditorProps {
  readonly wallVisible: boolean;
  readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly target: StageTarget;
  readonly onOpenFocus?: (target: StageTarget) => void;
  readonly onSelectLayer?: (layer: StageLayer) => void;
  readonly onSelectWall?: () => void;
  readonly onHover: (handle: CopyGizmoHandleKind | null) => void;
  readonly onActive: (hit: Hit | null) => void;
  /** 在文案块正文上单击（未拖动）时进入就地改字，point 是画布归一化坐标。 */
  readonly onEditCopy?: (point: { readonly xNorm: number; readonly yNorm: number }) => void;
}

export type Hit =
  | { kind: "copy"; handle: CopyGizmoHandleKind; center: Point2D; right: number }
  | { kind: "photo"; slot: ShiguangFrameSlot; sourceWidth: number; sourceHeight: number; width: number; height: number }
  | { kind: "figure" | "signature" };

interface DragSession {
  readonly id: number;
  readonly gesture: symbol;
  readonly hit: Hit;
  readonly origin: Point2D;
  readonly order: ShiguangOrderState;
  moved: boolean;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number) => Math.round(v * 10) / 10;

function pointOnCanvas(el: HTMLCanvasElement, event: { clientX: number; clientY: number }) {
  const rect = el.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) * el.width) / Math.max(1, rect.width),
    y: ((event.clientY - rect.top) * el.height) / Math.max(1, rect.height),
  };
}

function hitTest(el: HTMLCanvasElement, { x, y }: Point2D, order: ShiguangOrderState, assets: ResolvedShiguangAssets, wallVisible: boolean): Hit | null {
  const { width, height } = el;
  const g = computeSceneGeometry(width, height, order, assets);
  if (g.figW && x >= g.figX && x <= g.figX + g.figW && y >= g.figY && y <= g.figY + g.figH) {
    return { kind: "figure" };
  }
  for (const frame of g.frames) {
    if (x >= frame.fx && x <= frame.fx + frame.fw && y >= frame.fy && y <= frame.fy + frame.fh) {
      return {
        kind: "photo",
        slot: frame.slot,
        sourceWidth: frame.photoSrcW,
        sourceHeight: frame.photoSrcH,
        width: frame.innerW,
        height: frame.innerH,
      };
    }
  }
  if (!g.isCrossPage || !wallVisible) return null;
  const gizmo = computeCopyGizmoGeometry(width, height, order, assets.copyMaskImg);
  const handle = hitTestCopyGizmo(x, y, gizmo);
  if (!handle && !assets.signatureImg) return null;
  const bounds = computeCrossPageMountedBounds(width, height, order, assets);
  const sig = bounds.find((b) => b.kind === "signature");
  if ((!handle || handle === "body") && sig &&
      x / width >= sig.leftNorm - 0.015 && x / width <= sig.rightNorm + 0.015 &&
      y / height >= sig.topNorm - 0.02 && y / height <= sig.bottomNorm + 0.02) {
    return { kind: "signature" };
  }
  if (!handle || !gizmo) return null;
  const right = bounds.find((b) => b.kind === "copy")?.rightNorm ?? 0.38;
  return { kind: "copy", center: gizmo.center, handle, right };
}

function dragPatch(d: DragSession, el: HTMLCanvasElement, point: Point2D, assets: ResolvedShiguangAssets): Partial<ShiguangOrderState> {
  const { order, hit, origin } = d;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const dxNorm = dx / el.width;
  const dyNorm = dy / el.height;
  switch (hit.kind) {
    case "figure":
      return {
        placement: {
          ...order.placement,
          gapPct: clamp(round(order.placement.gapPct + (dx / (el.height * 0.8)) * 100), -10, 40),
          footOffsetPct: clamp(round(order.placement.footOffsetPct + dyNorm * 100), -10, 6),
        },
      };
    case "photo":
      if (hit.slot === "secondary") {
        return {
          secondaryFrameCrop: computeFrameCropDrag({
            startCrop: order.secondaryFrameCrop ?? DEFAULT_SHIGUANG_FRAME_CROP,
            dxCanvasPx: dx, dyCanvasPx: dy,
            innerW: hit.width, innerH: hit.height,
            photoSrcW: hit.sourceWidth, photoSrcH: hit.sourceHeight,
            mainPhotoW: assets.secondaryPhotoImg?.naturalWidth ?? 0,
            mainPhotoH: assets.secondaryPhotoImg?.naturalHeight ?? 0,
            faceDirection: order.secondaryFaceDirection ?? "right",
          }),
        };
      }
      return {
        frameCrop: computeFrameCropDrag({
          startCrop: order.frameCrop,
          dxCanvasPx: dx, dyCanvasPx: dy,
          innerW: hit.width, innerH: hit.height,
          photoSrcW: hit.sourceWidth, photoSrcH: hit.sourceHeight,
          mainPhotoW: assets.mainPhotoImg?.naturalWidth ?? 0,
          mainPhotoH: assets.mainPhotoImg?.naturalHeight ?? 0,
          faceDirection: order.faceDirection,
        }),
      };
    case "signature":
      return {
        mount: {
          ...order.mount,
          sigOffsetXPct: clamp(round((order.mount.sigOffsetXPct ?? 0) + dxNorm * 100), -40, 40),
          sigOffsetYPct: clamp(round((order.mount.sigOffsetYPct ?? 0) + dyNorm * 100), -40, 40),
        },
      };
    case "copy":
      return {
        mount: computeMountPatchFromGizmoDrag({
          handle: hit.handle, startOrder: order, dxNorm, dyNorm,
          startCanvasPt: origin, curCanvasPt: point,
          gizmoCenter: hit.center, maxCopyRightNorm: hit.right,
        }),
      };
  }
}

export function useShiguangStageInteractions({
  canvasRef, target, order, assets, wallVisible, onPatchOrder, onOpenFocus, onRequestMainPhoto, onRequestSecondaryPhoto,
  onSelectLayer, onSelectWall, onHover, onActive, onEditCopy,
}: InteractionOptions) {
  const dragRef = useRef<DragSession | null>(null);
  const lastTap = useRef<{ handle: CopyGizmoHandleKind; time: number; x: number; y: number } | null>(null);
  const blankPress = useRef(false);

  const wheel = useEffectEvent((event: WheelEvent) => {
    const el = canvasRef.current;
    if (!el || !event.deltaY || event.ctrlKey || dragRef.current) return;
    const hit = hitTest(el, pointOnCanvas(el, event), order, assets, wallVisible);
    if (!hit) return;
    if (hit.kind === "photo") {
      if (hit.slot === "secondary") {
        if (!assets.secondaryPhotoImg || (order.secondaryFrameFit ?? "cover") !== "cover") return;
      } else if (!assets.mainPhotoImg || order.frameFit !== "cover") {
        return;
      }
    }
    event.preventDefault();
    onSelectLayer?.(hit.kind);
    const step = event.deltaY < 0 ? 1 : -1;
    const { mount, frameCrop, placement } = order;
    switch (hit.kind) {
      case "copy":
        onPatchOrder({
          mount: {
            ...mount,
            scalePct: clamp(mount.scalePct + step * 4, SHIGUANG_COPY_SCALE_MIN, SHIGUANG_COPY_SCALE_MAX),
          },
        });
        break;
      case "signature":
        onPatchOrder({
          mount: {
            ...mount,
            sigScalePct: clamp(
              (mount.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT) + step * 4,
              SHIGUANG_SIG_SCALE_MIN,
              SHIGUANG_SIG_SCALE_MAX,
            ),
          },
        });
        break;
      case "figure":
        onPatchOrder({ placement: { ...placement, heightPct: clamp(round(placement.heightPct + step * 2), 25, 85) } });
        break;
      case "photo": {
        if (hit.slot === "secondary") {
          const cur = order.secondaryFrameCrop ?? DEFAULT_SHIGUANG_FRAME_CROP;
          const zoom = clamp(Number((cur.zoom + step * 0.08).toFixed(2)), SHIGUANG_FRAME_ZOOM_MIN, SHIGUANG_FRAME_ZOOM_MAX);
          onPatchOrder({ secondaryFrameCrop: { ...cur, zoom } });
        } else {
          const zoom = clamp(Number((frameCrop.zoom + step * 0.08).toFixed(2)), SHIGUANG_FRAME_ZOOM_MIN, SHIGUANG_FRAME_ZOOM_MAX);
          onPatchOrder({ frameCrop: { ...frameCrop, zoom } });
        }
      }
    }
  });

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const listener = (event: WheelEvent) => wheel(event);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, [canvasRef]);

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    const el = e.currentTarget;
    const origin = pointOnCanvas(el, e);
    const hit = hitTest(el, origin, order, assets, wallVisible);
    blankPress.current = !hit;
    const previous = lastTap.current;
    lastTap.current = null;
    if (!hit) {
      onSelectWall?.();
      return;
    }
    onSelectLayer?.(hit.kind);
    if (hit.kind === "photo") {
      if (hit.slot === "secondary") {
        if (!order.secondaryPhotoUrl) onRequestSecondaryPhoto?.();
        if (!assets.secondaryPhotoImg || (order.secondaryFrameFit ?? "cover") !== "cover") return;
      } else {
        if (!order.mainPhotoUrl) onRequestMainPhoto();
        if (!assets.mainPhotoImg || order.frameFit !== "cover") return;
      }
    }
    if (hit.kind === "copy" && hit.handle !== "body") {
      const time = performance.now();
      if (previous?.handle === hit.handle && time - previous.time <= 420 &&
          Math.hypot(e.clientX - previous.x, e.clientY - previous.y) <= 12) {
        onPatchOrder({ mount: resetGizmoHandleToPreset(order, hit.handle) }, Symbol());
        return;
      }
      lastTap.current = { handle: hit.handle, time, x: e.clientX, y: e.clientY };
    }
    el.setPointerCapture(e.pointerId);
    dragRef.current = { id: e.pointerId, gesture: Symbol(), origin, order, hit, moved: false };
    onActive(hit);
    el.style.cursor = hit.kind === "copy" ? getCopyGizmoCursor(hit.handle, true) : "grabbing";
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary) return;
    const el = e.currentTarget;
    const point = pointOnCanvas(el, e);
    const d = dragRef.current;
    if (!d) {
      const hit = hitTest(el, point, order, assets, wallVisible);
      onHover(hit?.kind === "copy" ? hit.handle : null);
      if (hit?.kind === "photo") {
        const hasPhoto = hit.slot === "secondary" ? Boolean(order.secondaryPhotoUrl) : Boolean(order.mainPhotoUrl);
        const fitMode = hit.slot === "secondary" ? (order.secondaryFrameFit ?? "cover") : order.frameFit;
        if (!hasPhoto) el.style.cursor = "pointer";
        else if (fitMode === "contain") el.style.cursor = onSelectLayer ? "pointer" : "default";
        else el.style.cursor = "grab";
      } else if (hit?.kind === "copy") el.style.cursor = getCopyGizmoCursor(hit.handle, false);
      else el.style.cursor = hit ? "grab" : "default";
      return;
    }
    if (d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(point.x - d.origin.x, point.y - d.origin.y) * el.clientWidth / el.width < 3) return;
    d.moved = true;
    lastTap.current = null;
    onPatchOrder(dragPatch(d, el, point, assets), d.gesture);
  }

  function finish(e: React.PointerEvent<HTMLCanvasElement>, mayEditCopy: boolean) {
    const session = dragRef.current;
    if (!session || session.id !== e.pointerId) return;
    dragRef.current = null;
    onActive(null);
    const el = e.currentTarget;
    el.style.cursor = "";
    if (mayEditCopy && onEditCopy && !session.moved &&
        session.hit.kind === "copy" && session.hit.handle === "body") {
      onEditCopy({ xNorm: session.origin.x / el.width, yNorm: session.origin.y / el.height });
    }
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: React.PointerEvent<HTMLCanvasElement>) => finish(e, true),
    onPointerCancel: (e: React.PointerEvent<HTMLCanvasElement>) => finish(e, false),
    onLostPointerCapture: (e: React.PointerEvent<HTMLCanvasElement>) => finish(e, false),
    onPointerLeave: () => { if (!dragRef.current) onHover(null); },
    onDoubleClick: () => { if (blankPress.current) onOpenFocus?.(target); },
  };
}
