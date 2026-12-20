"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  SHIGUANG_FRAME_PRESETS,
  type ShiguangFrameFitMode,
  type ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import { ThumbnailImg } from "@/components/ui/ThumbnailImg";
import { INPUT_FIELD, SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { SegmentedPills } from "./ShiguangWarmPrimitives";

export function ShiguangStepEarlyControls(props: ShiguangStepControlsProps) {
  const { stepId, order, jevState, rawPool } = props;
  const [probedDims, setProbedDims] = useState<{ readonly url: string; readonly w: number; readonly h: number } | null>(null);

  const style = getShiguangStyleById(order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId);
  const activeRawIdx = order.mainPhotoRawId ? rawPool.findIndex((r) => r.id === order.mainPhotoRawId) : -1;
  const rawMatch = activeRawIdx >= 0 ? rawPool[activeRawIdx] : undefined;

  const mainDims =
    rawMatch && rawMatch.width > 0 && rawMatch.height > 0
      ? { w: rawMatch.width, h: rawMatch.height }
      : probedDims && probedDims.url === order.mainPhotoUrl
        ? { w: probedDims.w, h: probedDims.h }
        : null;
  const isLowRes = Boolean(mainDims && (Math.min(mainDims.w, mainDims.h) < 1200 || Math.max(mainDims.w, mainDims.h) < 1600));

  const copyTemplate = order.copy.kind === "stock" ? getShiguangCopyByNo(order.copy.copyNo) : null;

  return (
    <>
      {stepId === "photo" && (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[#241A14]">框内原片</h3>

          {order.mainPhotoUrl && !rawMatch && (
            <img
              src={order.mainPhotoUrl}
              alt=""
              className="hidden"
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (w > 0 && h > 0) setProbedDims({ url: order.mainPhotoUrl, w, h });
              }}
            />
          )}

          {!order.mainPhotoUrl ? (
            <div className="space-y-2.5">
              {rawPool.length > 0 && (
                <button
                  type="button"
                  onClick={() => props.onOpenRawPickerModal("main")}
                  className="flex w-full items-center justify-between rounded-[8px] border border-[#C9B59E] bg-[#FBF6EE] px-3.5 py-3 text-left transition-colors hover:border-[#895533] hover:bg-[#F6EDE0]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderOpen className="h-4 w-4 shrink-0 text-[#895533]" />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[#261B14]">从客单原片选图</div>
                      <div className="text-[13px] tabular-nums text-[#7A685B]">本单共 {rawPool.length} 张照片</div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#895533]" />
                </button>
              )}

              <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] px-3 py-5 text-center transition-colors hover:border-[#895533] hover:bg-[#F5EFE6]">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadMainFile(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[#895533]" />
                <span className="text-[13.5px] font-medium text-[#2E221B]">
                  {rawPool.length > 0 ? "或从电脑上传照片" : "选择照片放入画框"}
                </span>
                <span className="text-[13px] text-[#857568]">也可直接将照片拖入右侧画框</span>
              </label>
            </div>
          ) : (
            <>
              <div className="rounded-[8px] border border-[#DED4C7] bg-[#FAF7F2] p-2.5 space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="h-14 w-11 shrink-0 overflow-hidden rounded-[4px] border border-[#E2D8CB] bg-[#EDE6DC]">
                    <ThumbnailImg
                      src={rawMatch ? rawMatch.dataUrl : order.mainPhotoUrl}
                      maxSide={180}
                      alt={order.mainPhotoName}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[#241A14]">
                      {order.mainPhotoName || "已导入原片"}
                    </div>
                    {activeRawIdx >= 0 && (
                      <div className="text-[13px] tabular-nums text-[#7A685B]">
                        第 {activeRawIdx + 1} / {rawPool.length} 张
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {rawPool.length > 1 && activeRawIdx >= 0 && (
                    <div className="inline-flex items-center rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF]">
                      <button
                        type="button"
                        disabled={activeRawIdx <= 0}
                        onClick={() => props.onPickMainFromRaw(rawPool[activeRawIdx - 1])}
                        title="上一张原片"
                        aria-label="上一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[#4A3A30] hover:bg-[#F5EFE6] disabled:opacity-35"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="h-4 w-[1px] bg-[#E6DDD2]" />
                      <button
                        type="button"
                        disabled={activeRawIdx >= rawPool.length - 1}
                        onClick={() => props.onPickMainFromRaw(rawPool[activeRawIdx + 1])}
                        title="下一张原片"
                        aria-label="下一张原片"
                        className="inline-flex h-8 w-8 items-center justify-center text-[#4A3A30] hover:bg-[#F5EFE6] disabled:opacity-35"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {rawPool.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => props.onOpenRawPickerModal("main")}
                      className="h-8 flex-1 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
                    >
                      换客单图 ({rawPool.length})
                    </button>
                  ) : null}

                  <label className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-2.5 text-[13px] font-medium text-[#5A493E] hover:border-[#895533]">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) props.onUploadMainFile(f);
                        e.target.value = "";
                      }}
                    />
                    <span>{rawPool.length > 0 ? "上传" : "更换照片"}</span>
                  </label>
                </div>
              </div>

              {isLowRes && mainDims && (
                <div className="flex items-start gap-2 rounded-[7px] border border-[#E2C89E] bg-[#FCF7ED] px-2.5 py-2 text-[13px] text-[#7D4F18]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>照片分辨率偏低（{mainDims.w}×{mainDims.h}），印刷建议换大图。</span>
                </div>
              )}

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

              <div>
                <span className={SECTION_LABEL}>画面朝向</span>
                <SegmentedPills<"right" | "left">
                  ariaLabel="画面朝向"
                  value={order.faceDirection === "left" ? "left" : "right"}
                  onChange={(val) => props.onPatchOrder({ faceDirection: val })}
                  options={[
                    { value: "right", label: "原向" },
                    { value: "left", label: "水平镜像" },
                  ]}
                />
                {order.faceDirection === "left" && jevState?.prefill?.hasReadableTextRisk && (
                  <p className="mt-1.5 text-[13px] text-[#8B4E1F]">
                    留意画面中的文字或数字镜像后是否反写。
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[13px] font-medium text-[#5A493E]">画框裁切</span>
                  {order.frameFit === "cover" &&
                    (order.frameCrop.zoom !== 1 ||
                      order.frameCrop.panX !== 0 ||
                      order.frameCrop.panY !== -0.15) && (
                      <button
                        type="button"
                        onClick={() => props.onPatchOrder({ frameCrop: { panX: 0, panY: -0.15, zoom: 1 } })}
                        className="inline-flex items-center gap-1 text-[13px] text-[#895533] hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>重置</span>
                      </button>
                    )}
                </div>
                <SegmentedPills<ShiguangFrameFitMode>
                  ariaLabel="画框裁切"
                  value={order.frameFit}
                  onChange={(val) => props.onPatchOrder({ frameFit: val })}
                  options={[
                    { value: "cover", label: "铺满画框" },
                    { value: "contain", label: "完整留边" },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      )}

      {stepId === "wall-copy" && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#241A14]">光影墙</h3>
              {order.wall.kind === "custom" ? (
                <button
                  type="button"
                  onClick={props.onRevertBuiltinWall}
                  className="text-[13px] text-[#895533] hover:underline"
                >
                  还原预设墙
                </button>
              ) : (
                <label className="cursor-pointer text-[13px] text-[#895533] hover:underline">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) props.onUploadCustomWallFile(f);
                      e.target.value = "";
                    }}
                  />
                  自定义空墙
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={props.onOpenWallModal}
              className="flex w-full items-center justify-between gap-2.5 rounded-[8px] border border-[#D8CEC1] bg-[#FFFFFF] p-2 text-left hover:border-[#895533]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={
                    order.wall.kind === "custom" && order.wall.customWallUrl
                      ? order.wall.customWallUrl
                      : style.thumbUrl
                  }
                  alt={style.label}
                  className="h-11 w-20 shrink-0 rounded-[4px] object-cover border border-[#E5DDD2]"
                />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[#241A14]">
                    {order.wall.kind === "custom"
                      ? order.wall.customWallName || "自定义空墙"
                      : `${style.id} ${style.label}`}
                  </div>
                  <div className="text-[13px] text-[#7A685B]">{style.group}</div>
                </div>
              </div>
              <span className="shrink-0 text-[13px] font-medium text-[#895533] pr-1">更换</span>
            </button>
          </div>

          <div className="space-y-2 border-t border-[#ECE4DA] pt-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#241A14]">左墙文案</span>
              {order.copy.kind === "stock" && order.copy.copyNo !== style.recommendedCopyNo && (
                <button
                  type="button"
                  onClick={props.onMatchOfficialCopy}
                  className="text-[13px] text-[#895533] hover:underline"
                >
                  恢复官配
                </button>
              )}
            </div>

            <SegmentedPills<"stock" | "custom" | "none">
              ariaLabel="文案模式"
              columns={3}
              value={order.copy.kind}
              onChange={(mode) => {
                if (mode === "stock") props.onPatchOrder({ copy: { kind: "stock", copyNo: style.recommendedCopyNo } });
                else if (mode === "none") props.onPatchOrder({ copy: { kind: "none" } });
                else
                  props.onPatchOrder({
                    copy: { kind: "custom", maskDataUrl: "", sourceName: "", width: 1, height: 1 },
                  });
              }}
              options={[
                { value: "stock", label: "预设文案" },
                { value: "custom", label: "自备稿" },
                { value: "none", label: "无文案" },
              ]}
            />

            {order.copy.kind === "stock" && copyTemplate && (
              <button
                type="button"
                onClick={props.onOpenCopyModal}
                className="flex w-full items-center justify-between rounded-[8px] border border-[#D8CEC1] bg-[#FFFFFF] px-3 py-2.5 text-left hover:border-[#895533]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[#241A14]">
                    {copyTemplate.no} · {copyTemplate.label}
                  </div>
                  <div className="text-[13px] text-[#7A685B]">{copyTemplate.audienceNote}</div>
                </div>
                <span className="shrink-0 text-[13px] font-medium text-[#895533]">选款</span>
              </button>
            )}

            {order.copy.kind === "custom" && (
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-[8px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] p-3.5 text-center hover:border-[#895533]">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) props.onUploadCustomCopyFile(f);
                    e.target.value = "";
                  }}
                />
                <Upload className="h-4 w-4 text-[#895533]" />
                <span className="text-[13px] font-medium text-[#2E221B]">
                  {order.copy.sourceName || "上传白底黑字或透明底文案稿"}
                </span>
              </label>
            )}
          </div>

          <div className="space-y-2 border-t border-[#ECE4DA] pt-3.5">
            <span className="block text-[14px] font-semibold text-[#241A14]">画框款式</span>
            <div className="grid grid-cols-3 gap-1.5">
              {SHIGUANG_FRAME_PRESETS.map((fp) => {
                const active = order.framePresetId === fp.id;
                return (
                  <button
                    key={fp.id}
                    type="button"
                    onClick={() => props.onPatchOrder({ framePresetId: fp.id })}
                    className={[
                      "flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-left text-[13px]",
                      active
                        ? "border-[#895533] bg-[#FBF4EC] font-semibold text-[#241A14]"
                        : "border-[#E1D8CC] bg-[#FFFFFF] text-[#5A493E] hover:border-[#BFA892]",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-black/15"
                      style={{ backgroundColor: fp.frontHex }}
                    />
                    <span className="truncate">{fp.name.slice(0, 4)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

    </>
  );
}
