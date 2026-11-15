"use client";
/* eslint-disable @next/next/no-img-element */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  FlipHorizontal2,
  ImagePlus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { getDeliveryRevision, SAMPLE_STUDIO_ASSETS } from "@/types/kada";
import { useKadaStore } from "@/store/kada-store";
import {
  POSE_TEMPLATES,
  buildPoseTemplatePoints,
  drawPoseSkeletonCanvas,
  extractSobelLineArt,
  mirrorPosePoints,
  renderPoseSkeletonDataUrl,
  renderSobelEdgeCanvas,
  type PosePoint,
  type PosePresetId,
} from "@/lib/engines";
import { ensurePortableImageDataUrl } from "@/lib/ai-client";
import { fileToDataUrl } from "@/lib/idb";
import {
  DccButton,
  DccCheckbox,
  PanelSection,
  ScrubSlider,
  SegmentedControl,
  collectImageFilesFromDataTransfer,
} from "@/components/ui/dcc-primitives";

export interface PoseCandidateImage {
  id: string;
  name: string;
  dataUrl: string;
}

export interface PoseLineArtExportResult {
  dataUrl: string;
  name: string;
  kind: "pose" | "sobel";
  suggestedPrompt: string;
  appendPrompt: boolean;
}

export interface PoseLineArtModalProps {
  open: boolean;
  onClose: () => void;
  candidateImages?: PoseCandidateImage[];
  onConfirm: (result: PoseLineArtExportResult) => void;
}

type ConditionerTab = "skeleton" | "sobel";

const POSE_PRESET_LIST: PosePresetId[] = [
  "standing",
  "sitting",
  "side",
  "walking",
];

export function PoseLineArtModal({
  open,
  onClose,
  candidateImages = [],
  onConfirm,
}: PoseLineArtModalProps): React.JSX.Element | null {
  const { deliverables } = useKadaStore();
  const [tab, setTab] = useState<ConditionerTab>("skeleton");

  const deliverableCandidates = useMemo<PoseCandidateImage[]>(() => {
    const list: PoseCandidateImage[] = [];
    for (const card of deliverables) {
      const rev = getDeliveryRevision(card);
      if (rev?.dataUrl) {
        list.push({
          id: `deliv:${card.id}`,
          name: `成片 · ${card.title}`,
          dataUrl: rev.dataUrl,
        });
      }
    }
    return list;
  }, [deliverables]);

  // Shared trace / edge source image
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState<string>("pose_guide");
  const [loadedBg, setLoadedBg] = useState<{
    url: string;
    img: HTMLImageElement;
  } | null>(null);

  // 17-Keypoint OpenPose state
  const [presetId, setPresetId] = useState<PosePresetId>("standing");
  const [points, setPoints] = useState<PosePoint[]>(() =>
    buildPoseTemplatePoints("standing")
  );
  const [exportBgMode, setExportBgMode] = useState<"black" | "overlay">(
    "black"
  );
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.38);
  const [lineWidth, setLineWidth] = useState<number>(7);
  const [pointRadius, setPointRadius] = useState<number>(7);
  const [activePointId, setActivePointId] = useState<number | null>(null);
  const [hoverPointId, setHoverPointId] = useState<number | null>(null);

  // Local E3 Sobel Edge state
  const [sobelThreshold, setSobelThreshold] = useState<number>(65);
  const [sobelThickness, setSobelThickness] = useState<number>(2);
  const [sobelSmooth, setSobelSmooth] = useState<boolean>(true);
  const [sobelInvert, setSobelInvert] = useState<boolean>(false);

  const [appendPrompt, setAppendPrompt] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const panSkeletonDragRef = useRef<{
    lastX: number;
    lastY: number;
  } | null>(null);

  // Escape handler
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

  // Decode source image when sourceUrl changes
  useEffect(() => {
    if (!open || !sourceUrl) return;
    let active = true;
    const targetUrl = sourceUrl;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) setLoadedBg({ url: targetUrl, img });
    };
    img.onerror = () => {
      if (active) setLoadedBg(null);
    };
    img.src = targetUrl;
    return () => {
      active = false;
    };
  }, [open, sourceUrl]);

  const effectiveBgImage =
    sourceUrl && loadedBg?.url === sourceUrl ? loadedBg.img : null;

  // Compute interactive preview canvas resolution (fast 60fps for E3 Sobel & Skeleton)
  const stageSize = useMemo(() => {
    if (
      effectiveBgImage &&
      effectiveBgImage.naturalWidth > 0 &&
      effectiveBgImage.naturalHeight > 0
    ) {
      const maxPreviewSide = 640;
      const nw = effectiveBgImage.naturalWidth;
      const nh = effectiveBgImage.naturalHeight;
      const scale = Math.min(1, maxPreviewSide / Math.max(nw, nh));
      return {
        width: Math.max(240, Math.round(nw * scale)),
        height: Math.max(240, Math.round(nh * scale)),
      };
    }
    return { width: 480, height: 640 };
  }, [effectiveBgImage]);

  // Render live 2D canvas preview
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (tab === "skeleton") {
      drawPoseSkeletonCanvas(ctx, stageSize.width, stageSize.height, points, {
        bgImage: effectiveBgImage,
        bgMode: effectiveBgImage ? "overlay" : "black",
        overlayOpacity,
        lineWidth,
        pointRadius,
        activePointId,
        hoverPointId,
        showLabels: true,
        showGrid: true,
      });
    } else if (effectiveBgImage) {
      renderSobelEdgeCanvas(
        ctx,
        stageSize.width,
        stageSize.height,
        effectiveBgImage,
        {
          threshold: sobelThreshold,
          thickness: sobelThickness,
          invert: sobelInvert,
          smooth: sobelSmooth,
        }
      );
    } else {
      ctx.clearRect(0, 0, stageSize.width, stageSize.height);
      ctx.fillStyle = "#0F0F12";
      ctx.fillRect(0, 0, stageSize.width, stageSize.height);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo((stageSize.width * i) / 4, 0);
        ctx.lineTo((stageSize.width * i) / 4, stageSize.height);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, (stageSize.height * i) / 4);
        ctx.lineTo(stageSize.width, (stageSize.height * i) / 4);
        ctx.stroke();
      }
      ctx.fillStyle = "#8E8E96";
      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        "请在右侧选择当前工作区图片或载入演示图",
        stageSize.width / 2,
        stageSize.height / 2 - 8
      );
      ctx.fillStyle = "#686870";
      ctx.font = "11px sans-serif";
      ctx.fillText(
        "实时运行本地高斯平滑 + Sobel 梯度提取结构线稿",
        stageSize.width / 2,
        stageSize.height / 2 + 12
      );
    }
  }, [
    open,
    tab,
    stageSize,
    points,
    effectiveBgImage,
    overlayOpacity,
    lineWidth,
    pointRadius,
    activePointId,
    hoverPointId,
    sobelThreshold,
    sobelThickness,
    sobelInvert,
    sobelSmooth,
  ]);

  const toNormalizedCanvasCoord = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return { nx: 0.5, ny: 0.5, px: 0, py: 0, hitRadiusNorm: 0.03 };
      const rect = canvas.getBoundingClientRect();
      const nx = Math.min(
        0.98,
        Math.max(0.02, (clientX - rect.left) / Math.max(1, rect.width))
      );
      const ny = Math.min(
        0.98,
        Math.max(0.02, (clientY - rect.top) / Math.max(1, rect.height))
      );
      return {
        nx,
        ny,
        px: nx * stageSize.width,
        py: ny * stageSize.height,
        hitRadiusPx: Math.max(14, pointRadius + 8),
      };
    },
    [stageSize, pointRadius]
  );

  const findHitPointId = useCallback(
    (px: number, py: number, maxDistPx: number): number | null => {
      let bestId: number | null = null;
      let bestDist = maxDistPx;
      for (const pt of points) {
        const d = Math.hypot(
          pt.x * stageSize.width - px,
          pt.y * stageSize.height - py
        );
        if (d <= bestDist) {
          bestDist = d;
          bestId = pt.id;
        }
      }
      return bestId;
    },
    [points, stageSize]
  );

  const handleCanvasPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (tab !== "skeleton") return;
    const { nx, ny, px, py, hitRadiusPx } = toNormalizedCanvasCoord(
      e.clientX,
      e.clientY
    );
    const hitId = findHitPointId(px, py, hitRadiusPx ?? 16);

    if (e.shiftKey || hitId === null) {
      if (e.shiftKey) {
        e.currentTarget.setPointerCapture(e.pointerId);
        panSkeletonDragRef.current = { lastX: nx, lastY: ny };
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    setActivePointId(hitId);
    setPoints((prev) =>
      prev.map((pt) => (pt.id === hitId ? { ...pt, x: nx, y: ny } : pt))
    );
  };

  const handleCanvasPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (tab !== "skeleton") return;
    const { nx, ny, px, py, hitRadiusPx } = toNormalizedCanvasCoord(
      e.clientX,
      e.clientY
    );

    if (panSkeletonDragRef.current) {
      const dx = nx - panSkeletonDragRef.current.lastX;
      const dy = ny - panSkeletonDragRef.current.lastY;
      panSkeletonDragRef.current = { lastX: nx, lastY: ny };
      setPoints((prev) =>
        prev.map((pt) => ({
          ...pt,
          x: Math.min(0.98, Math.max(0.02, pt.x + dx)),
          y: Math.min(0.98, Math.max(0.02, pt.y + dy)),
        }))
      );
      return;
    }

    if (activePointId !== null) {
      setPoints((prev) =>
        prev.map((pt) =>
          pt.id === activePointId ? { ...pt, x: nx, y: ny } : pt
        )
      );
      return;
    }

    const hovered = findHitPointId(px, py, hitRadiusPx ?? 16);
    setHoverPointId(hovered);
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    panSkeletonDragRef.current = null;
    setActivePointId(null);
  };

  const handleLoadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    try {
      const dataUrl = await fileToDataUrl(files[0]);
      setSourceUrl(dataUrl);
      setSourceName(files[0].name.replace(/\.[a-zA-Z0-9]+$/, "") || "source");
    } catch {
      toast.error("读取参考图失败");
    }
  };

  const handleLoadDemoSample = async () => {
    try {
      const portable = await ensurePortableImageDataUrl(
        SAMPLE_STUDIO_ASSETS.portraitHalf.url
      );
      setSourceUrl(portable || SAMPLE_STUDIO_ASSETS.portraitHalf.url);
      setSourceName("演示半身原图");
    } catch {
      toast.error("载入演示原图失败");
    }
  };

  const handleSelectPreset = (id: PosePresetId) => {
    setPresetId(id);
    setPoints(buildPoseTemplatePoints(id));
  };

  const handleExport = async () => {
    if (tab === "sobel" && !sourceUrl) {
      toast.warning("请先在右侧选择或上传一张用于提取线稿的底图");
      return;
    }

    setExporting(true);
    try {
      if (tab === "skeleton") {
        const dataUrl = await renderPoseSkeletonDataUrl(points, {
          bgImage: effectiveBgImage,
          bgMode: effectiveBgImage ? exportBgMode : "black",
          overlayOpacity,
          lineWidth,
          pointRadius,
        });
        const tplLabel = POSE_TEMPLATES[presetId].label;
        onConfirm({
          dataUrl,
          name: `姿态骨架_${tplLabel}.png`,
          kind: "pose",
          suggestedPrompt:
            "严格按照该姿态骨架图的肢体关节结构、朝向与头身比例生成人物动作，严禁将彩色骨骼线条画入最终成片",
          appendPrompt,
        });
      } else if (sourceUrl) {
        const extracted = await extractSobelLineArt(sourceUrl, {
          threshold: sobelThreshold,
          thickness: sobelThickness,
          invert: sobelInvert,
          smooth: sobelSmooth,
          maxDim: 1024,
        });
        onConfirm({
          dataUrl: extracted.dataUrl,
          name: `Sobel线稿_${sourceName}.png`,
          kind: "sobel",
          suggestedPrompt:
            "严格遵循该结构线稿图的构图轮廓、服饰褶皱走向与空间透视结构进行高写实商业摄影渲染",
          appendPrompt,
        });
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "生成结构控制图失败");
    } finally {
      setExporting(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-kada-overlay="true"
      aria-label="17点姿态骨架与 Sobel 结构线稿构造器"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[580px] max-h-[92vh] w-[820px] max-w-[96vw] flex-col overflow-hidden rounded-[3px] border border-[#2E2E34] bg-[#1B1B1D] text-[#E4E4E8] shadow-[0_20px_50px_rgba(0,0,0,0.8)]">
        {/* Modal Top Bar */}
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#0B0B0C] bg-[#18181A] px-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-3.5 w-3.5 text-[#C89352]" />
            <span className="text-[12px] font-medium text-[#F0F0F4]">
              结构控制图构造器
            </span>
            <SegmentedControl<ConditionerTab>
              size="xs"
              value={tab}
              onChange={setTab}
              options={[
                { value: "skeleton", label: "17点姿态骨架 (OpenPose)" },
                { value: "sobel", label: "本地 Sobel 线稿提取" },
              ]}
            />
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="inline-flex h-[24px] w-[24px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body: Interactive Canvas + Right E3 Controls */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Interactive Darkroom Canvas Well */}
          <div
            className="dcc-checker relative flex flex-1 flex-col items-center justify-center overflow-hidden p-4"
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={async (e) => {
              e.preventDefault();
              const files = await collectImageFilesFromDataTransfer(
                e.dataTransfer
              );
              if (files.length > 0) {
                await handleLoadFiles(files);
              }
            }}
          >
            <canvas
              ref={canvasRef}
              width={stageSize.width}
              height={stageSize.height}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              onPointerLeave={() => setHoverPointId(null)}
              className={`max-h-full max-w-full rounded-[2px] border border-[#2A2A2E] shadow-[0_8px_28px_rgba(0,0,0,0.65)] touch-none ${
                tab === "skeleton"
                  ? hoverPointId !== null || activePointId !== null
                    ? "cursor-grab active:cursor-grabbing"
                    : "cursor-crosshair"
                  : "cursor-default"
              }`}
            />

            <div className="pointer-events-none absolute bottom-2 left-3 right-3 flex items-center justify-between gap-2 text-[10px]">
              <span className="rounded-[2px] border border-[#2A2A2E] bg-[#111113]/85 px-1.5 py-0.5 text-[#DCDCE0]">
                {tab === "skeleton"
                  ? "拖拽彩色关节点调整动作 · 按住 Shift 拖拽平移整副骨架"
                  : "本地 E3 高斯卷积 + Sobel 边缘检测 · 0 网络消耗实时解算"}
              </span>
              <span className="dcc-mono rounded-[2px] border border-[#2A2A2E] bg-[#111113]/85 px-1.5 py-0.5 text-[#DCDCE0]">
                {stageSize.width}×{stageSize.height}
              </span>
            </div>
          </div>

          {/* Right E3 Math Control Column */}
          <aside className="flex w-[280px] shrink-0 flex-col border-l border-[#0B0B0C] bg-[#1B1B1D]">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <PanelSection
                title={
                  tab === "skeleton"
                    ? "描摹底图 (可选)"
                    : "线稿提取源图 (必选)"
                }
                rightAction={
                  sourceUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceUrl(null);
                        setLoadedBg(null);
                      }}
                      className="inline-flex items-center gap-0.5 text-[10px] text-[#8E8E96] hover:text-[#F0A0A4]"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      移除
                    </button>
                  ) : null
                }
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    void handleLoadFiles(files);
                    e.target.value = "";
                  }}
                />
                <div className="flex items-center gap-1.5">
                  <DccButton
                    variant="secondary"
                    size="xs"
                    className="flex-1"
                    icon={<ImagePlus className="h-3 w-3" />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    本地上传图片
                  </DccButton>
                  <DccButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void handleLoadDemoSample()}
                  >
                    载入演示图
                  </DccButton>
                </div>

                {deliverableCandidates.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] text-[#C89352]">
                      从已有成片选用 ({deliverableCandidates.length}):
                    </div>
                    <div className="grid max-h-[96px] grid-cols-5 gap-1 overflow-y-auto pr-0.5">
                      {deliverableCandidates.map((cand) => {
                        const selected = sourceUrl === cand.dataUrl;
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            title={cand.name}
                            onClick={() => {
                              setSourceUrl(cand.dataUrl);
                              setSourceName(
                                cand.name.replace(/\.[a-zA-Z0-9]+$/, "")
                              );
                            }}
                            className={`relative aspect-square overflow-hidden rounded-[2px] border ${
                              selected
                                ? "border-[#C89352] ring-1 ring-[#C89352]"
                                : "border-[#2A2A2E] hover:border-[#52525B]"
                            }`}
                          >
                            <img
                              src={cand.dataUrl}
                              alt={cand.name}
                              className="h-full w-full object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {candidateImages.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] text-[#7E7E86]">
                      从当前工作区一键选用:
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {candidateImages.slice(0, 10).map((cand) => {
                        const selected = sourceUrl === cand.dataUrl;
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            title={cand.name}
                            onClick={() => {
                              setSourceUrl(cand.dataUrl);
                              setSourceName(
                                cand.name.replace(/\.[a-zA-Z0-9]+$/, "")
                              );
                            }}
                            className={`relative aspect-square overflow-hidden rounded-[2px] border ${
                              selected
                                ? "border-[#C89352] ring-1 ring-[#C89352]"
                                : "border-[#2A2A2E] hover:border-[#52525B]"
                            }`}
                          >
                            <img
                              src={cand.dataUrl}
                              alt={cand.name}
                              className="h-full w-full object-cover"
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </PanelSection>

              {tab === "skeleton" ? (
                <PanelSection title="17点 OpenPose 姿态控制">
                  <div className="grid grid-cols-2 gap-1">
                    {POSE_PRESET_LIST.map((id) => {
                      const tpl = POSE_TEMPLATES[id];
                      const active = presetId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectPreset(id)}
                          className={`h-[24px] rounded-[2px] border px-2 text-[11px] transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#C89352]/16 text-[#F0F0F4]"
                              : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {tpl.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <DccButton
                      variant="secondary"
                      size="xs"
                      className="flex-1"
                      icon={<FlipHorizontal2 className="h-3 w-3" />}
                      onClick={() => setPoints((prev) => mirrorPosePoints(prev))}
                    >
                      水平镜像翻转
                    </DccButton>
                    <DccButton
                      variant="ghost"
                      size="xs"
                      icon={<RotateCcw className="h-3 w-3" />}
                      onClick={() =>
                        setPoints(buildPoseTemplatePoints(presetId))
                      }
                    >
                      复位姿态
                    </DccButton>
                  </div>

                  {effectiveBgImage && (
                    <div className="space-y-2 border-t border-[#222226] pt-2">
                      <ScrubSlider
                        label="底图描摹透明度"
                        value={Math.round(overlayOpacity * 100)}
                        min={10}
                        max={90}
                        step={5}
                        defaultValue={38}
                        unit="%"
                        onChange={(v) => setOverlayOpacity(v / 100)}
                      />
                      <div className="space-y-1">
                        <span className="block text-[11px] text-[#B4B4BC]">
                          导出底色模式
                        </span>
                        <SegmentedControl<"black" | "overlay">
                          size="xs"
                          fullWidth
                          value={exportBgMode}
                          onChange={setExportBgMode}
                          options={[
                            { value: "black", label: "纯黑底骨架 (推荐)" },
                            { value: "overlay", label: "叠加半透明底图" },
                          ]}
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-2 border-t border-[#222226] pt-2">
                    <ScrubSlider
                      label="骨骼渲染线宽"
                      value={lineWidth}
                      min={2}
                      max={14}
                      step={1}
                      defaultValue={7}
                      unit="px"
                      onChange={setLineWidth}
                    />
                    <ScrubSlider
                      label="关节点半径"
                      value={pointRadius}
                      min={3}
                      max={14}
                      step={1}
                      defaultValue={7}
                      unit="px"
                      onChange={setPointRadius}
                    />
                  </div>
                </PanelSection>
              ) : (
                <PanelSection title="Sobel 边缘提取参数 (E3)">
                  <ScrubSlider
                    label="梯度响应阈值"
                    value={sobelThreshold}
                    min={10}
                    max={220}
                    step={1}
                    defaultValue={65}
                    onChange={setSobelThreshold}
                  />
                  <ScrubSlider
                    label="线稿膨胀粗细"
                    value={sobelThickness}
                    min={1}
                    max={5}
                    step={1}
                    defaultValue={2}
                    unit="px"
                    onChange={setSobelThickness}
                  />
                  <div className="space-y-2 border-t border-[#222226] pt-2">
                    <DccCheckbox
                      checked={sobelSmooth}
                      onChange={setSobelSmooth}
                      label="3×3 高斯卷积平滑降噪"
                      description="抑制皮肤噪点与细碎背景伪边缘"
                    />
                    <DccCheckbox
                      checked={sobelInvert}
                      onChange={setSobelInvert}
                      label="反相输出 (白底黑线素描稿)"
                      description="默认黑底白线适配结构边缘引导"
                    />
                  </div>
                </PanelSection>
              )}

              <PanelSection title="写入提示词联动">
                <DccCheckbox
                  checked={appendPrompt}
                  onChange={setAppendPrompt}
                  label="自动在提示词中追加 @参考图 引导词"
                  description="明确约束模型遵循该控制槽的姿态或轮廓结构"
                />
              </PanelSection>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[#0B0B0C] bg-[#151517] p-2.5">
              <DccButton variant="ghost" size="sm" onClick={onClose}>
                取消
              </DccButton>
              <DccButton
                variant="accent"
                size="sm"
                loading={exporting}
                disabled={tab === "sobel" && !sourceUrl}
                onClick={() => void handleExport()}
              >
                添入参考控制槽
              </DccButton>
            </div>
          </aside>
        </div>
      </div>
    </div>,
    document.body
  );
}
