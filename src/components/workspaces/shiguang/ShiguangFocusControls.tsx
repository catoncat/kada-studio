"use client";

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangStyleById,
  SHIGUANG_COPY_SCALE_MAX,
  SHIGUANG_COPY_SCALE_MIN,
  SHIGUANG_DEFAULT_SIG_SCALE_PCT,
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  SHIGUANG_SIG_SCALE_MAX,
  SHIGUANG_SIG_SCALE_MIN,
  type ShiguangCopyPlacement,
  type ShiguangFrameSlot,
} from "@/data/shiguang-catalog";
import { normalizeHexColor } from "@/lib/color-picker";
import { getDefaultLeftMountForOrder } from "@/lib/shiguang-wall-warp";
import { ShiguangInkColorPicker } from "./ShiguangInkColorPicker";
import { CompactSlider, SegmentedPills } from "./ShiguangWarmPrimitives";
import type { FocusTool, StageEditorProps } from "./useShiguangStageInteractions";
import type { ShiguangCutoutPreviewBg, ShiguangEdgeRefine } from "@/data/shiguang-catalog";

const names = { photo: "框内照片", figure: "人物", copy: "文案", signature: "落款", edge: "查边" };

interface ControlsProps extends StageEditorProps {
  readonly layers: readonly FocusTool[];
  readonly layer: FocusTool;
  readonly onSelect: (layer: FocusTool) => void;
  readonly edgeBg: ShiguangCutoutPreviewBg;
  readonly onEdgeBg: (bg: ShiguangCutoutPreviewBg) => void;
  readonly onChangeEdgeRefine: (next: ShiguangEdgeRefine, gesture?: symbol) => void;
}

function CopyInkPopover({
  value,
  officialInkHex,
  onChange,
}: {
  readonly value: string;
  readonly officialInkHex: string;
  readonly onChange: (nextInk: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const normalized = value.startsWith("#") ? normalizeHexColor(value) : null;
  const dotBg =
    value === "auto"
      ? "linear-gradient(135deg, #3A2A1F 50%, #E7D2B5 50%)"
      : normalized ?? normalizeHexColor(officialInkHex) ?? "#342118";

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={[
          "flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors",
          open
            ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] text-[var(--sg-text)]"
            : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[var(--sg-text-secondary)] hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]",
        ].join(" ")}
      >
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/25 dark:border-white/25"
          style={{ background: dotBg }}
        />
        <span>文字颜色</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="文字颜色设置"
          className="absolute bottom-full left-1/2 z-30 mb-2.5 w-[272px] -translate-x-1/2 whitespace-normal rounded-[10px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-panel)] p-3 shadow-xl"
        >
          <ShiguangInkColorPicker
            label="文字颜色"
            value={value}
            officialInkHex={officialInkHex}
            showSmartModes
            onChange={onChange}
          />
        </div>
      )}
    </div>
  );
}

export function ShiguangFocusControls({ layers, layer, onSelect, order, onPatchOrder, edgeBg, onEdgeBg, onChangeEdgeRefine }: ControlsProps) {
  const gesture = useRef<symbol | undefined>(undefined);
  const [photoSlot, setPhotoSlot] = useState<ShiguangFrameSlot>("primary");
  const isDual = order.frameLayout === "dual";
  const activePhotoSlot: ShiguangFrameSlot = isDual ? photoSlot : "primary";
  const isSecondaryPhoto = activePhotoSlot === "secondary";
  const { mount, placement, shadows, frameCrop } = order;
  const activeCrop = isSecondaryPhoto ? (order.secondaryFrameCrop ?? DEFAULT_SHIGUANG_FRAME_CROP) : frameCrop;
  const activeFit = isSecondaryPhoto ? (order.secondaryFrameFit ?? "cover") : order.frameFit;
  const activeWallStyle = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const slider = "w-[112px] shrink-0 xl:w-[132px]";
  const patch = (change: Parameters<typeof onPatchOrder>[0]) => onPatchOrder(change, gesture.current);

  function resetLayer() {
    switch (layer) {
      case "photo":
        if (isSecondaryPhoto) onPatchOrder({ secondaryFrameCrop: DEFAULT_SHIGUANG_FRAME_CROP }, Symbol());
        else onPatchOrder({ frameCrop: DEFAULT_SHIGUANG_FRAME_CROP }, Symbol());
        break;
      case "copy": {
        const { angleDeg, curvePct, perspectivePct, shiftPct, verticalShiftPct, scalePct, copyPlacement } = getDefaultLeftMountForOrder(order);
        onPatchOrder({ mount: { ...mount, angleDeg, curvePct, perspectivePct, shiftPct, verticalShiftPct, scalePct, copyPlacement } }, Symbol());
        break;
      }
      case "signature":
        onPatchOrder({ mount: { ...mount, sigScalePct: SHIGUANG_DEFAULT_SIG_SCALE_PCT, sigOffsetXPct: 0, sigOffsetYPct: 0 } }, Symbol());
        break;
      case "edge":
        onChangeEdgeRefine({ shrinkPx: 0, featherPx: 0 }, Symbol());
        break;
      case "figure":
        onPatchOrder({ placement: { ...placement, footOffsetPct: 0 } }, Symbol());
    }
  }

  return (
    <div
      className="flex min-h-[60px] shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 whitespace-nowrap border-t border-[var(--sg-border)] bg-[var(--sg-bg-panel)] px-3 py-2 xl:gap-x-6"
      onPointerDownCapture={(e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "range") gesture.current = Symbol();
      }}
      onPointerUp={() => { gesture.current = undefined; }}
      onLostPointerCapture={() => { gesture.current = undefined; }}
    >
      <div className="flex items-center gap-1">
        {layers.map((item) => (
          <button type="button" key={item} aria-pressed={item === layer} onClick={() => onSelect(item)}
            className="h-8 rounded-md px-3 text-[var(--sg-text-muted)] hover:bg-[var(--sg-bg-hover)] aria-pressed:bg-[var(--sg-accent-soft)] aria-pressed:text-[var(--sg-accent-text)]">
            {names[item]}
          </button>
        ))}
      </div>
      {layer === "copy" && (
        <>
          <SegmentedPills<ShiguangCopyPlacement>
            ariaLabel="文案落位"
            columns={3}
            value={mount.copyPlacement ?? "left-wall"}
            onChange={(copyPlacement) =>
              onPatchOrder({ mount: { ...mount, copyPlacement, shiftPct: 0, verticalShiftPct: 0 } }, Symbol())
            }
            options={[
              { value: "left-wall", label: "左墙" },
              { value: "bottom-left", label: "左下" },
              { value: "vertical", label: "竖排" },
            ]}
          />
          <CompactSlider className={slider} label="文案大小" value={mount.scalePct} min={SHIGUANG_COPY_SCALE_MIN} max={SHIGUANG_COPY_SCALE_MAX} unit="%"
            onChange={(scalePct) => patch({ mount: { ...mount, scalePct } })} />
          <CopyInkPopover
            value={mount.inkChoice}
            officialInkHex={activeWallStyle.ink}
            onChange={(inkChoice) => onPatchOrder({ mount: { ...mount, inkChoice } })}
          />
          <CompactSlider className={slider} label="弧度" value={mount.curvePct ?? 0} min={-10} max={10} step={0.1} unit="%"
            onChange={(curvePct) => patch({ mount: { ...mount, curvePct } })} />
          <CompactSlider className={slider} label="透视" value={mount.perspectivePct ?? 0} min={-10} max={10} step={0.1} unit="%"
            onChange={(perspectivePct) => patch({ mount: { ...mount, perspectivePct } })} />
          <CompactSlider className={slider} label="旋转" value={mount.angleDeg} min={-8} max={8} step={0.1} unit="°"
            onChange={(angleDeg) => patch({ mount: { ...mount, angleDeg } })} />
        </>
      )}
      {layer === "photo" && (
        <>
          {isDual && (
            <SegmentedPills<ShiguangFrameSlot>
              ariaLabel="画框选择"
              value={activePhotoSlot}
              onChange={setPhotoSlot}
              options={[{ value: "primary", label: "左框" }, { value: "secondary", label: "右框" }]}
            />
          )}
          <SegmentedPills<typeof order.frameFit>
            ariaLabel="画框裁切" value={activeFit}
            onChange={(frameFit) =>
              isSecondaryPhoto
                ? onPatchOrder({ secondaryFrameFit: frameFit }, Symbol())
                : onPatchOrder({ frameFit }, Symbol())
            }
            options={[{ value: "cover", label: "铺满画框" }, { value: "contain", label: "完整留边" }]}
          />
          {activeFit === "cover" && (
            <CompactSlider className="w-52" label="照片缩放" value={activeCrop.zoom} min={SHIGUANG_FRAME_ZOOM_MIN} max={SHIGUANG_FRAME_ZOOM_MAX}
              step={0.01} formatValue={(v) => `${Math.round(v * 100)}%`} onChange={(zoom) =>
                isSecondaryPhoto
                  ? patch({ secondaryFrameCrop: { ...activeCrop, zoom } })
                  : patch({ frameCrop: { ...activeCrop, zoom } })
              } />
          )}
        </>
      )}
      {layer === "figure" && (
        <>
          <CompactSlider className={slider} label="人物高度" value={placement.heightPct} min={25} max={85} step={0.1} unit="%"
            onChange={(heightPct) => patch({ placement: { ...placement, heightPct } })} />
          <CompactSlider className={slider} label="左右位置" value={placement.gapPct} min={-10} max={25} step={0.5} unit="%"
            onChange={(gapPct) => patch({ placement: { ...placement, gapPct } })} />
          <CompactSlider className={slider} label="脚底实影" value={shadows.contactStrength} min={0} max={100} unit="%"
            onChange={(contactStrength) => patch({ shadows: { ...shadows, contactStrength } })} />
          <CompactSlider className={slider} label="地面长影" value={shadows.castStrength} min={0} max={100} unit="%"
            onChange={(castStrength) => patch({ shadows: { ...shadows, castStrength } })} />
          <CompactSlider className={slider} label="墙面柔影" value={shadows.wallStrength} min={0} max={100} unit="%"
            onChange={(wallStrength) => patch({ shadows: { ...shadows, wallStrength } })} />
        </>
      )}
      {layer === "edge" && (
        <>
          <SegmentedPills<ShiguangCutoutPreviewBg> ariaLabel="查边底色" value={edgeBg} onChange={onEdgeBg} columns={3}
            options={[{ value: "black", label: "黑底" }, { value: "white", label: "白底" }, { value: "wall", label: "实墙" }]} />
          <CompactSlider className={slider} label="去白边" value={order.edgeRefine.shrinkPx} min={0} max={6} unit="px"
            onChange={(shrinkPx) => onChangeEdgeRefine({ ...order.edgeRefine, shrinkPx }, gesture.current)} />
          <CompactSlider className={slider} label="边缘羽化" value={order.edgeRefine.featherPx} min={0} max={6} unit="px"
            onChange={(featherPx) => onChangeEdgeRefine({ ...order.edgeRefine, featherPx }, gesture.current)} />
        </>
      )}
      {layer === "signature" && (
        <CompactSlider className="w-52" label="落款大小" value={mount.sigScalePct ?? SHIGUANG_DEFAULT_SIG_SCALE_PCT} min={SHIGUANG_SIG_SCALE_MIN} max={SHIGUANG_SIG_SCALE_MAX} unit="%"
          onChange={(sigScalePct) => patch({ mount: { ...mount, sigScalePct } })} />
      )}
      {(layer !== "photo" || activeFit === "cover") && (
        <button type="button" onClick={resetLayer} className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)]">
          <RotateCcw className="size-3.5" />{layer === "figure" ? "脚底归位" : layer === "edge" ? "复位边缘" : `复位${names[layer]}`}
        </button>
      )}
    </div>
  );
}
