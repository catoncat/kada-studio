"use client";

import React from "react";
import { Crosshair, Eye, Maximize2, Sparkles } from "lucide-react";
import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";

export interface ShiguangDualStageProps {
  readonly verticalCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly crossCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly order: ShiguangOrderState;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly showSeamGuide: boolean;
  readonly onToggleSeamGuide: (next: boolean) => void;
  readonly showGazeGuide: boolean;
  readonly onToggleGazeGuide: (next: boolean) => void;
  readonly aiBusyLabel: string | null;
  readonly onOpenEyeModal: () => void;
  readonly onRunAiGazeFix: () => void;
  readonly onOpenZoom: (target: "vertical" | "crosspage") => void;
  readonly missingSummaryItems: readonly string[];
}

export function ShiguangDualStage({
  verticalCanvasRef,
  crossCanvasRef,
  order,
  gazeSummary,
  showSeamGuide,
  onToggleSeamGuide,
  showGazeGuide,
  onToggleGazeGuide,
  aiBusyLabel,
  onOpenEyeModal,
  onRunAiGazeFix,
  onOpenZoom,
  missingSummaryItems,
}: ShiguangDualStageProps) {
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const copyDesc =
    order.copy.kind === "stock"
      ? `${order.copy.copyNo} · ${getShiguangCopyByNo(order.copy.copyNo).label}`
      : order.copy.kind === "custom"
        ? `自备定稿 · ${order.copy.sourceName}`
        : "不排文案";

  const dirDesc =
    order.faceDirection === "left"
      ? "原片朝左（已单层镜像）"
      : order.faceDirection === "right"
        ? "原片朝右（原向）"
        : order.faceDirection === "front"
          ? "原片正面（原向）"
          : "待选主角朝向";

  const figDesc =
    order.figureSource === "none"
      ? "不放框外人物"
      : order.cutoutDataUrl
        ? `框外人物已就绪（${order.cutoutSourceLabel || "透明全身"}）`
        : "待准备框外人物";

  const sigDesc =
    order.signature.kind === "none"
      ? "不署名"
      : order.signature.kind === "font"
        ? order.signature.text.trim()
          ? `${order.signature.text.trim()} · ${order.signature.presetId}`
          : `未填姓名 · ${order.signature.presetId}`
        : `原签 · ${order.signature.sourceName}`;

  const canLocateGaze = Boolean(order.mainPhotoUrl && order.faceDirection);
  const canFixGazeWithAi =
    order.figureSource !== "none" && Boolean(order.cutoutDataUrl) && !aiBusyLabel;

  return (
    <div className="flex-1 min-w-0 overflow-y-auto px-6 py-5 bg-[#F6F3EE] text-[#2E221B]">
      <div className="max-w-[1380px] mx-auto space-y-4">
        {/* Stage Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2.5">
              <h2
                className="text-[22px] font-semibold text-[#241A14]"
                style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
              >
                双图预览
              </h2>
              <span className="rounded-[4px] border border-[#DED5C8] bg-[#FDFBF8] px-2 py-0.5 text-[13px] text-[#7A685B]">
                {order.mainPhotoUrl ? "本单实时合成" : "空框待导片"}
              </span>
            </div>
            <p className="text-[13px] text-[#6E5E53]">
              点击任意成片可放大检视。墙面与光影保持样片原色，两张成片共享同一人物图层与几何基准。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#625348]">
            <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
              <input
                type="checkbox"
                checked={showSeamGuide}
                onChange={(e) => onToggleSeamGuide(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#724628]"
              />
              <span>显示跨页中缝安全区</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
              <input
                type="checkbox"
                checked={showGazeGuide}
                onChange={(e) => onToggleGazeGuide(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#724628]"
              />
              <span>显示视线辅助连线</span>
            </label>
          </div>
        </div>

        {/* Side-by-side 4:5 Vertical + 2:1 Cross-page Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Vertical 4:5 (width weight ~3.5 / 12 so heights match nicely with 2:1!) */}
          <figure className="lg:col-span-4 space-y-2">
            <div
              role="button"
              tabIndex={0}
              onClick={() => onOpenZoom("vertical")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpenZoom("vertical");
                }
              }}
              aria-label="放大查看无字竖版摆台"
              className="group relative overflow-hidden rounded-[6px] border border-[#DDD3C6] bg-[#EAE2D6] shadow-[0_8px_24px_rgba(46,34,27,0.08)] cursor-zoom-in"
            >
              <canvas
                ref={verticalCanvasRef}
                width={800}
                height={1000}
                className="block w-full h-auto"
              />
              <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-[4px] bg-[#241A14]/70 px-2 py-1 text-[12px] text-[#FDFBF8] opacity-0 transition-opacity group-hover:opacity-100">
                <Maximize2 className="h-3 w-3" />
                <span>放大核查</span>
              </span>
            </div>
            <figcaption className="flex items-baseline justify-between gap-2 px-0.5">
              <span className="text-[14px] font-semibold text-[#2A1E17]">
                竖版 · 摆台 / 朋友圈（无字无签）
              </span>
              <span className="text-[13px] tabular-nums text-[#766559]">
                20 × 25 cm · 2400 × 3000
              </span>
            </figcaption>
          </figure>

          {/* Cross-page 2:1 (width weight 8 / 12 — matches height of 4:5!) */}
          <figure className="lg:col-span-8 space-y-2">
            <div
              role="button"
              tabIndex={0}
              onClick={() => onOpenZoom("crosspage")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpenZoom("crosspage");
                }
              }}
              aria-label="放大查看横版相册跨页"
              className="group relative overflow-hidden rounded-[6px] border border-[#DDD3C6] bg-[#EAE2D6] shadow-[0_8px_24px_rgba(46,34,27,0.08)] cursor-zoom-in"
            >
              <canvas
                ref={crossCanvasRef}
                width={1600}
                height={800}
                className="block w-full h-auto"
              />
              <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-[4px] bg-[#241A14]/70 px-2 py-1 text-[12px] text-[#FDFBF8] opacity-0 transition-opacity group-hover:opacity-100">
                <Maximize2 className="h-3 w-3" />
                <span>放大核查</span>
              </span>
            </div>
            <figcaption className="flex items-baseline justify-between gap-2 px-0.5">
              <span className="text-[14px] font-semibold text-[#2A1E17]">
                横版 · 相册跨页（左墙文案与签名）
              </span>
              <span className="text-[13px] tabular-nums text-[#766559]">
                60 × 30 cm · 7200 × 3600
              </span>
            </figcaption>
          </figure>
        </div>

        {/* Gaze & Quick Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#E2D9CE] bg-[#FDFBF8] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!canLocateGaze}
              onClick={onOpenEyeModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-[#D4C8BA] bg-[#FAF6F0] px-3 text-[13px] font-medium text-[#34251C] hover:border-[#895533] disabled:opacity-45"
            >
              <Crosshair className="h-3.5 w-3.5 text-[#895533]" />
              <span>视线定位</span>
            </button>
            <button
              type="button"
              disabled={!canFixGazeWithAi}
              onClick={onRunAiGazeFix}
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-[#D4C8BA] bg-[#FAF6F0] px-3 text-[13px] font-medium text-[#7A4928] hover:border-[#895533] hover:bg-[#F4ECE1] disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{aiBusyLabel || "AI 只修框外视线"}</span>
            </button>
            <span className="text-[13px] text-[#6E5E53]">
              {gazeSummary
                ? gazeSummary.summaryLine
                : canLocateGaze
                  ? "点击「视线定位」可在画面上标出画中主角双眼中点，核对对望角度。"
                  : "先在左侧导入原片并选定主角朝向，即可开启视线定位。"}
            </span>
          </div>

          {order.eyesIn && (
            <span className="inline-flex items-center gap-1 text-[12.5px] text-[#4E8B57]">
              <Eye className="h-3.5 w-3.5" />
              <span>导出成片自动隐藏标线</span>
            </span>
          )}
        </div>

        {/* Order Recipe Ledger */}
        <div className="rounded-[8px] border border-[#E5DDD2] bg-[#FAF7F2] px-4 py-3 space-y-1.5 text-[13px]">
          <p className="text-[#3C2D24] font-medium">
            {order.wall.kind === "custom" && order.wall.customWallUrl
              ? `自定义空墙（${order.wall.customWallName}）`
              : `${style.id} ${style.label}`}{" "}
            / {order.peopleKind === "group" ? "合影·全家福" : "单人写真"} / {dirDesc} / {figDesc} /{" "}
            {copyDesc} / {sigDesc}
          </p>
          {missingSummaryItems.length > 0 && (
            <p className="text-[#9E4F28]">
              待完善项：{missingSummaryItems.join(" · ")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
