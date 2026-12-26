"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FolderOpen,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  DEFAULT_SHIGUANG_FRAME_CROP,
  getShiguangNewbornEdition,
  SHIGUANG_FRAME_ZOOM_MAX,
  SHIGUANG_FRAME_ZOOM_MIN,
  type ShiguangFrameFitMode,
  type ShiguangFrameLayout,
  type ShiguangFrameShape,
  type ShiguangFrameSlot,
  type ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import {
  computeSubjectCenteredFrameCrop,
  getFrameCropPanCapacity,
  getShiguangFrameInnerAspect,
} from "@/lib/shiguang-frame-crop";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { ShiguangStepWallCopyControls } from "./ShiguangStepWallCopyControls";
import { CompactSlider, SegmentedPills, ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";

export function ShiguangStepEarlyControls(props: ShiguangStepControlsProps) {
  const { stepId, order, jevState, rawPool, mainPhotoImg, secondaryPhotoImg } = props;
  const frameLayout: ShiguangFrameLayout = order.frameLayout ?? "single";
  const frameShape: ShiguangFrameShape = order.frameShape ?? "rect";
  const isDual = frameLayout === "dual";
  const [slotTab, setSlotTab] = useState<ShiguangFrameSlot>("primary");
  const activeSlot: ShiguangFrameSlot = isDual ? slotTab : "primary";
  const isSecondary = activeSlot === "secondary";

  const onUploadActiveFile = (file: File) => {
    if (isSecondary) {
      props.onUploadSecondaryFile?.(file);
    } else {
      props.onUploadMainFile(file);
    }
  };
  const onPickActiveFromRaw = (raw: (typeof rawPool)[number]) => {
    if (isSecondary) {
      props.onPickSecondaryFromRaw?.(raw);
    } else {
      props.onPickMainFromRaw(raw);
    }
  };
  const mainPhotoDrop = useShiguangPhotoDrop(onUploadActiveFile);

  const activePhotoUrl = isSecondary ? (order.secondaryPhotoUrl ?? "") : order.mainPhotoUrl;
  const activePhotoName = isSecondary ? (order.secondaryPhotoName ?? "") : order.mainPhotoName;
  const activePhotoRawId = isSecondary ? order.secondaryPhotoRawId : order.mainPhotoRawId;
  const activePhotoImg = isSecondary ? secondaryPhotoImg : mainPhotoImg;
  const activePhotoStatus = isSecondary ? props.secondaryPhotoStatus : props.mainPhotoStatus;
  const activeLoadError = isSecondary ? props.secondaryPhotoError : props.mainPhotoError;
  const activeUploadError = isSecondary
    ? props.photoUploadError?.secondary
    : props.photoUploadError?.primary;
  const activeDisplayError =
    activeUploadError || (activePhotoStatus === "error" ? activeLoadError || "照片无法显示，请更换标准 JPG / PNG / WebP 照片。" : "");
  const activeFaceDirection = isSecondary ? (order.secondaryFaceDirection ?? "right") : order.faceDirection;
  const activeFrameFit: ShiguangFrameFitMode = isSecondary ? (order.secondaryFrameFit ?? "cover") : order.frameFit;
  const activeFrameCrop = isSecondary ? (order.secondaryFrameCrop ?? DEFAULT_SHIGUANG_FRAME_CROP) : order.frameCrop;

  const patchActiveCrop = (nextCrop: typeof activeFrameCrop) => {
    if (isSecondary) props.onPatchOrder({ secondaryFrameCrop: nextCrop });
    else props.onPatchOrder({ frameCrop: nextCrop });
  };
  const patchActiveFaceDirection = (val: "right" | "left") => {
    if (isSecondary) props.onPatchOrder({ secondaryFaceDirection: val });
    else props.onPatchOrder({ faceDirection: val });
  };
  const patchActiveFrameFit = (val: ShiguangFrameFitMode) => {
    if (isSecondary) props.onPatchOrder({ secondaryFrameFit: val });
    else props.onPatchOrder({ frameFit: val });
  };

  const activeRawIdx = activePhotoRawId ? rawPool.findIndex((r) => r.id === activePhotoRawId) : -1;
  const rawMatch = activeRawIdx >= 0 ? rawPool[activeRawIdx] : undefined;

  const hasRawDims = Boolean(rawMatch && rawMatch.width > 0 && rawMatch.height > 0);
  const loadedW = activePhotoImg ? activePhotoImg.naturalWidth || activePhotoImg.width : 0;
  const loadedH = activePhotoImg ? activePhotoImg.naturalHeight || activePhotoImg.height : 0;
  const mainDims =
    hasRawDims && rawMatch
      ? { w: rawMatch.width, h: rawMatch.height }
      : activePhotoUrl && loadedW > 0 && loadedH > 0
        ? { w: loadedW, h: loadedH }
        : null;
  const isLowRes = Boolean(mainDims && (Math.min(mainDims.w, mainDims.h) < 1200 || Math.max(mainDims.w, mainDims.h) < 1600));

  const frameAspect = getShiguangFrameInnerAspect(order.framePresetId, frameLayout, frameShape);
  const panCapacity = mainDims
    ? getFrameCropPanCapacity(mainDims.w, mainDims.h, frameAspect, activeFrameCrop.zoom)
    : null;
  const canPanX = panCapacity ? panCapacity.maxPanX > 1 : true;
  const canPanY = panCapacity ? panCapacity.maxPanY > 1 : true;
  const isCropModified =
    Math.abs(activeFrameCrop.zoom - DEFAULT_SHIGUANG_FRAME_CROP.zoom) > 0.001 ||
    Math.abs(activeFrameCrop.panX - DEFAULT_SHIGUANG_FRAME_CROP.panX) > 0.001 ||
    Math.abs(activeFrameCrop.panY - DEFAULT_SHIGUANG_FRAME_CROP.panY) > 0.001;
  const subjectBox = !isSecondary ? (jevState?.prefill?.mainSubjectBox ?? null) : null;
  const subjectCenterCrop =
    !isSecondary && activeFrameFit === "cover" && mainDims && (subjectBox || order.eyesIn)
      ? computeSubjectCenteredFrameCrop({
          mainPhotoW: mainDims.w,
          mainPhotoH: mainDims.h,
          frameAspect,
          subjectBox,
          eyesIn: order.eyesIn,
          currentZoom: activeFrameCrop.zoom,
        })
      : null;

  const isMirroredX = activeFaceDirection === "left";
  const displayOffsetX = Math.round((isMirroredX ? activeFrameCrop.panX : -activeFrameCrop.panX) * 100);
  const displayOffsetY = Math.round(-activeFrameCrop.panY * 100);
  const editionPreset = getShiguangNewbornEdition(order.edition);
  const leftSlotLabel = order.edition === "newborn-wedding" ? "左框 · 婚纱" : "左框照片";
  const rightSlotLabel = order.edition === "newborn-wedding" ? "右框 · 宝宝" : "右框照片";

  return (
    <>
      {stepId === "photo" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-[var(--sg-text)]">框内照片</h3>
            {editionPreset && (
              <span className="rounded-[4px] bg-[var(--sg-accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--sg-accent-text)]">
                {editionPreset.badge} · {editionPreset.frameRoleLabel}
              </span>
            )}
          </div>

          {editionPreset && (
            <div className="rounded-[8px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3 py-2 text-[12.5px] leading-[1.55] text-[var(--sg-text-secondary)]">
              {editionPreset.shootGuide}
            </div>
          )}

          <div className="space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
            <div>
              <span className={SECTION_LABEL}>画框版式</span>
              <SegmentedPills<ShiguangFrameLayout>
                ariaLabel="画框版式"
                value={frameLayout}
                onChange={(val) => {
                  props.onPatchOrder({ frameLayout: val });
                  if (val === "single") setSlotTab("primary");
                }}
                options={[
                  { value: "single", label: "单框" },
                  { value: "dual", label: "双框" },
                ]}
              />
            </div>
            <div>
              <span className={SECTION_LABEL}>画框形状</span>
              <SegmentedPills<ShiguangFrameShape>
                ariaLabel="画框形状"
                columns={3}
                value={frameShape}
                onChange={(val) => props.onPatchOrder({ frameShape: val })}
                options={[
                  { value: "rect", label: "矩形" },
                  { value: "circle", label: "圆框" },
                  { value: "arch", label: "拱框" },
                ]}
              />
            </div>
          </div>

          {isDual && (
            <div>
              <span className={SECTION_LABEL}>当前编辑画框</span>
              <SegmentedPills<ShiguangFrameSlot>
                ariaLabel="当前编辑画框"
                value={activeSlot}
                onChange={setSlotTab}
                options={[
                  { value: "primary", label: `${leftSlotLabel}${order.mainPhotoUrl ? " ✓" : ""}` },
                  { value: "secondary", label: `${rightSlotLabel}${order.secondaryPhotoUrl ? " ✓" : ""}` },
                ]}
              />
            </div>
          )}

          {!activePhotoUrl ? (
            <div className="space-y-2.5">
              {rawPool.length > 0 && (
                <button
                  type="button"
                  onClick={() => props.onOpenRawPickerModal(isSecondary ? "secondary" : "main")}
                  className="flex w-full items-center justify-between rounded-[8px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-3.5 py-3 text-left transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-accent-soft-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 shrink-0 text-[var(--sg-accent-text)]" />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--sg-text)]">
                        {isSecondary ? "从客单原片选右框照片" : "从客单原片选图"}
                      </div>
                      <div className="text-[13px] tabular-nums text-[var(--sg-text-secondary)]">本单共 {rawPool.length} 张照片</div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--sg-accent-text)]" />
                </button>
              )}

              <label
                data-drop-zone={isSecondary ? "shiguang-secondary-photo" : "shiguang-main-photo"}
                data-drop-active={mainPhotoDrop.isDragOver ? "true" : undefined}
                {...mainPhotoDrop.dropHandlers}
                className={[
                  "relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed px-3 py-5 text-center transition-colors",
                  mainPhotoDrop.isDragOver
                    ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                    : "border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]",
                ].join(" ")}
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadActiveFile(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[var(--sg-accent-text)]" />
                <span className="text-[13.5px] font-medium text-[var(--sg-text)]">
                  {rawPool.length > 0
                    ? isSecondary
                      ? "或上传右框照片"
                      : "或从电脑上传照片"
                    : isSecondary
                      ? "选择照片放入右框"
                      : "选择照片放入画框"}
                </span>
                <span className="text-[13px] text-[var(--sg-text-muted)]">可直接将照片拖入此处或右侧画框</span>
                {mainPhotoDrop.isDragOver && <ShiguangDropOverlay label={isSecondary ? "松手放入右框" : "松手放入画框"} />}
              </label>

              {activeDisplayError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[7px] border border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] px-2.5 py-2 text-[12.5px] leading-[1.45] text-[var(--sg-danger-text)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{activeDisplayError}</span>
                </div>
              )}
            </div>
          ) : (
            <>
              <div
                data-drop-zone={isSecondary ? "shiguang-secondary-photo" : "shiguang-main-photo"}
                data-drop-active={mainPhotoDrop.isDragOver ? "true" : undefined}
                {...mainPhotoDrop.dropHandlers}
                className={[
                  "relative flex flex-col gap-2 rounded-[8px] border p-2.5 transition-colors",
                  mainPhotoDrop.isDragOver
                    ? "border-[var(--sg-accent)] bg-[var(--sg-accent-soft)] ring-1 ring-[var(--sg-accent)]"
                    : "border-[var(--sg-border)] bg-[var(--sg-bg-subtle)]",
                ].join(" ")}
              >
                <div className="flex items-center gap-2.5">
                  <div className="h-14 w-11 shrink-0 overflow-hidden rounded-[4px] border border-[var(--sg-border)] bg-[var(--sg-bg-canvas-well)]">
                    {activePhotoStatus === "error" ? (
                      <div
                        role="img"
                        aria-label={`${activePhotoName || "照片"}无法显示`}
                        className="flex h-full w-full items-center justify-center bg-[var(--sg-danger-bg)] text-[var(--sg-danger-text)]"
                      >
                        <AlertTriangle className="h-4 w-4" />
                      </div>
                    ) : (
                      <ThumbnailImg
                        src={rawMatch ? rawMatch.dataUrl : activePhotoUrl}
                        maxSide={180}
                        alt={activePhotoName}
                        className="h-full w-full object-contain"
                        fallback={
                          <div
                            role="img"
                            aria-label={`${activePhotoName || "照片"}无法显示`}
                            className="flex h-full w-full items-center justify-center bg-[var(--sg-danger-bg)] text-[var(--sg-danger-text)]"
                          >
                            <AlertTriangle className="h-4 w-4" />
                          </div>
                        }
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--sg-text)]">
                      {activePhotoName || (isSecondary ? "已导入右框照片" : "已导入原片")}
                    </div>
                    {activePhotoStatus === "error" ? (
                      <div className="text-[12px] text-[var(--sg-danger-text)]">无法显示，请更换</div>
                    ) : activeRawIdx >= 0 ? (
                      <div className="text-[13px] tabular-nums text-[var(--sg-text-muted)]">
                        第 {activeRawIdx + 1} / {rawPool.length} 张
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {rawPool.length > 1 && activeRawIdx >= 0 && (
                    <div className="inline-flex items-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)]">
                      <button
                        type="button"
                        disabled={activeRawIdx <= 0}
                        onClick={() => onPickActiveFromRaw(rawPool[activeRawIdx - 1])}
                        title="上一张原片"
                        aria-label="上一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-35"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="h-4 w-[1px] bg-[var(--sg-border)]" />
                      <button
                        type="button"
                        disabled={activeRawIdx >= rawPool.length - 1}
                        onClick={() => onPickActiveFromRaw(rawPool[activeRawIdx + 1])}
                        title="下一张原片"
                        aria-label="下一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-35"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {rawPool.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => props.onOpenRawPickerModal(isSecondary ? "secondary" : "main")}
                      className="h-8 flex-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
                    >
                      换客单图 ({rawPool.length})
                    </button>
                  ) : null}

                  <label className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onUploadActiveFile(f);
                        e.target.value = "";
                      }}
                    />
                    <span>{rawPool.length > 0 ? "上传" : "更换照片"}</span>
                  </label>
                </div>
                {mainPhotoDrop.isDragOver && <ShiguangDropOverlay label="松手替换照片" />}
              </div>

              {activeDisplayError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[7px] border border-[var(--sg-danger-border)] bg-[var(--sg-danger-bg)] px-2.5 py-2 text-[12.5px] leading-[1.45] text-[var(--sg-danger-text)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{activeDisplayError}</span>
                </div>
              )}

              {isLowRes && mainDims && (
                <div className="flex items-start gap-2 rounded-[7px] border border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] px-2.5 py-2 text-[13px] text-[var(--sg-warn-text)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>照片分辨率偏低（{mainDims.w}×{mainDims.h}），印刷建议换大图。</span>
                </div>
              )}

              {!isSecondary && (
                <>
                  <div>
                    <span className={SECTION_LABEL}>人数</span>
                    <SegmentedPills<ShiguangPeopleKind>
                      ariaLabel="人数"
                      value={order.peopleKind}
                      onChange={(val) =>
                        props.onPatchOrder({
                          peopleKind: val,
                          frameFit: val === "group" ? "contain" : order.frameFit,
                        })
                      }
                      options={[
                        { value: "single", label: "单人" },
                        { value: "group", label: "合影" },
                      ]}
                    />
                  </div>

                  {order.peopleKind === "group" && (
                    <div>
                      <label className={SECTION_LABEL} htmlFor="sg-who">
                        对望主角描述
                      </label>
                      <input
                        id="sg-who"
                        type="text"
                        maxLength={80}
                        value={order.groupProtagonistNote}
                        onChange={(e) => props.onPatchOrder({ groupProtagonistNote: e.target.value })}
                        placeholder="如：左一穿红裙的女孩"
                        className={INPUT_FIELD}
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <span className={SECTION_LABEL}>画面朝向</span>
                <SegmentedPills<"right" | "left">
                  ariaLabel="画面朝向"
                  value={activeFaceDirection === "left" ? "left" : "right"}
                  onChange={patchActiveFaceDirection}
                  options={[
                    { value: "right", label: "原向" },
                    { value: "left", label: "水平镜像" },
                  ]}
                />
                {!isSecondary && activeFaceDirection === "left" && jevState?.prefill?.hasReadableTextRisk && (
                  <p className="mt-1.5 text-[13px] text-[var(--sg-warn-text)]">
                    留意画面中的文字或数字镜像后是否反写。
                  </p>
                )}
              </div>

              <div>
                <span className={SECTION_LABEL}>画框裁切</span>
                <SegmentedPills<ShiguangFrameFitMode>
                  ariaLabel="画框裁切"
                  value={activeFrameFit}
                  onChange={patchActiveFrameFit}
                  options={[
                    { value: "cover", label: "铺满画框" },
                    { value: "contain", label: "完整留边" },
                  ]}
                />

                {activeFrameFit === "cover" && (
                  <div className="mt-2.5 space-y-2.5 rounded-[8px] border border-[var(--sg-border)] bg-[var(--sg-bg-subtle)] p-2.5">
                    <CompactSlider
                      label="缩放比例"
                      value={activeFrameCrop.zoom}
                      min={SHIGUANG_FRAME_ZOOM_MIN}
                      max={SHIGUANG_FRAME_ZOOM_MAX}
                      step={0.05}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(zoom) =>
                        patchActiveCrop({ ...activeFrameCrop, zoom: Number(zoom.toFixed(2)) })
                      }
                    />

                    <CompactSlider
                      label="左右位置"
                      value={displayOffsetX}
                      min={-100}
                      max={100}
                      step={1}
                      disabled={!canPanX}
                      formatValue={(v) =>
                        !canPanX ? "满幅" : v === 0 ? "居中" : v > 0 ? `右移 ${v}%` : `左移 ${Math.abs(v)}%`
                      }
                      onChange={(v) => {
                        const panX = Number(((isMirroredX ? v : -v) / 100).toFixed(3));
                        patchActiveCrop({ ...activeFrameCrop, panX });
                      }}
                    />

                    <CompactSlider
                      label="上下位置"
                      value={displayOffsetY}
                      min={-100}
                      max={100}
                      step={1}
                      disabled={!canPanY}
                      formatValue={(v) =>
                        !canPanY ? "满幅" : v === 0 ? "居中" : v > 0 ? `下移 ${v}%` : `上移 ${Math.abs(v)}%`
                      }
                      onChange={(v) => {
                        const panY = Number((-v / 100).toFixed(3));
                        patchActiveCrop({ ...activeFrameCrop, panY });
                      }}
                    />

                    <div className="flex items-center gap-1.5 pt-0.5">
                      {subjectCenterCrop && (
                        <button
                          type="button"
                          onClick={() => patchActiveCrop(subjectCenterCrop)}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2.5 text-[12.5px] font-medium text-[var(--sg-accent-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-accent-soft-hover)]"
                        >
                          <Crosshair className="h-3.5 w-3.5 shrink-0" />
                          <span>人物居中</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!isCropModified}
                        onClick={() => patchActiveCrop({ ...DEFAULT_SHIGUANG_FRAME_CROP })}
                        className={[
                          "inline-flex h-8 items-center justify-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)] disabled:cursor-not-allowed disabled:opacity-45",
                          subjectCenterCrop ? "shrink-0" : "flex-1",
                        ].join(" ")}
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        <span>一键复位</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {stepId === "wall-copy" && <ShiguangStepWallCopyControls {...props} />}
    </>
  );
}
