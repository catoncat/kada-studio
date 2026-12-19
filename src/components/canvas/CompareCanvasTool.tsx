"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  Columns2,
  Crosshair,
  Eye,
  Layers,
  Loader2,
  Minus,
  Move,
  Plus,
  RotateCcw,
  SplitSquareHorizontal,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import type {
  DeliverableCard,
  DeliverableRevision,
  RawPhotoItem,
} from "@/types/kada";
import { DccButton, SegmentedControl } from "@/components/ui/dcc-primitives";
import { isEditableEventTarget } from "@/lib/multi-select";
import {
  COMPARE_ALIGN_SCALE_LIMITS,
  IDENTITY_COMPARE_ALIGNMENT,
  computeBaseLayerBox,
  estimateCompareAlignment,
  isIdentityAlignment,
  type CompareAlignment,
  type CompareAlignmentResult,
  type ImageDims,
} from "@/lib/engines";

export type CompareLayoutMode = "split" | "side-by-side";

export type CompareBaseSelection =
  | { mode: "direct-input" }
  | { mode: "origin-raw" }
  | { mode: "rev"; revIndex: number }
  | { mode: "custom"; url: string; label?: string };

export interface ResolvedCompareInfo {
  url: string;
  label: string;
  identicalSingleImport: boolean;
  activeMode: "direct-input" | "origin-raw" | "rev" | "custom";
  revIndex: number;
}

export interface CompareCanvasToolProps {
  card: DeliverableCard;
  activeRev: DeliverableRevision;
  activeRevIdx: number;
  zoom: "fit" | 1 | 1.5 | 2;
  canvasBgHex: string;
  resolvedCompareInfo: ResolvedCompareInfo;
  directInputLabel: string;
  originRawUrl: string;
  rawPool: RawPhotoItem[];
  onSelectCompareBase: (sel: CompareBaseSelection) => void;
  onClickUploadCustomBase: () => void;
  onOpenContextMenu: (x: number, y: number) => void;
  onAlignModeChange?: (active: boolean) => void;
  rightControls?: React.ReactNode;
}

type AlignSource = "identity" | "auto" | "manual";

interface PairAlignEntry {
  current: CompareAlignment;
  source: AlignSource;
  autoResult?: CompareAlignmentResult | null;
}

const MAX_ALIGN_CACHE_PAIRS = 64;
const pairAlignCache = new Map<string, Map<string, PairAlignEntry>>();
const pairAlignOrder: Array<{ outKey: string; baseKey: string }> = [];

function getCachedPairAlign(
  outKey: string,
  baseKey: string
): PairAlignEntry | undefined {
  return pairAlignCache.get(outKey)?.get(baseKey);
}

function setCachedPairAlign(
  outKey: string,
  baseKey: string,
  entry: PairAlignEntry
): void {
  let inner = pairAlignCache.get(outKey);
  if (!inner) {
    inner = new Map();
    pairAlignCache.set(outKey, inner);
  }
  const existed = inner.has(baseKey);
  inner.set(baseKey, entry);
  if (!existed) {
    pairAlignOrder.push({ outKey, baseKey });
    while (pairAlignOrder.length > MAX_ALIGN_CACHE_PAIRS) {
      const oldest = pairAlignOrder.shift();
      if (!oldest) break;
      const bucket = pairAlignCache.get(oldest.outKey);
      bucket?.delete(oldest.baseKey);
      if (bucket && bucket.size === 0) {
        pairAlignCache.delete(oldest.outKey);
      }
    }
  }
}

function clampVal(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function roundTo(v: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function computeFrameSize(
  viewport: { width: number; height: number },
  outDims: ImageDims | null,
  zoom: "fit" | 1 | 1.5 | 2
): { width: number; height: number } | null {
  if (!outDims || outDims.width <= 0 || outDims.height <= 0) return null;
  if (viewport.width <= 0 || viewport.height <= 0) return null;
  const availW = Math.max(64, viewport.width - 24);
  const availH = Math.max(64, viewport.height - 24);
  const fitScale = Math.min(availW / outDims.width, availH / outDims.height);
  const scale = zoom === "fit" ? fitScale : Math.max(fitScale * zoom, zoom);
  return {
    width: Math.max(1, Math.round(outDims.width * scale)),
    height: Math.max(1, Math.round(outDims.height * scale)),
  };
}

interface CompactAlignNumberProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shiftStep: number;
  scrubPerPx: number;
  unit: string;
  precision: number;
  defaultValue: number;
  onChange: (next: number) => void;
}

function CompactAlignNumber({
  label,
  value,
  min,
  max,
  step,
  shiftStep,
  scrubPerPx,
  unit,
  precision,
  defaultValue,
  onChange,
}: CompactAlignNumberProps): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const scrubRef = useRef<{ startX: number; startVal: number; moved: boolean } | null>(
    null
  );

  useEffect(() => {
    if (editing) {
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const parsed = Number.parseFloat(draft.trim());
    if (Number.isFinite(parsed)) {
      onChange(roundTo(clampVal(parsed, min, max), precision));
    }
  };

  const isModified = Math.abs(value - defaultValue) > 1e-4;
  const displayVal =
    precision === 0
      ? `${value > 0 && defaultValue === 0 ? "+" : ""}${Math.round(value)}${unit}`
      : `${value.toFixed(precision)}${unit}`;

  return (
    <div className="inline-flex h-[20px] items-center rounded-[2px] border border-[#262629] bg-[#111113] text-[10px]">
      <span
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubRef.current = { startX: e.clientX, startVal: value, moved: false };
        }}
        onPointerMove={(e) => {
          const s = scrubRef.current;
          if (!s) return;
          const dx = e.clientX - s.startX;
          if (Math.abs(dx) > 2) s.moved = true;
          const rate = e.shiftKey ? scrubPerPx * 0.25 : scrubPerPx;
          onChange(roundTo(clampVal(s.startVal + dx * rate, min, max), precision));
        }}
        onPointerUp={(e) => {
          if (scrubRef.current) {
            scrubRef.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }
        }}
        onDoubleClick={() => onChange(defaultValue)}
        title={`左右拖动调整${label}（双击复位）`}
        className="cursor-ew-resize select-none border-r border-[#222226] px-1.5 text-[#8E8E96] hover:text-[#E4E4E8]"
      >
        {label}
      </span>

      <button
        type="button"
        aria-label={`减小${label}`}
        onClick={(e) => {
          const d = e.shiftKey ? shiftStep : step;
          onChange(roundTo(clampVal(value - d, min, max), precision));
        }}
        className="flex h-full w-[16px] items-center justify-center text-[#7E7E86] hover:bg-[#1E1E22] hover:text-[#E4E4E8]"
      >
        <Minus className="h-2.5 w-2.5" />
      </button>

      {editing ? (
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditing(false);
            }
          }}
          className="dcc-mono h-full w-[48px] bg-[#18181B] px-1 text-center text-[10px] text-[#F0D0A8] outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(value.toFixed(precision));
            setEditing(true);
          }}
          title="点击输入精确数值"
          className={`dcc-mono h-full min-w-[48px] px-1 text-center transition-colors ${
            isModified ? "text-[#F0D0A8]" : "text-[#B4B4BC]"
          } hover:bg-[#1B1B1F]`}
        >
          {displayVal}
        </button>
      )}

      <button
        type="button"
        aria-label={`增大${label}`}
        onClick={(e) => {
          const d = e.shiftKey ? shiftStep : step;
          onChange(roundTo(clampVal(value + d, min, max), precision));
        }}
        className="flex h-full w-[16px] items-center justify-center text-[#7E7E86] hover:bg-[#1E1E22] hover:text-[#E4E4E8]"
      >
        <Plus className="h-2.5 w-2.5" />
      </button>
    </div>
  );
}

export function CompareCanvasTool({
  card,
  activeRev,
  activeRevIdx,
  zoom,
  canvasBgHex,
  resolvedCompareInfo,
  directInputLabel,
  originRawUrl,
  rawPool,
  onSelectCompareBase,
  onClickUploadCustomBase,
  onOpenContextMenu,
  onAlignModeChange,
  rightControls,
}: CompareCanvasToolProps): React.JSX.Element {
  const [compareLayout, setCompareLayout] = useState<CompareLayoutMode>("split");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [holdingCompareBase, setHoldingCompareBase] = useState<boolean>(false);
  const [alignMode, setAlignMode] = useState<boolean>(false);
  const [onionSkinPref, setOnionSkinPref] = useState<boolean>(false);
  const [manualAutoRunning, setManualAutoRunning] = useState<boolean>(false);
  const [pairRenderTick, setPairRenderTick] = useState<number>(0);
  const [spacePressed, setSpacePressed] = useState<boolean>(false);

  const [outDimsEntry, setOutDimsEntry] = useState<{
    url: string;
    dims: ImageDims;
  } | null>(null);
  const [baseDimsEntry, setBaseDimsEntry] = useState<{
    url: string;
    dims: ImageDims;
  } | null>(null);

  const [splitViewportSize, setSplitViewportSize] = useState({
    width: 0,
    height: 0,
  });
  const [sidePaneSize, setSidePaneSize] = useState({ width: 0, height: 0 });

  const splitViewportRef = useRef<HTMLDivElement>(null);
  const splitFrameRef = useRef<HTMLDivElement>(null);
  const sideLeftScrollRef = useRef<HTMLDivElement>(null);
  const sideRightScrollRef = useRef<HTMLDivElement>(null);
  const sideLeftFrameRef = useRef<HTMLDivElement>(null);
  const outImgRef = useRef<HTMLImageElement>(null);
  const baseImgRef = useRef<HTMLImageElement>(null);

  const syncingSideScrollRef = useRef<boolean>(false);
  const isDraggingSplitRef = useRef<boolean>(false);
  const panDragRef = useRef<{
    container: HTMLDivElement;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    sideSync?: "left" | "right";
  } | null>(null);
  const alignDragRef = useRef<{
    startX: number;
    startY: number;
    baseDx: number;
    baseDy: number;
    pxPerCssX: number;
    pxPerCssY: number;
  } | null>(null);

  const autoAbortRef = useRef<AbortController | null>(null);
  const prevZoomRef = useRef<typeof zoom>(zoom);
  const scrollCenterRef = useRef<{ cx: number; cy: number }>({ cx: 0.5, cy: 0.5 });

  const outputUrl = activeRev.dataUrl;
  const baseUrl = resolvedCompareInfo.url;
  const hasComparablePair = Boolean(
    outputUrl && baseUrl && !resolvedCompareInfo.identicalSingleImport
  );
  const onionSkin = alignMode && onionSkinPref;

  // Derived per-pair alignment & auto-alignment status (zero synchronous setState in effects).
  void pairRenderTick;
  const cachedPair =
    hasComparablePair && outputUrl !== baseUrl
      ? getCachedPairAlign(outputUrl, baseUrl)
      : undefined;
  const alignment: CompareAlignment =
    cachedPair?.current ?? IDENTITY_COMPARE_ALIGNMENT;
  const alignSource: AlignSource = cachedPair?.source ?? "identity";
  const isAutoAligning =
    manualAutoRunning ||
    (hasComparablePair &&
      outputUrl !== baseUrl &&
      cachedPair?.autoResult === undefined);

  const outDims = useMemo<ImageDims | null>(() => {
    if (outDimsEntry && outDimsEntry.url === outputUrl) return outDimsEntry.dims;
    if (activeRev.width && activeRev.height) {
      return { width: activeRev.width, height: activeRev.height };
    }
    return null;
  }, [outDimsEntry, outputUrl, activeRev.width, activeRev.height]);

  const baseDims = useMemo<ImageDims | null>(() => {
    if (baseDimsEntry && baseDimsEntry.url === baseUrl) return baseDimsEntry.dims;
    return null;
  }, [baseDimsEntry, baseUrl]);

  // Notify parent when alignMode changes so global ArrowLeft/Right card stepping pauses.
  useEffect(() => {
    onAlignModeChange?.(alignMode);
    return () => {
      onAlignModeChange?.(false);
    };
  }, [alignMode, onAlignModeChange]);

  // Catch already-cached images whose onLoad may not refire when switching layout/src.
  useEffect(() => {
    let rafId = 0;
    const outImg = outImgRef.current;
    const baseImg = baseImgRef.current;
    const needOut =
      outImg && outImg.complete && outImg.naturalWidth > 0 && outImg.naturalHeight > 0;
    const needBase =
      baseImg &&
      baseImg.complete &&
      baseImg.naturalWidth > 0 &&
      baseImg.naturalHeight > 0;
    if (needOut || needBase) {
      rafId = window.requestAnimationFrame(() => {
        if (needOut && outImg) {
          setOutDimsEntry((prev) =>
            prev?.url === outputUrl &&
            prev.dims.width === outImg.naturalWidth &&
            prev.dims.height === outImg.naturalHeight
              ? prev
              : {
                  url: outputUrl,
                  dims: { width: outImg.naturalWidth, height: outImg.naturalHeight },
                }
          );
        }
        if (needBase && baseImg) {
          setBaseDimsEntry((prev) =>
            prev?.url === baseUrl &&
            prev.dims.width === baseImg.naturalWidth &&
            prev.dims.height === baseImg.naturalHeight
              ? prev
              : {
                  url: baseUrl,
                  dims: {
                    width: baseImg.naturalWidth,
                    height: baseImg.naturalHeight,
                  },
                }
          );
        }
      });
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [outputUrl, baseUrl, compareLayout]);

  // Observe viewport sizes for exact output-aspect frame sizing.
  useEffect(() => {
    const el = splitViewportRef.current;
    if (!el || compareLayout !== "split" || !hasComparablePair) return;
    const update = () => {
      setSplitViewportSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [compareLayout, hasComparablePair]);

  useEffect(() => {
    const el = sideLeftScrollRef.current;
    if (!el || compareLayout !== "side-by-side" || !hasComparablePair) return;
    const update = () => {
      setSidePaneSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [compareLayout, hasComparablePair]);

  const effectiveOutDims = useMemo<ImageDims>(
    () => outDims ?? { width: 1000, height: 1000 },
    [outDims]
  );
  const effectiveBaseDims = useMemo<ImageDims>(
    () => baseDims ?? effectiveOutDims,
    [baseDims, effectiveOutDims]
  );

  const clampAlignment = useCallback(
    (raw: CompareAlignment): CompareAlignment => {
      const maxDx = Math.max(200, Math.round(effectiveOutDims.width * 0.65));
      const maxDy = Math.max(200, Math.round(effectiveOutDims.height * 0.65));
      return {
        dx: roundTo(clampVal(raw.dx, -maxDx, maxDx), 1),
        dy: roundTo(clampVal(raw.dy, -maxDy, maxDy), 1),
        scale: roundTo(
          clampVal(
            raw.scale,
            COMPARE_ALIGN_SCALE_LIMITS.min,
            COMPARE_ALIGN_SCALE_LIMITS.max
          ),
          4
        ),
      };
    },
    [effectiveOutDims.width, effectiveOutDims.height]
  );

  const applyManualAlignment = useCallback(
    (updater: CompareAlignment | ((prev: CompareAlignment) => CompareAlignment)) => {
      if (!outputUrl || !baseUrl) return;
      const existing = getCachedPairAlign(outputUrl, baseUrl);
      const prev = existing?.current ?? IDENTITY_COMPARE_ALIGNMENT;
      const nextRaw = typeof updater === "function" ? updater(prev) : updater;
      const next = clampAlignment(nextRaw);
      const nextSource: AlignSource = isIdentityAlignment(next)
        ? "identity"
        : "manual";
      setCachedPairAlign(outputUrl, baseUrl, {
        current: next,
        source: nextSource,
        autoResult: existing?.autoResult,
      });
      setPairRenderTick((t) => t + 1);
    },
    [clampAlignment, outputUrl, baseUrl]
  );

  const handleResetAlignment = useCallback(() => {
    if (!outputUrl || !baseUrl) return;
    const existing = getCachedPairAlign(outputUrl, baseUrl);
    setCachedPairAlign(outputUrl, baseUrl, {
      current: IDENTITY_COMPARE_ALIGNMENT,
      source: "identity",
      autoResult: existing?.autoResult,
    });
    setPairRenderTick((t) => t + 1);
  }, [outputUrl, baseUrl]);

  // Automatic registration when entering compare or switching base/output pair.
  useEffect(() => {
    autoAbortRef.current?.abort();
    autoAbortRef.current = null;

    if (!hasComparablePair || outputUrl === baseUrl) {
      return;
    }

    const cached = getCachedPairAlign(outputUrl, baseUrl);
    if (cached && cached.autoResult !== undefined) {
      return;
    }

    const controller = new AbortController();
    autoAbortRef.current = controller;

    void estimateCompareAlignment(outputUrl, baseUrl, {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        const latest = getCachedPairAlign(outputUrl, baseUrl);
        if (latest?.source === "manual") {
          setCachedPairAlign(outputUrl, baseUrl, { ...latest, autoResult: res });
          setPairRenderTick((t) => t + 1);
          return;
        }
        if (res && res.confident) {
          const next: CompareAlignment = {
            dx: roundTo(res.dx, 1),
            dy: roundTo(res.dy, 1),
            scale: roundTo(res.scale, 4),
          };
          const src: AlignSource = isIdentityAlignment(next) ? "identity" : "auto";
          setCachedPairAlign(outputUrl, baseUrl, {
            current: next,
            source: src,
            autoResult: res,
          });
        } else {
          setCachedPairAlign(outputUrl, baseUrl, {
            current: IDENTITY_COMPARE_ALIGNMENT,
            source: "identity",
            autoResult: res,
          });
        }
        setPairRenderTick((t) => t + 1);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setCachedPairAlign(outputUrl, baseUrl, {
          current: IDENTITY_COMPARE_ALIGNMENT,
          source: "identity",
          autoResult: null,
        });
        setPairRenderTick((t) => t + 1);
      });

    return () => {
      controller.abort();
    };
  }, [hasComparablePair, outputUrl, baseUrl]);

  const handleTriggerAutoAlign = useCallback(async () => {
    if (!hasComparablePair || isAutoAligning) return;
    if (outputUrl === baseUrl) {
      handleResetAlignment();
      toast.success("底图与成片一致，无需对齐");
      return;
    }

    autoAbortRef.current?.abort();
    const controller = new AbortController();
    autoAbortRef.current = controller;
    setManualAutoRunning(true);

    try {
      const cached = getCachedPairAlign(outputUrl, baseUrl);
      const res =
        cached?.autoResult !== undefined && cached.autoResult !== null
          ? cached.autoResult
          : await estimateCompareAlignment(outputUrl, baseUrl, {
              signal: controller.signal,
            });
      if (controller.signal.aborted) return;

      const usableFallback =
        res &&
        !res.confident &&
        res.score >= 0.18 &&
        (!Number.isFinite(res.baselineScore) ||
          res.score > res.baselineScore + 0.03);

      if (res && (res.confident || usableFallback)) {
        const next: CompareAlignment = {
          dx: roundTo(res.dx, 1),
          dy: roundTo(res.dy, 1),
          scale: roundTo(res.scale, 4),
        };
        const src: AlignSource = isIdentityAlignment(next) ? "identity" : "auto";
        setCachedPairAlign(outputUrl, baseUrl, {
          current: next,
          source: src,
          autoResult: res,
        });
        setPairRenderTick((t) => t + 1);
        if (!res.confident) {
          toast.info("画面构图差异较大，已按最佳相似位置对齐，可继续微调");
        } else if (isIdentityAlignment(next)) {
          toast.success("底图与成片已对齐，无需偏移");
        } else {
          toast.success("已自动对齐底图位置");
        }
      } else {
        setCachedPairAlign(outputUrl, baseUrl, {
          current: alignment,
          source: alignSource,
          autoResult: res,
        });
        setPairRenderTick((t) => t + 1);
        toast.info("两张画面差异较大，请直接拖拽或按键微调对齐");
        setAlignMode(true);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        toast.error("自动对齐失败，请使用手动微调");
      }
    } finally {
      if (!controller.signal.aborted) {
        setManualAutoRunning(false);
      }
    }
  }, [
    hasComparablePair,
    isAutoAligning,
    outputUrl,
    baseUrl,
    handleResetAlignment,
    alignment,
    alignSource,
  ]);

  const recordScrollCenter = useCallback((el: HTMLDivElement | null) => {
    if (!el || el.scrollWidth <= 0 || el.scrollHeight <= 0) return;
    scrollCenterRef.current = {
      cx: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      cy: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
  }, []);

  const splitFrameSize = useMemo(
    () => computeFrameSize(splitViewportSize, outDims, zoom),
    [splitViewportSize, outDims, zoom]
  );

  const sideFrameSize = useMemo(
    () => computeFrameSize(sidePaneSize, outDims, zoom),
    [sidePaneSize, outDims, zoom]
  );

  useLayoutEffect(() => {
    if (prevZoomRef.current === zoom) return;
    const comingFromFit = prevZoomRef.current === "fit";
    prevZoomRef.current = zoom;
    if (zoom === "fit") {
      scrollCenterRef.current = { cx: 0.5, cy: 0.5 };
      return;
    }
    const anchor = comingFromFit
      ? { cx: 0.5, cy: 0.5 }
      : scrollCenterRef.current;
    const targets =
      compareLayout === "split"
        ? [splitViewportRef.current]
        : [sideLeftScrollRef.current, sideRightScrollRef.current];
    for (const el of targets) {
      if (!el) continue;
      el.scrollLeft = Math.max(0, anchor.cx * el.scrollWidth - el.clientWidth / 2);
      el.scrollTop = Math.max(0, anchor.cy * el.scrollHeight - el.clientHeight / 2);
    }
  }, [zoom, compareLayout, splitFrameSize, sideFrameSize]);

  // Keyboard shortcuts while in alignMode (Arrow keys ±1px / Shift ±10px, +/- scale, 0 reset, Esc exit)
  // and Spacebar hold for quick pan when zoomed.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableEventTarget(e.target)) return;
      if (e.code === "Space" && zoom !== "fit") {
        setSpacePressed(true);
      }
      if (!alignMode) return;

      const stepPx = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        applyManualAlignment((prev) => ({ ...prev, dx: prev.dx - stepPx }));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        applyManualAlignment((prev) => ({ ...prev, dx: prev.dx + stepPx }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        applyManualAlignment((prev) => ({ ...prev, dy: prev.dy - stepPx }));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        applyManualAlignment((prev) => ({ ...prev, dy: prev.dy + stepPx }));
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        e.stopPropagation();
        const ds = e.shiftKey ? 0.02 : 0.005;
        applyManualAlignment((prev) => ({ ...prev, scale: prev.scale + ds }));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        e.stopPropagation();
        const ds = e.shiftKey ? 0.02 : 0.005;
        applyManualAlignment((prev) => ({ ...prev, scale: prev.scale - ds }));
      } else if (e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        handleResetAlignment();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setAlignMode(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [alignMode, zoom, applyManualAlignment, handleResetAlignment]);

  // Non-passive wheel handler for scaling base image in alignMode (or Alt+Wheel anytime).
  useEffect(() => {
    const attachWheel = (el: HTMLDivElement | null) => {
      if (!el) return undefined;
      const onWheel = (e: WheelEvent) => {
        if (!alignMode && !e.altKey) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        const delta = (e.shiftKey ? 0.001 : 0.005) * dir;
        applyManualAlignment((prev) => ({ ...prev, scale: prev.scale + delta }));
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return () => el.removeEventListener("wheel", onWheel);
    };

    const cleanups = [
      attachWheel(splitViewportRef.current),
      attachWheel(sideLeftScrollRef.current),
    ];
    return () => {
      for (const fn of cleanups) fn?.();
    };
  }, [alignMode, compareLayout, hasComparablePair, applyManualAlignment]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = splitFrameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = clampVal(((clientX - rect.left) / rect.width) * 100, 0, 100);
    setSplitPct(pct);
  }, []);

  const syncSideBySideScroll = useCallback((from: "left" | "right") => {
    if (syncingSideScrollRef.current) return;
    const src =
      from === "left" ? sideLeftScrollRef.current : sideRightScrollRef.current;
    const dst =
      from === "left" ? sideRightScrollRef.current : sideLeftScrollRef.current;
    if (!src || !dst) return;
    syncingSideScrollRef.current = true;
    dst.scrollLeft = src.scrollLeft;
    dst.scrollTop = src.scrollTop;
    window.requestAnimationFrame(() => {
      syncingSideScrollRef.current = false;
    });
  }, []);

  const startBaseAlignDrag = useCallback(
    (
      e: React.PointerEvent<HTMLElement>,
      frameEl: HTMLDivElement | null
    ): boolean => {
      if (!frameEl) return false;
      const rect = frameEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      e.currentTarget.setPointerCapture(e.pointerId);
      alignDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        baseDx: alignment.dx,
        baseDy: alignment.dy,
        pxPerCssX: effectiveOutDims.width / rect.width,
        pxPerCssY: effectiveOutDims.height / rect.height,
      };
      return true;
    },
    [alignment.dx, alignment.dy, effectiveOutDims.width, effectiveOutDims.height]
  );

  const baseLayerBox = useMemo(
    () => computeBaseLayerBox(effectiveOutDims, effectiveBaseDims, alignment),
    [effectiveOutDims, effectiveBaseDims, alignment]
  );

  const baseLayerStyle = useMemo<React.CSSProperties>(
    () => ({
      position: "absolute",
      left: `${baseLayerBox.left}%`,
      top: `${baseLayerBox.top}%`,
      width: `${baseLayerBox.width}%`,
      height: `${baseLayerBox.height}%`,
      maxWidth: "none",
      maxHeight: "none",
    }),
    [baseLayerBox]
  );

  const isAdjusted = !isIdentityAlignment(alignment);
  const alignSummaryText = isAdjusted
    ? `X ${alignment.dx >= 0 ? "+" : ""}${Math.round(alignment.dx)}px · Y ${
        alignment.dy >= 0 ? "+" : ""
      }${Math.round(alignment.dy)}px · ${(alignment.scale * 100).toFixed(1)}%`
    : "未偏移 (100%)";

  const splitFrameStyle = useMemo<React.CSSProperties>(() => {
    if (splitFrameSize) {
      return {
        width: `${splitFrameSize.width}px`,
        height: `${splitFrameSize.height}px`,
        flexShrink: 0,
      };
    }
    return {
      aspectRatio: outDims ? `${outDims.width} / ${outDims.height}` : undefined,
      maxWidth: "100%",
      maxHeight: "100%",
      height: "100%",
    };
  }, [splitFrameSize, outDims]);

  const sideFrameStyle = useMemo<React.CSSProperties>(() => {
    if (sideFrameSize) {
      return {
        width: `${sideFrameSize.width}px`,
        height: `${sideFrameSize.height}px`,
        flexShrink: 0,
      };
    }
    return {
      aspectRatio: outDims ? `${outDims.width} / ${outDims.height}` : undefined,
      maxWidth: "100%",
      maxHeight: "100%",
      height: "100%",
    };
  }, [sideFrameSize, outDims]);

  const splitFrameCursor = holdingCompareBase
    ? "cursor-default"
    : spacePressed && zoom !== "fit"
      ? "cursor-grab active:cursor-grabbing"
      : alignMode
        ? "cursor-move"
        : zoom !== "fit"
          ? "cursor-grab active:cursor-grabbing"
          : "cursor-ew-resize";

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* Row 1: Primary Compare Sub-Bar */}
      <div className="flex h-[28px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[#0B0B0C] bg-[#161618] px-2.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <SegmentedControl<CompareLayoutMode>
            size="xs"
            value={compareLayout}
            onChange={setCompareLayout}
            options={[
              {
                value: "split",
                label: "竖向拉线分割",
                icon: <SplitSquareHorizontal className="h-3 w-3" />,
              },
              {
                value: "side-by-side",
                label: "左右双联对比",
                icon: <Columns2 className="h-3 w-3" />,
              },
            ]}
          />

          {hasComparablePair && (
            <>
              <button
                type="button"
                onPointerDown={() => setHoldingCompareBase(true)}
                onPointerUp={() => setHoldingCompareBase(false)}
                onPointerLeave={() => setHoldingCompareBase(false)}
                onPointerCancel={() => setHoldingCompareBase(false)}
                className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-2 text-[11px] transition-colors ${
                  holdingCompareBase
                    ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                    : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:text-[#E4E4E8]"
                }`}
              >
                <Eye className="h-3 w-3" />
                <span>{holdingCompareBase ? "正在查看底图" : "按住看底图"}</span>
              </button>

              <span className="h-3 w-[1px] bg-[#262629]" />

              <button
                type="button"
                disabled={isAutoAligning}
                onClick={() => void handleTriggerAutoAlign()}
                title={`自动对齐底图与成片位置（仅对比显示，不改动文件）· 当前：${alignSummaryText}`}
                className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors disabled:opacity-60 ${
                  alignSource === "auto" && isAdjusted
                    ? "border-[#C89352]/70 bg-[#231E18] text-[#F0D0A8]"
                    : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                }`}
              >
                {isAutoAligning ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[#C89352]" />
                ) : (
                  <Crosshair className="h-3 w-3" />
                )}
                <span>{isAutoAligning ? "对齐中" : "自动对齐"}</span>
                {alignSource === "auto" && isAdjusted && !isAutoAligning && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#C89352]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setAlignMode((v) => !v)}
                title={`开启/关闭快捷微调（拖拽画布移动底图、滚轮缩放、方向键 ±1px，或按住 Alt 直接拖拽）· 当前：${alignSummaryText}`}
                className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                  alignMode
                    ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                    : alignSource === "manual" && isAdjusted
                      ? "border-[#C89352]/70 bg-[#231E18] text-[#F0D0A8]"
                      : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                }`}
              >
                <Move className="h-3 w-3" />
                <span>微调对齐</span>
                {alignSource === "manual" && isAdjusted && !alignMode && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#C89352]" />
                )}
              </button>

              {isAdjusted && (
                <button
                  type="button"
                  onClick={handleResetAlignment}
                  title={`一键复位底图偏移与缩放（当前：${alignSummaryText}）`}
                  className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#262629] bg-[#111113] px-1.5 text-[10px] text-[#9E9EA6] transition-colors hover:border-[#3A3A40] hover:text-[#E4E4E8]"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  <span>复位</span>
                </button>
              )}
            </>
          )}
        </div>

        {rightControls !== undefined ? (
          <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
            {rightControls}
          </div>
        ) : (
        <div className="flex shrink-0 items-center gap-1 text-[11px]">
          <span className="mr-0.5 text-[#7E7E86]">对比底图:</span>
          <button
            type="button"
            onClick={() => onSelectCompareBase({ mode: "direct-input" })}
            title={directInputLabel}
            className={`inline-flex h-[20px] items-center rounded-[2px] border px-1.5 text-[10px] transition-colors ${
              resolvedCompareInfo.activeMode === "direct-input"
                ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:text-[#E4E4E8]"
            }`}
          >
            本步输入
          </button>
          {originRawUrl && (
            <button
              type="button"
              onClick={() => onSelectCompareBase({ mode: "origin-raw" })}
              title="一键切换对比最初实拍客片原图"
              className={`inline-flex h-[20px] items-center rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                resolvedCompareInfo.activeMode === "origin-raw"
                  ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                  : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:text-[#E4E4E8]"
              }`}
            >
              实拍原片
            </button>
          )}
          {card.revisions.map((rev, idx) => {
            if (idx === activeRevIdx) return null;
            const activeThisRev =
              resolvedCompareInfo.activeMode === "rev" &&
              resolvedCompareInfo.revIndex === idx;
            return (
              <button
                key={rev.revId}
                type="button"
                onClick={() => onSelectCompareBase({ mode: "rev", revIndex: idx })}
                title={`对比版本 v${idx + 1} · ${rev.label}`}
                className={`dcc-mono inline-flex h-[20px] items-center rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                  activeThisRev
                    ? "border-[#C89352] bg-[#26211B] text-[#F0D0A8]"
                    : "border-[#262629] bg-[#111113] text-[#8E8E96] hover:text-[#E4E4E8]"
                }`}
              >
                v{idx + 1}
              </button>
            );
          })}
          <DccButton
            variant={
              resolvedCompareInfo.activeMode === "custom" ? "accent" : "secondary"
            }
            size="xs"
            onClick={onClickUploadCustomBase}
            icon={<Upload className="h-3 w-3" />}
          >
            指定底图
          </DccButton>
        </div>
        )}
      </div>

      {/* Row 2: Slim Non-Obstructive Alignment Micro-Adjust Strip (docked above canvas) */}
      {hasComparablePair && alignMode && (
        <div
          data-testid="compare-align-bar"
          className="flex h-[30px] shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[#0B0B0C] bg-[#1B1814] px-2.5"
        >
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden text-[10px] text-[#C8A679] xl:inline">
              拖拽画布调底图 · 滚轮缩放 · 方向键 ±1px
            </span>

            <CompactAlignNumber
              label="X"
              value={alignment.dx}
              min={-Math.max(200, Math.round(effectiveOutDims.width * 0.65))}
              max={Math.max(200, Math.round(effectiveOutDims.width * 0.65))}
              step={1}
              shiftStep={10}
              scrubPerPx={1}
              unit="px"
              precision={0}
              defaultValue={0}
              onChange={(dx) => applyManualAlignment((prev) => ({ ...prev, dx }))}
            />

            <CompactAlignNumber
              label="Y"
              value={alignment.dy}
              min={-Math.max(200, Math.round(effectiveOutDims.height * 0.65))}
              max={Math.max(200, Math.round(effectiveOutDims.height * 0.65))}
              step={1}
              shiftStep={10}
              scrubPerPx={1}
              unit="px"
              precision={0}
              defaultValue={0}
              onChange={(dy) => applyManualAlignment((prev) => ({ ...prev, dy }))}
            />

            <CompactAlignNumber
              label="缩放"
              value={roundTo(alignment.scale * 100, 1)}
              min={COMPARE_ALIGN_SCALE_LIMITS.min * 100}
              max={COMPARE_ALIGN_SCALE_LIMITS.max * 100}
              step={0.5}
              shiftStep={2}
              scrubPerPx={0.2}
              unit="%"
              precision={1}
              defaultValue={100}
              onChange={(pct) =>
                applyManualAlignment((prev) => ({ ...prev, scale: pct / 100 }))
              }
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {compareLayout === "split" && (
              <button
                type="button"
                onClick={() => setOnionSkinPref((v) => !v)}
                title="半透明叠影显示底图，便于直接对准人物五官轮廓"
                className={`inline-flex h-[20px] items-center gap-1 rounded-[2px] border px-1.5 text-[10px] transition-colors ${
                  onionSkin
                    ? "border-[#C89352] bg-[#2A2218] text-[#F0D0A8]"
                    : "border-[#2C2824] bg-[#141312] text-[#9E9EA6] hover:text-[#E4E4E8]"
                }`}
              >
                <Layers className="h-3 w-3" />
                <span>叠影 50%</span>
              </button>
            )}

            <button
              type="button"
              disabled={!isAdjusted}
              onClick={handleResetAlignment}
              title="一键复位位移与缩放"
              className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#2C2824] bg-[#141312] px-1.5 text-[10px] text-[#B4B4BC] transition-colors hover:border-[#4A423A] hover:text-[#E4E4E8] disabled:opacity-40"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>复位</span>
            </button>

            <button
              type="button"
              onClick={() => setAlignMode(false)}
              title="退出微调模式（Esc）"
              className="inline-flex h-[20px] items-center gap-1 rounded-[2px] border border-[#C89352] bg-[#C89352]/20 px-2 text-[10px] font-medium text-[#F0D0A8] transition-colors hover:bg-[#C89352]/30"
            >
              <Check className="h-2.5 w-2.5" />
              <span>完成</span>
            </button>
          </div>
        </div>
      )}

      {/* Compare Viewport */}
      {!hasComparablePair ? (
        <div
          style={{ backgroundColor: canvasBgHex }}
          onContextMenu={(e) => {
            e.preventDefault();
            onOpenContextMenu(e.clientX, e.clientY);
          }}
          className="relative flex flex-1 min-h-0 flex-col items-center justify-center gap-3 p-4"
        >
          <div className="flex max-w-[520px] flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#2E2E34] bg-[#18181A] px-3 py-2 text-[11px]">
            <span className="text-[#B4B4BC]">
              当前成片暂无不同的原片对比基准，可点选或拖入一张原图进行前后对比
            </span>
            <div className="flex items-center gap-1.5">
              <DccButton
                variant="accent"
                size="xs"
                onClick={onClickUploadCustomBase}
                icon={<Upload className="h-3 w-3" />}
              >
                选择对比底图
              </DccButton>
              {rawPool.slice(0, 4).map((raw) => (
                <button
                  key={raw.id}
                  type="button"
                  title={`使用客片 ${raw.name} 作为对比底图`}
                  onClick={() =>
                    onSelectCompareBase({
                      mode: "custom",
                      url: raw.dataUrl,
                      label: raw.name,
                    })
                  }
                  className="h-6 w-6 overflow-hidden rounded-[2px] border border-[#2C2C32] hover:border-[#C89352]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={raw.dataUrl}
                    alt={raw.name}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={outputUrl}
            alt={card.title}
            draggable={false}
            className="max-h-[calc(100%-64px)] max-w-full object-contain shadow-[0_8px_32px_rgba(0,0,0,0.45)] select-none"
          />
        </div>
      ) : compareLayout === "split" ? (
        <div
          style={{ backgroundColor: canvasBgHex }}
          className="relative flex flex-1 min-h-0 flex-col overflow-hidden"
        >
          {/* Fixed Corner Labels (never scroll out of sight and never block center subject) */}
          <div className="dcc-mono pointer-events-none absolute left-2.5 top-2 z-20 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#B4B4BC]">
            {resolvedCompareInfo.label}
          </div>
          <div className="dcc-mono pointer-events-none absolute right-2.5 top-2 z-20 rounded-[2px] border border-[#C89352]/60 bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#F0D0A8]">
            v{activeRevIdx + 1} · {activeRev.label}
          </div>

          <div
            ref={splitViewportRef}
            onScroll={(e) => recordScrollCenter(e.currentTarget)}
            onContextMenu={(e) => {
              e.preventDefault();
              onOpenContextMenu(e.clientX, e.clientY);
            }}
            className="relative flex flex-1 min-h-0 overflow-auto p-3"
          >
            <div
              ref={splitFrameRef}
              data-testid="compare-split-frame"
              onPointerDown={(e) => {
                if (e.button !== 0 || holdingCompareBase) return;
                const viewport = splitViewportRef.current;
                if ((spacePressed && zoom !== "fit" && viewport) || (!alignMode && !e.altKey && zoom !== "fit" && viewport)) {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  panDragRef.current = {
                    container: viewport,
                    startX: e.clientX,
                    startY: e.clientY,
                    scrollLeft: viewport.scrollLeft,
                    scrollTop: viewport.scrollTop,
                  };
                  return;
                }
                if (alignMode || e.altKey) {
                  startBaseAlignDrag(e, splitFrameRef.current);
                  return;
                }
                isDraggingSplitRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateSplitFromClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                const pan = panDragRef.current;
                if (pan) {
                  pan.container.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
                  pan.container.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
                  return;
                }
                const ad = alignDragRef.current;
                if (ad) {
                  const dx = ad.baseDx + (e.clientX - ad.startX) * ad.pxPerCssX;
                  const dy = ad.baseDy + (e.clientY - ad.startY) * ad.pxPerCssY;
                  applyManualAlignment((prev) => ({ ...prev, dx, dy }));
                  return;
                }
                if (isDraggingSplitRef.current) {
                  updateSplitFromClientX(e.clientX);
                }
              }}
              onPointerUp={(e) => {
                isDraggingSplitRef.current = false;
                panDragRef.current = null;
                alignDragRef.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                isDraggingSplitRef.current = false;
                panDragRef.current = null;
                alignDragRef.current = null;
              }}
              style={splitFrameStyle}
              className={`relative m-auto overflow-hidden shadow-[0_8px_32px_rgba(0,0,0,0.45)] select-none touch-none ${splitFrameCursor}`}
            >
              {/* Underlayer: Output Revision (fills exact output-aspect frame 100%) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={outImgRef}
                src={outputUrl}
                alt={card.title}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setOutDimsEntry({
                      url: outputUrl,
                      dims: {
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      },
                    });
                  }
                }}
                className="pointer-events-none block h-full w-full select-none"
              />

              {/* Aligned Base Layer (clipped on split, full-frame on hold-base, or 50% onion-skin in alignMode) */}
              <div
                data-testid="compare-base-overlay"
                style={{
                  backgroundColor: onionSkin && !holdingCompareBase ? "transparent" : canvasBgHex,
                  clipPath:
                    holdingCompareBase || onionSkin
                      ? undefined
                      : `inset(0 ${100 - splitPct}% 0 0)`,
                  opacity: holdingCompareBase ? 1 : onionSkin ? 0.5 : 1,
                }}
                className="pointer-events-none absolute inset-0 overflow-hidden"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={baseImgRef}
                  src={baseUrl}
                  alt="对比底图"
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setBaseDimsEntry({
                        url: baseUrl,
                        dims: {
                          width: img.naturalWidth,
                          height: img.naturalHeight,
                        },
                      });
                    }
                  }}
                  style={baseLayerStyle}
                  className="pointer-events-none block select-none"
                />
              </div>

              {/* Crisp 1px Vertical Divider Line & Always-Draggable Rail + Sticky Handle */}
              {!holdingCompareBase && !onionSkin && (
                <div
                  data-testid="compare-split-divider"
                  style={{ left: `${splitPct}%` }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    isDraggingSplitRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (isDraggingSplitRef.current) {
                      e.stopPropagation();
                      updateSplitFromClientX(e.clientX);
                    }
                  }}
                  onPointerUp={(e) => {
                    if (isDraggingSplitRef.current) {
                      e.stopPropagation();
                      isDraggingSplitRef.current = false;
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }
                  }}
                  onPointerCancel={() => {
                    isDraggingSplitRef.current = false;
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setSplitPct(50);
                  }}
                  title="拖动调整分割线位置（双击居中）"
                  className="absolute top-0 bottom-0 z-10 w-[18px] -translate-x-1/2 cursor-ew-resize"
                >
                  <div className="pointer-events-none absolute inset-y-0 left-1/2 w-[1px] -translate-x-1/2 bg-[#C89352] shadow-[0_0_0_1px_rgba(0,0,0,0.5)]" />
                  {zoom === "fit" ? (
                    <div className="pointer-events-none absolute left-1/2 top-1/2 flex h-6 w-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[2px] border border-[#C89352] bg-[#18181A] text-[#E4E4E8] shadow">
                      <div className="h-2.5 w-[1px] bg-[#C89352]" />
                    </div>
                  ) : (
                    <div
                      style={{
                        marginTop: `${Math.max(
                          12,
                          Math.round(splitViewportSize.height / 2 - 24)
                        )}px`,
                      }}
                      className="pointer-events-none sticky top-[calc(50%-12px)] mx-auto flex h-6 w-3.5 items-center justify-center rounded-[2px] border border-[#C89352] bg-[#18181A] text-[#E4E4E8] shadow"
                    >
                      <div className="h-2.5 w-[1px] bg-[#C89352]" />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Side-by-Side Synchronized Dual Viewport (both panes use identical output-aspect frames) */
        <div
          style={{ backgroundColor: canvasBgHex }}
          onContextMenu={(e) => {
            e.preventDefault();
            onOpenContextMenu(e.clientX, e.clientY);
          }}
          className="grid flex-1 min-h-0 grid-cols-2 divide-x divide-[#0B0B0C] overflow-hidden"
        >
          {/* Left Pane: Aligned Compare Base */}
          <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden">
            <div className="dcc-mono pointer-events-none absolute left-2.5 top-2 z-20 rounded-[2px] border border-[#262629] bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#B4B4BC]">
              {resolvedCompareInfo.label}
            </div>
            <div
              ref={sideLeftScrollRef}
              onScroll={(e) => {
                recordScrollCenter(e.currentTarget);
                syncSideBySideScroll("left");
              }}
              className="relative flex flex-1 min-h-0 overflow-auto p-3"
            >
              <div
                ref={sideLeftFrameRef}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  if (alignMode || e.altKey) {
                    startBaseAlignDrag(e, sideLeftFrameRef.current);
                    return;
                  }
                  const el = sideLeftScrollRef.current;
                  if (zoom !== "fit" && el) {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    panDragRef.current = {
                      container: el,
                      startX: e.clientX,
                      startY: e.clientY,
                      scrollLeft: el.scrollLeft,
                      scrollTop: el.scrollTop,
                      sideSync: "left",
                    };
                  }
                }}
                onPointerMove={(e) => {
                  const ad = alignDragRef.current;
                  if (ad) {
                    const dx = ad.baseDx + (e.clientX - ad.startX) * ad.pxPerCssX;
                    const dy = ad.baseDy + (e.clientY - ad.startY) * ad.pxPerCssY;
                    applyManualAlignment((prev) => ({ ...prev, dx, dy }));
                    return;
                  }
                  const pan = panDragRef.current;
                  if (pan) {
                    pan.container.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
                    pan.container.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
                    if (pan.sideSync) syncSideBySideScroll(pan.sideSync);
                  }
                }}
                onPointerUp={(e) => {
                  alignDragRef.current = null;
                  panDragRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  alignDragRef.current = null;
                  panDragRef.current = null;
                }}
                style={{ ...sideFrameStyle, backgroundColor: canvasBgHex }}
                className={`relative m-auto overflow-hidden shadow-[0_8px_32px_rgba(0,0,0,0.45)] select-none touch-none ${
                  alignMode
                    ? "cursor-move"
                    : zoom !== "fit"
                      ? "cursor-grab active:cursor-grabbing"
                      : ""
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={baseImgRef}
                  src={baseUrl}
                  alt="对比底图"
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setBaseDimsEntry({
                        url: baseUrl,
                        dims: {
                          width: img.naturalWidth,
                          height: img.naturalHeight,
                        },
                      });
                    }
                  }}
                  style={baseLayerStyle}
                  className="pointer-events-none block select-none"
                />
              </div>
            </div>
          </div>

          {/* Right Pane: Output Revision (or Aligned Base while holding) */}
          <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden">
            <div className="dcc-mono pointer-events-none absolute right-2.5 top-2 z-20 rounded-[2px] border border-[#C89352]/60 bg-[#111113]/85 px-1.5 py-[1px] text-[10px] text-[#F0D0A8]">
              v{activeRevIdx + 1} · {activeRev.label}
            </div>
            <div
              ref={sideRightScrollRef}
              onScroll={(e) => {
                recordScrollCenter(e.currentTarget);
                syncSideBySideScroll("right");
              }}
              className="relative flex flex-1 min-h-0 overflow-auto p-3"
            >
              <div
                onPointerDown={(e) => {
                  if (e.button !== 0 || zoom === "fit") return;
                  const el = sideRightScrollRef.current;
                  if (!el) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  panDragRef.current = {
                    container: el,
                    startX: e.clientX,
                    startY: e.clientY,
                    scrollLeft: el.scrollLeft,
                    scrollTop: el.scrollTop,
                    sideSync: "right",
                  };
                }}
                onPointerMove={(e) => {
                  const pan = panDragRef.current;
                  if (pan) {
                    pan.container.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
                    pan.container.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
                    if (pan.sideSync) syncSideBySideScroll(pan.sideSync);
                  }
                }}
                onPointerUp={(e) => {
                  panDragRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  panDragRef.current = null;
                }}
                style={{ ...sideFrameStyle, backgroundColor: canvasBgHex }}
                className={`relative m-auto overflow-hidden shadow-[0_8px_32px_rgba(0,0,0,0.45)] select-none touch-none ${
                  zoom !== "fit" ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={outImgRef}
                  src={outputUrl}
                  alt={card.title}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setOutDimsEntry({
                        url: outputUrl,
                        dims: {
                          width: img.naturalWidth,
                          height: img.naturalHeight,
                        },
                      });
                    }
                  }}
                  className="pointer-events-none block h-full w-full select-none"
                />
                {holdingCompareBase && (
                  <div
                    style={{ backgroundColor: canvasBgHex }}
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={baseUrl}
                      alt="对比底图"
                      draggable={false}
                      style={baseLayerStyle}
                      className="pointer-events-none block select-none"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
