"use client";

import React from "react";
import { Scissors, Sparkles, Upload } from "lucide-react";
import {
  SHIGUANG_POSE_OPTIONS,
  type ShiguangCutoutPreviewBg,
} from "@/data/shiguang-catalog";
import { SECTION_LABEL, type ShiguangStepControlsProps } from "./ShiguangStepControlsTypes";
import { CompactSlider, SegmentedPills, WarmCheckToggle } from "./ShiguangWarmPrimitives";

const FIGURE_CARDS: readonly {
  readonly value: "ai" | "ai-matting" | "second" | "none";
  readonly title: string;
  readonly sub: string;
}[] = [
  { value: "ai", title: "AI 全身对望", sub: "半身补腿转头" },
  { value: "ai-matting", title: "AI 锁姿抠图", sub: "全身锁姿去背" },
  { value: "second", title: "透明图 / 圈选", sub: "传图或手动圈" },
  { value: "none", title: "不放人物", sub: "仅保留挂画" },
];

export function ShiguangStepFigureControls(props: ShiguangStepControlsProps) {
  const { order, rawPool, jevState } = props;
  const cutoutQc = jevState?.cutoutQc;
  const showCutoutWarn = Boolean(
    cutoutQc?.available && (cutoutQc.passed === false || cutoutQc.suggestHighFidelityMatting),
  );
  const normalizedFigTab: "ai" | "ai-matting" | "second" | "none" =
    order.figureSource === "first" ? "second" : order.figureSource;

  const handleEdgeRefine = (patch: Partial<typeof order.edgeRefine>) => {
    const next = { ...order.edgeRefine, ...patch };
    if (props.onChangeEdgeRefine) props.onChangeEdgeRefine(next);
    else props.onPatchOrder({ edgeRefine: next });
  };

  return (
        <div className="space-y-4">
          <h3 className="text-[15px] font-semibold text-[#241A14]">框外人物</h3>

          <div className="grid grid-cols-2 gap-1.5">
            {FIGURE_CARDS.map((card) => {
              const active = normalizedFigTab === card.value;
              return (
                <button
                  key={card.value}
                  type="button"
                  onClick={() => props.onPatchOrder({ figureSource: card.value })}
                  className={[
                    "rounded-[7px] border px-2.5 py-2 text-left transition-colors",
                    active
                      ? "border-[#895533] bg-[#FBF4EC] text-[#241A14]"
                      : "border-[#E1D8CC] bg-[#FFFFFF] text-[#5A493E] hover:border-[#BFA892]",
                  ].join(" ")}
                >
                  <div className="text-[13px] font-semibold">{card.title}</div>
                  <div className="text-[13px] text-[#7A685B] truncate">{card.sub}</div>
                </button>
              );
            })}
          </div>

          {order.figureSource !== "none" && (
            <>
              {(normalizedFigTab === "ai" || normalizedFigTab === "ai-matting") && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between rounded-[7px] border border-[#E3DBD0] bg-[#FAF7F2] px-3 py-2 text-[13px]">
                    <span className="truncate text-[#4A3A30]">
                      {order.secondRefName ? `参考：${order.secondRefName}` : "参考：同框内原片"}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {order.secondRefUrl && (
                        <button
                          type="button"
                          onClick={() => props.onPatchOrder({ secondRefUrl: "", secondRefName: "" })}
                          className="text-[#857568] hover:text-[#241A14]"
                        >
                          重置
                        </button>
                      )}
                      {rawPool.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => props.onOpenRawPickerModal("second")}
                          className="font-medium text-[#895533] hover:underline"
                        >
                          换另一张
                        </button>
                      ) : (
                        <label className="cursor-pointer font-medium text-[#895533] hover:underline">
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) props.onUploadSecondRefFile(f);
                              e.target.value = "";
                            }}
                          />
                          上传参考图
                        </label>
                      )}
                    </div>
                  </div>

                  {normalizedFigTab === "ai" && (
                    <div>
                      <span className={SECTION_LABEL}>人物姿态</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {SHIGUANG_POSE_OPTIONS.slice(0, 4).map((p) => {
                          const short = p.split("，")[0];
                          const active = order.poseInstruction === p;
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() => props.onPatchOrder({ poseInstruction: p })}
                              className={[
                                "rounded-[6px] border px-2 py-1.5 text-[13px]",
                                active
                                  ? "border-[#895533] bg-[#FFFFFF] font-medium text-[#241A14]"
                                  : "border-[#E3DBD0] bg-[#FAF6F0] text-[#6A5A4E] hover:border-[#BFA892]",
                              ].join(" ")}
                            >
                              {short}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={Boolean(props.aiBusyLabel) || (!order.mainPhotoUrl && !order.secondRefUrl)}
                    onClick={() => {
                      if (normalizedFigTab === "ai-matting" && props.onRunAiStrictMatting) {
                        props.onRunAiStrictMatting();
                      } else {
                        props.onRunAiOutsideFigure();
                      }
                    }}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-[7px] bg-[#38261B] px-4 text-[13.5px] font-semibold text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
                  >
                    <Sparkles className="h-4 w-4 text-[#F3D2A2]" />
                    <span>
                      {props.aiBusyLabel ||
                        (normalizedFigTab === "ai-matting" ? "AI 锁姿抠出人物" : "AI 生成框外人物")}
                    </span>
                  </button>
                </div>
              )}

              {normalizedFigTab === "second" && (
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-dashed border-[#C7B8A6] bg-[#FAF6F0] py-3 px-3 text-[13px] font-medium text-[#2E221B] hover:border-[#895533]">
                    <input
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) props.onUploadDirectCutoutFile(f, false);
                        e.target.value = "";
                      }}
                    />
                    <Upload className="h-4 w-4 text-[#895533]" />
                    <span>上传已抠透明 PNG</span>
                  </label>

                  {(order.mainPhotoUrl || order.secondRefUrl) && (
                    <button
                      type="button"
                      onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-3 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
                    >
                      <Scissors className="h-3.5 w-3.5 text-[#895533]" />
                      <span>手动圈选 / 画笔抠图</span>
                    </button>
                  )}
                </div>
              )}

              {order.cutoutDataUrl && (
                <div className="space-y-3 border-t border-[#ECE4DA] pt-3.5">
                  <CompactSlider
                    label="人物高度"
                    value={order.placement.heightPct}
                    min={32}
                    max={76}
                    unit="%"
                    onChange={(v) => props.onPatchOrder({ placement: { ...order.placement, heightPct: v } })}
                  />

                  <WarmCheckToggle
                    checked={order.placement.mirror}
                    onChange={(checked) => props.onPatchOrder({ placement: { ...order.placement, mirror: checked } })}
                    label="水平翻转框外人物"
                  />

                  <details open={showCutoutWarn} className="rounded-[7px] border border-[#E5DDD2] bg-[#FAF7F2] p-2.5">
                    <summary className="cursor-pointer text-[13px] font-medium text-[#4A3A30] select-none">
                      边缘细修与底色查边
                    </summary>
                    <div className="mt-2.5 space-y-2.5">
                      {showCutoutWarn && cutoutQc?.issues?.[0] && (
                        <p className="text-[13px] text-[#8B4E1F]">{cutoutQc.issues[0]}</p>
                      )}
                      <SegmentedPills<ShiguangCutoutPreviewBg>
                        ariaLabel="查边底色"
                        columns={3}
                        value={order.cutoutPreviewBg}
                        onChange={(bg) => props.onPatchOrder({ cutoutPreviewBg: bg })}
                        options={[
                          { value: "wall", label: "实墙" },
                          { value: "black", label: "黑底" },
                          { value: "white", label: "白底" },
                        ]}
                      />
                      <CompactSlider
                        label="去白边"
                        value={order.edgeRefine.shrinkPx}
                        min={0}
                        max={6}
                        unit="px"
                        onChange={(v) => handleEdgeRefine({ shrinkPx: v })}
                      />
                      <CompactSlider
                        label="边缘羽化"
                        value={order.edgeRefine.featherPx}
                        min={0}
                        max={6}
                        unit="px"
                        onChange={(v) => handleEdgeRefine({ featherPx: v })}
                      />
                      {(order.mainPhotoUrl || order.secondRefUrl) && (
                        <button
                          type="button"
                          onClick={() => props.onOpenLassoModal(order.secondRefUrl ? "second" : "main")}
                          className="w-full rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] py-1.5 text-[13px] text-[#3A2A1F] hover:border-[#895533]"
                        >
                          画笔修补边缘
                        </button>
                      )}
                    </div>
                  </details>
                </div>
              )}
            </>
          )}
        </div>
  );
}
