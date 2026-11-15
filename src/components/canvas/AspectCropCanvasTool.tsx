"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowLeftRight, Check, Crop, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import {
  getActiveRevision,
  type DeliverableCard,
} from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  DccButton,
  DccCheckbox,
  PanelSection,
} from "@/components/ui/dcc-primitives";
import {
  cropImageByRect,
  type EngineImageMime,
  type NormRect,
} from "@/lib/engines";

export type CropPresetId =
  | "free"
  | "1:1"
  | "3:4"
  | "4:3"
  | "2:3"
  | "3:2"
  | "9:16"
  | "16:9";

type DragHandle = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";

interface CropPresetItem {
  id: CropPresetId;
  label: string;
  sub: string;
  ratio: number | null;
}

const CROP_PRESETS: CropPresetItem[] = [
  { id: "free", label: "自由", sub: "不锁比例", ratio: null },
  { id: "1:1", label: "1:1", sub: "方画幅", ratio: 1 },
  { id: "3:4", label: "3:4", sub: "影楼竖幅", ratio: 3 / 4 },
  { id: "4:3", label: "4:3", sub: "标准横幅", ratio: 4 / 3 },
  { id: "2:3", label: "2:3", sub: "全画幅竖", ratio: 2 / 3 },
  { id: "3:2", label: "3:2", sub: "全画幅横", ratio: 3 / 2 },
  { id: "9:16", label: "9:16", sub: "全屏竖版", ratio: 9 / 16 },
  { id: "16:9", label: "16:9", sub: "宽银幕", ratio: 16 / 9 },
];

const SWAP_PRESET_MAP: Partial<Record<CropPresetId, CropPresetId>> = {
  "3:4": "4:3",
  "4:3": "3:4",
  "2:3": "3:2",
  "3:2": "2:3",
  "9:16": "16:9",
  "16:9": "9:16",
};

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function computeCenteredNormRect(
  natW: number,
  natH: number,
  pixelRatio: number | null
): NormRect {
  if (!pixelRatio || natW <= 0 || natH <= 0) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  // normW * natW / (normH * natH) = pixelRatio => normW / normH = pixelRatio * (natH / natW)
  const normRatio = pixelRatio * (natH / natW);
  let w = 1;
  let h = w / normRatio;
  if (h > 1) {
    h = 1;
    w = h * normRatio;
  }
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

export interface AspectCropCanvasToolProps {
  card: DeliverableCard;
  canvasBgHex: string;
  onExit: () => void;
}

export function AspectCropCanvasTool({
  card,
  canvasBgHex,
  onExit,
}: AspectCropCanvasToolProps): React.JSX.Element {
  const { appendDeliverableRevision, settings } = useKadaStore();

  const activeRev = getActiveRevision(card);
  const imageUrl = activeRev?.dataUrl ?? "";

  const [natSize, setNatSize] = useState<{ w: number; h: number }>({
    w: activeRev?.width || 1200,
    h: activeRev?.height || 1600,
  });
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({
    w: 800,
    h: 600,
  });

  const [preset, setPreset] = useState<CropPresetId>("3:4");
  const [normRect, setNormRect] = useState<NormRect>({
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
  const [showThirdsGrid, setShowThirdsGrid] = useState<boolean>(true);
  const [showCenterCross, setShowCenterCross] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const viewportRef = useRef<HTMLDivElement>(null);
  const dragSessionRef = useRef<{
    handle: DragHandle;
    startClientX: number;
    startClientY: number;
    startRect: NormRect;
  } | null>(null);

  // Measure natural image dimensions and initialize 3:4 or free crop box
  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const img = new Image();
    if (!imageUrl.startsWith("data:") && !imageUrl.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (cancelled) return;
      const w = Math.max(1, img.naturalWidth || 1200);
      const h = Math.max(1, img.naturalHeight || 1600);
      setNatSize({ w, h });
      const initialPreset: CropPresetId = w > h ? "4:3" : "3:4";
      const ratioObj = CROP_PRESETS.find((p) => p.id === initialPreset);
      setPreset(initialPreset);
      setNormRect(computeCenteredNormRect(w, h, ratioObj?.ratio ?? null));
    };
    img.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  // Observe viewport container size to compute exact fitted image box
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({
          w: Math.max(80, rect.width - 40),
          h: Math.max(80, rect.height - 40),
        });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fittedStage = useMemo(() => {
    const scale = Math.min(
      containerSize.w / Math.max(1, natSize.w),
      containerSize.h / Math.max(1, natSize.h)
    );
    return {
      width: Math.max(48, Math.round(natSize.w * scale)),
      height: Math.max(48, Math.round(natSize.h * scale)),
    };
  }, [containerSize, natSize]);

  const activePresetRatio = useMemo(
    () => CROP_PRESETS.find((p) => p.id === preset)?.ratio ?? null,
    [preset]
  );

  const handleSelectPreset = useCallback(
    (nextId: CropPresetId) => {
      setPreset(nextId);
      const nextRatio = CROP_PRESETS.find((p) => p.id === nextId)?.ratio ?? null;
      if (nextRatio === null) return;
      setNormRect(computeCenteredNormRect(natSize.w, natSize.h, nextRatio));
    },
    [natSize]
  );

  const handleSwapOrientation = useCallback(() => {
    const swapped = SWAP_PRESET_MAP[preset];
    if (swapped) {
      handleSelectPreset(swapped);
      return;
    }
    // For "free", invert current pixel aspect around center
    const curPxW = normRect.w * natSize.w;
    const curPxH = normRect.h * natSize.h;
    if (curPxW > 0 && curPxH > 0) {
      const targetPxRatio = curPxH / curPxW;
      setNormRect(computeCenteredNormRect(natSize.w, natSize.h, targetPxRatio));
    }
  }, [preset, handleSelectPreset, normRect, natSize]);

  const handleResetFull = useCallback(() => {
    setNormRect(computeCenteredNormRect(natSize.w, natSize.h, activePresetRatio));
  }, [natSize, activePresetRatio]);

  const startDrag = (
    e: React.PointerEvent<HTMLElement>,
    handle: DragHandle
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragSessionRef.current = {
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: { ...normRect },
    };
  };

  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session) return;

    const dx = (e.clientX - session.startClientX) / Math.max(1, fittedStage.width);
    const dy = (e.clientY - session.startClientY) / Math.max(1, fittedStage.height);
    const s = session.startRect;
    const minNorm = 0.05;

    if (session.handle === "move") {
      setNormRect({
        x: clampVal(s.x + dx, 0, 1 - s.w),
        y: clampVal(s.y + dy, 0, 1 - s.h),
        w: s.w,
        h: s.h,
      });
      return;
    }

    const normRatio = activePresetRatio
      ? activePresetRatio * (natSize.h / Math.max(1, natSize.w))
      : null;

    if (!normRatio) {
      let left = s.x;
      let right = s.x + s.w;
      let top = s.y;
      let bottom = s.y + s.h;

      if (session.handle.includes("w")) {
        left = clampVal(s.x + dx, 0, right - minNorm);
      }
      if (session.handle.includes("e")) {
        right = clampVal(s.x + s.w + dx, left + minNorm, 1);
      }
      if (session.handle.includes("n")) {
        top = clampVal(s.y + dy, 0, bottom - minNorm);
      }
      if (session.handle.includes("s")) {
        bottom = clampVal(s.y + s.h + dy, top + minNorm, 1);
      }

      setNormRect({
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      });
      return;
    }

    // Aspect-ratio locked resize
    const anchorRight = s.x + s.w;
    const anchorBottom = s.y + s.h;
    const centerX = s.x + s.w / 2;
    const centerY = s.y + s.h / 2;

    let nextW = s.w;
    if (session.handle === "n" || session.handle === "s") {
      const rawH =
        session.handle === "s" ? s.h + dy : s.h - dy;
      nextW = rawH * normRatio;
    } else if (session.handle.includes("e")) {
      nextW = s.w + dx;
    } else if (session.handle.includes("w")) {
      nextW = s.w - dx;
    }

    // Determine max allowed width based on anchor edges
    let maxW = 1;
    if (session.handle === "se") {
      maxW = Math.min(1 - s.x, (1 - s.y) * normRatio);
    } else if (session.handle === "sw") {
      maxW = Math.min(anchorRight, (1 - s.y) * normRatio);
    } else if (session.handle === "ne") {
      maxW = Math.min(1 - s.x, anchorBottom * normRatio);
    } else if (session.handle === "nw") {
      maxW = Math.min(anchorRight, anchorBottom * normRatio);
    } else if (session.handle === "e") {
      const maxHalfH = Math.min(centerY, 1 - centerY);
      maxW = Math.min(1 - s.x, maxHalfH * 2 * normRatio);
    } else if (session.handle === "w") {
      const maxHalfH = Math.min(centerY, 1 - centerY);
      maxW = Math.min(anchorRight, maxHalfH * 2 * normRatio);
    } else if (session.handle === "s") {
      const maxHalfW = Math.min(centerX, 1 - centerX);
      maxW = Math.min(maxHalfW * 2, (1 - s.y) * normRatio);
    } else if (session.handle === "n") {
      const maxHalfW = Math.min(centerX, 1 - centerX);
      maxW = Math.min(maxHalfW * 2, anchorBottom * normRatio);
    }

    const upperW = Math.max(0, Math.min(1, normRatio, maxW));
    const minW = Math.max(minNorm, minNorm * normRatio);
    const lowerW = Math.min(minW, upperW);
    const clampedW = clampVal(nextW, lowerW, upperW);
    const clampedH = Math.min(1, clampedW / normRatio);

    let nx = s.x;
    let ny = s.y;
    if (session.handle === "se") {
      nx = s.x;
      ny = s.y;
    } else if (session.handle === "sw") {
      nx = anchorRight - clampedW;
      ny = s.y;
    } else if (session.handle === "ne") {
      nx = s.x;
      ny = anchorBottom - clampedH;
    } else if (session.handle === "nw") {
      nx = anchorRight - clampedW;
      ny = anchorBottom - clampedH;
    } else if (session.handle === "e") {
      nx = s.x;
      ny = centerY - clampedH / 2;
    } else if (session.handle === "w") {
      nx = anchorRight - clampedW;
      ny = centerY - clampedH / 2;
    } else if (session.handle === "s") {
      nx = centerX - clampedW / 2;
      ny = s.y;
    } else if (session.handle === "n") {
      nx = centerX - clampedW / 2;
      ny = anchorBottom - clampedH;
    }

    setNormRect({
      x: clampVal(nx, 0, 1 - clampedW),
      y: clampVal(ny, 0, 1 - clampedH),
      w: clampedW,
      h: clampedH,
    });
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (dragSessionRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragSessionRef.current = null;
    }
  };

  const pixelReadout = useMemo(() => {
    const pxX = Math.round(normRect.x * natSize.w);
    const pxY = Math.round(normRect.y * natSize.h);
    const pxW = Math.max(1, Math.round(normRect.w * natSize.w));
    const pxH = Math.max(1, Math.round(normRect.h * natSize.h));
    return { pxX, pxY, pxW, pxH };
  }, [normRect, natSize]);

  const handleApplyCrop = async () => {
    if (!activeRev || !imageUrl) return;
    setApplying(true);
    setErrorMsg("");
    try {
      const outputMime: EngineImageMime =
        settings.outputFormat === "jpg"
          ? "image/jpeg"
          : settings.outputFormat === "webp"
            ? "image/webp"
            : "image/png";

      const result = await cropImageByRect(imageUrl, normRect, outputMime, 4096);
      const label = preset === "free" ? "自由精裁" : `${preset} 精裁`;

      appendDeliverableRevision(card.id, {
        stage: "e3-crop",
        label,
        dataUrl: result.dataUrl,
        width: result.width,
        height: result.height,
        inputDataUrl: activeRev.dataUrl,
        parentRevId: activeRev.revId,
        recipe: {
          ...activeRev.recipe,
          mode: "e3-crop",
          ratio: preset === "free" ? "auto" : preset,
        },
      });
      toast.success(`已生成新修订版本：${label} (${result.width}×${result.height})`);
      onExit();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "应用精裁失败");
    } finally {
      setApplying(false);
    }
  };

  if (!activeRev) return <div />;

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left/Center Darkroom Crop Canvas */}
      <div
        ref={viewportRef}
        style={{ backgroundColor: canvasBgHex }}
        className="relative flex flex-1 min-w-0 min-h-0 items-center justify-center overflow-hidden p-5 select-none"
      >
        <div
          className="relative shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
          style={{
            width: `${fittedStage.width}px`,
            height: `${fittedStage.height}px`,
          }}
        >
          {/* Base Image */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={card.title}
            draggable={false}
            className="block h-full w-full object-fill pointer-events-none select-none"
          />

          {/* 4-Side Darkroom Exterior Shroud */}
          <div
            className="pointer-events-none absolute left-0 right-0 top-0 bg-[#09090B]/70"
            style={{ height: `${normRect.y * 100}%` }}
          />
          <div
            className="pointer-events-none absolute bottom-0 left-0 right-0 bg-[#09090B]/70"
            style={{ height: `${Math.max(0, (1 - normRect.y - normRect.h) * 100)}%` }}
          />
          <div
            className="pointer-events-none absolute left-0 bg-[#09090B]/70"
            style={{
              top: `${normRect.y * 100}%`,
              height: `${normRect.h * 100}%`,
              width: `${normRect.x * 100}%`,
            }}
          />
          <div
            className="pointer-events-none absolute right-0 bg-[#09090B]/70"
            style={{
              top: `${normRect.y * 100}%`,
              height: `${normRect.h * 100}%`,
              width: `${Math.max(0, (1 - normRect.x - normRect.w) * 100)}%`,
            }}
          />

          {/* Interactive Crop Box */}
          <div
            onPointerDown={(e) => startDrag(e, "move")}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            style={{
              left: `${normRect.x * 100}%`,
              top: `${normRect.y * 100}%`,
              width: `${normRect.w * 100}%`,
              height: `${normRect.h * 100}%`,
            }}
            className="absolute cursor-move border border-[#C89352] shadow-[0_0_0_1px_rgba(0,0,0,0.65)] touch-none"
          >
            {/* Rule of Thirds 9-Grid */}
            {showThirdsGrid && (
              <div className="pointer-events-none absolute inset-0">
                <div
                  className="absolute top-0 bottom-0 w-[1px] bg-white/30 shadow-[1px_0_0_rgba(0,0,0,0.35)]"
                  style={{ left: "33.3333%" }}
                />
                <div
                  className="absolute top-0 bottom-0 w-[1px] bg-white/30 shadow-[1px_0_0_rgba(0,0,0,0.35)]"
                  style={{ left: "66.6667%" }}
                />
                <div
                  className="absolute left-0 right-0 h-[1px] bg-white/30 shadow-[0_1px_0_rgba(0,0,0,0.35)]"
                  style={{ top: "33.3333%" }}
                />
                <div
                  className="absolute left-0 right-0 h-[1px] bg-white/30 shadow-[0_1px_0_rgba(0,0,0,0.35)]"
                  style={{ top: "66.6667%" }}
                />
              </div>
            )}

            {/* Center Crosshair */}
            {showCenterCross && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-5 w-5">
                  <div className="absolute left-1/2 top-0 bottom-0 w-[1px] -translate-x-1/2 bg-[#C89352]/80" />
                  <div className="absolute top-1/2 left-0 right-0 h-[1px] -translate-y-1/2 bg-[#C89352]/80" />
                </div>
              </div>
            )}

            {/* Live Compact Dimension Readout Tag */}
            <div className="dcc-mono pointer-events-none absolute left-1.5 top-1.5 rounded-[2px] border border-[#2A2A2E] bg-[#111113]/90 px-1.5 py-[1px] text-[10px] text-[#E4E4E8]">
              {preset === "free" ? "自由" : preset} · {pixelReadout.pxW}×
              {pixelReadout.pxH}
            </div>

            {/* 4 Corner Handles */}
            <div
              onPointerDown={(e) => startDrag(e, "nw")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -left-1.5 -top-1.5 h-3 w-3 cursor-nwse-resize border-l-2 border-t-2 border-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "ne")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -right-1.5 -top-1.5 h-3 w-3 cursor-nesw-resize border-r-2 border-t-2 border-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "sw")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-1.5 -left-1.5 h-3 w-3 cursor-nesw-resize border-b-2 border-l-2 border-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "se")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize border-b-2 border-r-2 border-[#F4F4F6]"
            />

            {/* 4 Edge Handles */}
            <div
              onPointerDown={(e) => startDrag(e, "n")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute left-1/2 -top-1 h-2 w-6 -translate-x-1/2 cursor-ns-resize bg-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "s")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -bottom-1 left-1/2 h-2 w-6 -translate-x-1/2 cursor-ns-resize bg-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "w")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -left-1 top-1/2 h-6 w-2 -translate-y-1/2 cursor-ew-resize bg-[#F4F4F6]"
            />
            <div
              onPointerDown={(e) => startDrag(e, "e")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="absolute -right-1 top-1/2 h-6 w-2 -translate-y-1/2 cursor-ew-resize bg-[#F4F4F6]"
            />
          </div>
        </div>
      </div>

      {/* Right 248px E3 Crop Control Sidebar */}
      <aside className="flex w-[248px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D] text-[#E4E4E8]">
        <div className="flex h-[28px] items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#DCDCE0]">
            <Crop className="h-3.5 w-3.5 text-[#C89352]" />
            <span>比例精裁 (E3 本地几何)</span>
          </div>
          <button
            type="button"
            onClick={onExit}
            title="退出精裁 (Esc)"
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[2px] text-[#7E7E86] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <PanelSection title="画幅比例预设" defaultOpen>
            <div className="grid grid-cols-2 gap-1.5">
              {CROP_PRESETS.map((item) => {
                const active = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPreset(item.id)}
                    className={`flex h-[32px] items-center justify-between rounded-[2px] border px-2 text-left transition-colors ${
                      active
                        ? "border-[#C89352] bg-[#26211B] text-[#F0F0F4]"
                        : "border-[#262629] bg-[#131315] text-[#A4A4AC] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                    }`}
                  >
                    <span className="dcc-mono text-[11px] font-medium">
                      {item.label}
                    </span>
                    <span className="text-[10px] text-[#7E7E86]">
                      {item.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 pt-1">
              <DccButton
                variant="secondary"
                size="xs"
                onClick={handleSwapOrientation}
                icon={<ArrowLeftRight className="h-3 w-3" />}
                className="flex-1"
              >
                横竖互换
              </DccButton>
              <DccButton
                variant="secondary"
                size="xs"
                onClick={handleResetFull}
                icon={<RotateCcw className="h-3 w-3" />}
                className="flex-1"
              >
                满幅居中
              </DccButton>
            </div>
          </PanelSection>

          <PanelSection title="构图辅助线" defaultOpen>
            <div className="space-y-2">
              <DccCheckbox
                checked={showThirdsGrid}
                onChange={setShowThirdsGrid}
                label="九宫格三分构图线"
              />
              <DccCheckbox
                checked={showCenterCross}
                onChange={setShowCenterCross}
                label="中心视觉十字准星"
              />
            </div>
          </PanelSection>

          <PanelSection title="像素几何读数" defaultOpen>
            <div className="space-y-1.5 rounded-[2px] border border-[#242428] bg-[#131315] p-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[#8E8E96]">源图分辨率</span>
                <span className="dcc-mono text-[#DCDCE0]">
                  {natSize.w} × {natSize.h} px
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8E8E96]">精裁后尺寸</span>
                <span className="dcc-mono text-[#C89352]">
                  {pixelReadout.pxW} × {pixelReadout.pxH} px
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8E8E96]">左上角起点</span>
                <span className="dcc-mono text-[#9E9EA6]">
                  X:{pixelReadout.pxX} · Y:{pixelReadout.pxY}
                </span>
              </div>
            </div>
          </PanelSection>

          {errorMsg && (
            <div className="m-2.5 rounded-[2px] border border-[#613034] bg-[#2A1618] px-2 py-1.5 text-[11px] text-[#F0A0A4]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 border-t border-[#0B0B0C] bg-[#18181A] p-2.5">
          <DccButton
            variant="secondary"
            size="sm"
            onClick={onExit}
            disabled={applying}
          >
            取消
          </DccButton>
          <DccButton
            variant="accent"
            size="sm"
            loading={applying}
            onClick={handleApplyCrop}
            icon={<Check className="h-3.5 w-3.5" />}
            className="flex-1"
          >
            应用精裁
          </DccButton>
        </div>
      </aside>
    </div>
  );
}
