import type { ShiguangOrderState } from "@/data/shiguang-catalog";
import {
  buildWallMountTransformParams,
  computeUnwarpedCopyRect,
  getDefaultLeftMountForOrder,
  transformWallMountPoint,
  type Point2D,
  type ShiguangLayerImage,
} from "@/lib/shiguang-wall-warp";

export type CopyGizmoHandleKind = "body" | "curve" | "rotate" | "perspective";

export interface CopyGizmoRenderState {
  readonly visible: boolean;
  readonly hoveredHandle?: CopyGizmoHandleKind | null;
  readonly activeHandle?: CopyGizmoHandleKind | null;
}

export interface CopyGizmoGeometry {
  readonly center: Point2D;
  readonly curveHandle: Point2D;
  readonly rotateHandle: Point2D;
  readonly rotateStemStart: Point2D;
  readonly perspectiveHandle: Point2D;
  readonly bottomMid: Point2D;
  readonly outline: readonly Point2D[];
  readonly hitRadius: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function computeCopyGizmoGeometry(
  width: number,
  height: number,
  order: ShiguangOrderState,
  copyMaskImg: ShiguangLayerImage | null,
): CopyGizmoGeometry | null {
  if (width <= height) return null;
  const rect = computeUnwarpedCopyRect(width, height, order, copyMaskImg);
  if (!rect) return null;

  const p = buildWallMountTransformParams(width, height, order);
  const padX = 0.009 * width;
  const padY = 0.015 * height;
  const x0 = rect.lx - padX;
  const x1 = rect.lx + rect.dw + padX;
  const y0 = rect.ly - padY;
  const y1 = rect.ly + rect.dh + padY;

  const outline: Point2D[] = [];
  const edgeSegs = 20;
  for (let i = 0; i <= edgeSegs; i++) {
    outline.push(transformWallMountPoint(x0 + ((x1 - x0) * i) / edgeSegs, y0, p));
  }
  for (let i = 1; i <= 8; i++) {
    outline.push(transformWallMountPoint(x1, y0 + ((y1 - y0) * i) / 8, p));
  }
  for (let i = edgeSegs; i >= 0; i--) {
    outline.push(transformWallMountPoint(x0 + ((x1 - x0) * i) / edgeSegs, y1, p));
  }
  for (let i = 7; i >= 1; i--) {
    outline.push(transformWallMountPoint(x0, y0 + ((y1 - y0) * i) / 8, p));
  }

  const center = transformWallMountPoint(rect.lx + rect.dw / 2, rect.ly + rect.dh / 2, p);
  const curveHandle = transformWallMountPoint(rect.lx + rect.dw / 2, y0, p);
  const topRightCorner = transformWallMountPoint(x1, y0, p);
  const perspectiveHandle = transformWallMountPoint(x1, rect.ly + rect.dh / 2, p);
  const bottomMid = transformWallMountPoint(rect.lx + rect.dw / 2, y1, p);

  const outVecX = topRightCorner.x - center.x;
  const outVecY = topRightCorner.y - center.y;
  const outLen = Math.max(1, Math.hypot(outVecX, outVecY));
  const stemLen = 0.026 * height;
  const rotateHandle: Point2D = {
    x: topRightCorner.x + (outVecX / outLen) * stemLen,
    y: topRightCorner.y + (outVecY / outLen) * stemLen,
  };

  return {
    center,
    curveHandle,
    rotateHandle,
    rotateStemStart: topRightCorner,
    perspectiveHandle,
    bottomMid,
    outline,
    hitRadius: Math.max(40, 0.03 * height),
  };
}

function pointInPolygon(px: number, py: number, poly: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hitTestCopyGizmo(
  px: number,
  py: number,
  gizmo: CopyGizmoGeometry | null,
): CopyGizmoHandleKind | null {
  if (!gizmo) return null;
  const r = gizmo.hitRadius;
  if (Math.hypot(px - gizmo.rotateHandle.x, py - gizmo.rotateHandle.y) <= r) {
    return "rotate";
  }
  if (Math.hypot(px - gizmo.curveHandle.x, py - gizmo.curveHandle.y) <= r) {
    return "curve";
  }
  if (Math.hypot(px - gizmo.perspectiveHandle.x, py - gizmo.perspectiveHandle.y) <= r) {
    return "perspective";
  }
  if (pointInPolygon(px, py, gizmo.outline)) {
    return "body";
  }
  return null;
}

export function getCopyGizmoCursor(
  handle: CopyGizmoHandleKind | null,
  dragging: boolean,
): string {
  if (handle === "curve") return "ns-resize";
  if (handle === "perspective") return "ew-resize";
  if (handle === "rotate") return "crosshair";
  if (handle === "body") return dragging ? "grabbing" : "grab";
  return dragging ? "grabbing" : "grab";
}

export function drawCopyGizmoOverlay(
  ctx: CanvasRenderingContext2D,
  gizmo: CopyGizmoGeometry,
  order: ShiguangOrderState,
  state: CopyGizmoRenderState,
): void {
  if (!state.visible || gizmo.outline.length < 4) return;
  const h = ctx.canvas.height;
  const focusHandle = state.activeHandle ?? state.hoveredHandle ?? null;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(gizmo.outline[0].x, gizmo.outline[0].y);
  for (let i = 1; i < gizmo.outline.length; i++) {
    ctx.lineTo(gizmo.outline[i].x, gizmo.outline[i].y);
  }
  ctx.closePath();

  ctx.strokeStyle = "rgba(16, 13, 10, 0.34)";
  ctx.lineWidth = Math.max(2.4, h * 0.0022);
  ctx.setLineDash([]);
  ctx.stroke();

  ctx.strokeStyle = focusHandle ? "rgba(222, 170, 102, 0.96)" : "rgba(200, 147, 82, 0.72)";
  ctx.lineWidth = Math.max(1.5, h * 0.0014);
  ctx.setLineDash([Math.round(h * 0.006), Math.round(h * 0.004)]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.moveTo(gizmo.rotateStemStart.x, gizmo.rotateStemStart.y);
  ctx.lineTo(gizmo.rotateHandle.x, gizmo.rotateHandle.y);
  ctx.strokeStyle = "rgba(200, 147, 82, 0.88)";
  ctx.lineWidth = Math.max(1.5, h * 0.0014);
  ctx.stroke();

  const drawKnob = (
    pt: Point2D,
    kind: CopyGizmoHandleKind,
    drawGlyph: (r: number) => void,
  ) => {
    const active = focusHandle === kind;
    const r = Math.max(14, h * (active ? 0.0158 : 0.0136));
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
    ctx.shadowBlur = h * 0.005;
    ctx.shadowOffsetY = h * 0.0015;
    ctx.fillStyle = active ? "#E2B170" : "#1B1917";
    ctx.strokeStyle = active ? "#181410" : "#DDA968";
    ctx.lineWidth = Math.max(2, h * 0.0016);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.shadowColor = "transparent";
    ctx.strokeStyle = active ? "#181410" : "#F5DFC0";
    ctx.fillStyle = active ? "#181410" : "#F5DFC0";
    ctx.lineWidth = Math.max(1.8, r * 0.13);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawGlyph(r);
    ctx.restore();
  };

  // 1. Top-mid handle: Wall arc curvature
  drawKnob(gizmo.curveHandle, "curve", (r) => {
    ctx.beginPath();
    ctx.arc(0, r * 0.24, r * 0.54, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(-r * 0.18, -r * 0.34);
    ctx.moveTo(0, -r * 0.56);
    ctx.lineTo(r * 0.18, -r * 0.34);
    ctx.stroke();
  });

  // 2. Top-right stem handle: Rotation
  drawKnob(gizmo.rotateHandle, "rotate", (r) => {
    const ar = r * 0.46;
    ctx.beginPath();
    ctx.arc(0, 0, ar, -Math.PI * 0.75, Math.PI * 0.65);
    ctx.stroke();
    const tipX = ar * Math.cos(Math.PI * 0.65);
    const tipY = ar * Math.sin(Math.PI * 0.65);
    ctx.beginPath();
    ctx.moveTo(tipX - r * 0.24, tipY - r * 0.08);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX + r * 0.08, tipY - r * 0.24);
    ctx.stroke();
  });

  // 3. Right-mid handle: 3D Wall perspective convergence
  drawKnob(gizmo.perspectiveHandle, "perspective", (r) => {
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, -r * 0.46);
    ctx.lineTo(r * 0.42, -r * 0.26);
    ctx.lineTo(r * 0.42, r * 0.26);
    ctx.lineTo(-r * 0.42, r * 0.46);
    ctx.closePath();
    ctx.stroke();
  });

  if (focusHandle) {
    const curveVal = order.mount.curvePct ?? 0;
    const perspVal = order.mount.perspectivePct ?? 0;
    const angVal = order.mount.angleDeg;
    const fmtSigned = (n: number, suffix: string) =>
      `${n > 0 ? `+${n.toFixed(1)}` : n.toFixed(1)}${suffix}`;

    let label = "";
    if (focusHandle === "curve") {
      label = state.activeHandle
        ? `墙面弧度 ${fmtSigned(curveVal, "%")}`
        : `上下拖调墙面弧度 ${fmtSigned(curveVal, "%")} · 双击复位`;
    } else if (focusHandle === "rotate") {
      label = state.activeHandle
        ? `旋转倾角 ${fmtSigned(angVal, "°")}`
        : `拖拽旋转 ${fmtSigned(angVal, "°")} · 双击复位`;
    } else if (focusHandle === "perspective") {
      label = state.activeHandle
        ? `墙面透视 ${fmtSigned(perspVal, "%")}`
        : `左右拖调墙面透视 ${fmtSigned(perspVal, "%")} · 双击复位`;
    } else {
      label = state.activeHandle
        ? `移动位置 · 字号 ${order.mount.scalePct}%`
        : `拖拽移动 · 滚轮缩放 (${order.mount.scalePct}%)`;
    }

    const fontPx = Math.max(13, Math.round(h * 0.0175));
    ctx.font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    const padH = fontPx * 0.85;
    const pillW = ctx.measureText(label).width + padH * 2;
    const pillH = Math.round(fontPx * 1.72);
    const pillX = clamp(gizmo.bottomMid.x - pillW / 2, h * 0.02, ctx.canvas.width * 0.49 - pillW);
    const pillY = Math.min(h * 0.92, gizmo.bottomMid.y + h * 0.016);

    ctx.fillStyle = "rgba(18, 17, 16, 0.92)";
    ctx.strokeStyle = "rgba(200, 147, 82, 0.76)";
    ctx.lineWidth = Math.max(1.2, h * 0.001);
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#F6E7D0";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
  }

  ctx.restore();
}

export function computeMountPatchFromGizmoDrag(params: {
  readonly handle: CopyGizmoHandleKind;
  readonly startOrder: ShiguangOrderState;
  readonly dxNorm: number;
  readonly dyNorm: number;
  readonly startCanvasPt: Point2D;
  readonly curCanvasPt: Point2D;
  readonly gizmoCenter: Point2D;
  readonly maxCopyRightNorm: number;
}): ShiguangOrderState["mount"] {
  const {
    handle,
    startOrder,
    dxNorm,
    dyNorm,
    startCanvasPt,
    curCanvasPt,
    gizmoCenter,
    maxCopyRightNorm,
  } = params;
  const m = startOrder.mount;

  if (handle === "curve") {
    const nextCurve = clamp(Number(((m.curvePct ?? 0) - dyNorm * 75).toFixed(1)), -10, 10);
    return { ...m, curvePct: nextCurve };
  }

  if (handle === "perspective") {
    const nextPersp = clamp(Number(((m.perspectivePct ?? 0) + dxNorm * 75).toFixed(1)), -10, 10);
    return { ...m, perspectivePct: nextPersp };
  }

  if (handle === "rotate") {
    const a0 = Math.atan2(startCanvasPt.y - gizmoCenter.y, startCanvasPt.x - gizmoCenter.x);
    const a1 = Math.atan2(curCanvasPt.y - gizmoCenter.y, curCanvasPt.x - gizmoCenter.x);
    let deltaDeg = ((a1 - a0) * 180) / Math.PI;
    if (deltaDeg > 180) deltaDeg -= 360;
    if (deltaDeg < -180) deltaDeg += 360;
    const nextAng = clamp(Number((m.angleDeg + deltaDeg).toFixed(1)), -8, 8);
    return { ...m, angleDeg: nextAng };
  }

  const maxDeltaRightPct = (0.485 - maxCopyRightNorm) * 100;
  const shiftPct = clamp(
    Number(Math.min(m.shiftPct + dxNorm * 100, m.shiftPct + maxDeltaRightPct).toFixed(1)),
    -20,
    28,
  );
  const verticalShiftPct = clamp(
    Number(((m.verticalShiftPct ?? 0) + dyNorm * 100).toFixed(1)),
    -35,
    35,
  );
  return { ...m, shiftPct, verticalShiftPct };
}

export function resetGizmoHandleToPreset(
  order: ShiguangOrderState,
  handle: CopyGizmoHandleKind,
): ShiguangOrderState["mount"] {
  const preset = getDefaultLeftMountForOrder(order);
  if (handle === "curve") return { ...order.mount, curvePct: preset.curvePct ?? 0 };
  if (handle === "perspective") return { ...order.mount, perspectivePct: preset.perspectivePct ?? 0 };
  if (handle === "rotate") return { ...order.mount, angleDeg: preset.angleDeg };
  return preset;
}
