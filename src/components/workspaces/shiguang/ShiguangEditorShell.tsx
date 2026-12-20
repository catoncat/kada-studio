"use client";

import React from "react";
import {
  SHIGUANG_WIZARD_STEPS,
  type ShiguangOrderState,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";

export function ShiguangLeftNavRail({
  navMode,
  projectsCount,
  hasActiveOrderPhoto,
  onSelectNav,
}: {
  readonly navMode: "samples" | "projects" | "editor";
  readonly projectsCount: number;
  readonly hasActiveOrderPhoto: boolean;
  readonly onSelectNav: (mode: "samples" | "projects" | "editor") => void;
}) {
  return (
    <aside className="w-[186px] shrink-0 flex flex-col justify-between bg-[#281E17] text-[#EDE4D8] px-3.5 py-5 border-r border-[#3B2D23]">
      <div className="space-y-6">
        <div className="px-2 space-y-0.5">
          <div
            className="text-[22px] font-semibold tracking-wide text-[#FAF5EE]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            时光对望
          </div>
          <div className="text-[13px] text-[#B4A392]">光影墙双图专案</div>
        </div>

        <nav aria-label="时光对望导航" className="space-y-2">
          <button
            type="button"
            onClick={() => onSelectNav("samples")}
            className={[
              "w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[14px] font-medium transition-colors",
              navMode === "samples"
                ? "border-[#9C734C] bg-[#36281E] text-[#FFFDF9]"
                : "border-[#433429] bg-transparent text-[#CBBBA9] hover:bg-[#32251C] hover:text-[#FFFDF9]",
            ].join(" ")}
          >
            样片首页
          </button>
          <button
            type="button"
            onClick={() => onSelectNav("projects")}
            className={[
              "flex w-full items-center justify-between rounded-[7px] border px-3.5 py-2.5 text-left text-[14px] font-medium transition-colors",
              navMode === "projects"
                ? "border-[#9C734C] bg-[#36281E] text-[#FFFDF9]"
                : "border-[#433429] bg-transparent text-[#CBBBA9] hover:bg-[#32251C] hover:text-[#FFFDF9]",
            ].join(" ")}
          >
            <span>我的制作</span>
            {projectsCount > 0 && (
              <span className="text-[13px] tabular-nums text-[#C8B49E]">{projectsCount}</span>
            )}
          </button>
          {navMode !== "editor" && hasActiveOrderPhoto && (
            <button
              type="button"
              onClick={() => onSelectNav("editor")}
              className="w-full rounded-[7px] border border-[#5B4636] bg-[#33261D] px-3.5 py-2 text-left text-[13px] text-[#F0D5B5] hover:border-[#9C734C]"
            >
              返回当前制作单 →
            </button>
          )}
        </nav>
      </div>

      <div className="px-2 space-y-1 text-[13px] leading-[1.5] text-[#A89684] tabular-nums">
        <div>竖版 20×25cm</div>
        <div>跨页 60×30cm</div>
        <div>sRGB · 120px/cm</div>
      </div>
    </aside>
  );
}

export function ShiguangEditorTopChrome({
  order,
  stepId,
  completedCount,
  missingSummaryItems,
  onSelectStep,
  onOpenWalls,
  onOpenSigPresets,
  onNewOrder,
  onSaveNow,
  onOpenPrompts,
}: {
  readonly order: ShiguangOrderState;
  readonly stepId: ShiguangWizardStepId;
  readonly completedCount: number;
  readonly missingSummaryItems: readonly string[];
  readonly onSelectStep: (step: ShiguangWizardStepId) => void;
  readonly onOpenWalls: () => void;
  readonly onOpenSigPresets: () => void;
  readonly onNewOrder: () => void;
  readonly onSaveNow: () => void;
  readonly onOpenPrompts: () => void;
}) {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3DBD0] bg-[#FDFBF8] px-6 py-3">
        <div className="flex items-center gap-4">
          <h1
            className="text-[24px] font-semibold text-[#241A14]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            时光对望
          </h1>
          <span className="h-6 w-[1px] bg-[#DED5C8]" />
          <div className="text-[13px] leading-[1.35] text-[#75655A]">
            <div>当前样片：{order.title}</div>
            <div>原色墙锁定 · 双图分层合成</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenWalls}
            className="h-9 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-3.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            切换墙款
          </button>
          <button
            type="button"
            onClick={onOpenSigPresets}
            className="h-9 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-3.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            签名选款
          </button>
          <button
            type="button"
            onClick={onNewOrder}
            className="h-9 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-3.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            新订单
          </button>
          <button
            type="button"
            onClick={onSaveNow}
            className="h-9 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-3.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            立即保存
          </button>
          <button
            type="button"
            onClick={onOpenPrompts}
            className="h-9 rounded-[6px] bg-[#38261B] px-4 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
          >
            本单提示词
          </button>
        </div>
      </header>

      <div className="border-b border-[#E5DDD2] bg-[#FAF7F2] px-6 py-2.5 space-y-2">
        <div className="flex items-center justify-between text-[13px]">
          <div className="flex items-center gap-3">
            <span className="font-semibold tabular-nums text-[#2E221B]">
              本单进度　{completedCount}/6 步已完成
            </span>
            <span className="text-[#78685B]">已自动保存</span>
          </div>
          {missingSummaryItems.length > 0 && (
            <span className="text-[#9E4620]">
              当前缺：{missingSummaryItems.slice(0, 2).join(" · ")}
            </span>
          )}
        </div>

        <div className="grid grid-cols-6 gap-2">
          {SHIGUANG_WIZARD_STEPS.map((st, idx) => {
            const isActive = st.id === stepId;
            const isDone =
              (st.id === "photo" && Boolean(order.mainPhotoUrl && order.faceDirection)) ||
              st.id === "wall-copy" ||
              (st.id === "figure" && (order.figureSource === "none" || Boolean(order.cutoutDataUrl))) ||
              (st.id === "gaze-shadow" && (order.figureSource === "none" || Boolean(order.eyesIn))) ||
              (st.id === "signature-mount" &&
                (order.signature.kind !== "font" || Boolean(order.signature.text.trim()))) ||
              (st.id === "export" && idx < completedCount);

            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onSelectStep(st.id)}
                className={[
                  "relative overflow-hidden rounded-[6px] border px-2 py-2 text-center text-[13.5px] font-medium transition-colors",
                  isActive
                    ? "border-[#895533] bg-[#FDFBF8] text-[#241A14]"
                    : "border-[#E2D9CE] bg-[#FDFBF8]/70 text-[#6B5B50] hover:bg-[#FDFBF8] hover:text-[#241A14]",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className={[
                    "absolute inset-x-0 top-0 h-[3.5px]",
                    isDone ? "bg-[#4E8B57]" : "bg-[#BD743A]",
                  ].join(" ")}
                />
                <span>{st.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

export function ShiguangEditorBottomFooter({
  currentStepIdx,
  exportBusy,
  canExportZip,
  onPrevStep,
  onNextStep,
  onExportZip,
}: {
  readonly currentStepIdx: number;
  readonly exportBusy: boolean;
  readonly canExportZip: boolean;
  readonly onPrevStep: () => void;
  readonly onNextStep: () => void;
  readonly onExportZip: () => void;
}) {
  return (
    <footer className="flex items-center justify-between gap-4 border-t border-[#E3DBD0] bg-[#FDFBF8] px-6 py-3">
      <button
        type="button"
        disabled={currentStepIdx <= 0}
        onClick={onPrevStep}
        className="h-9 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-4 text-[13.5px] font-medium text-[#4A3A30] hover:border-[#895533] disabled:opacity-40"
      >
        上一步
      </button>

      <span className="text-[13.5px] text-[#6E5E53] truncate">
        {SHIGUANG_WIZARD_STEPS[currentStepIdx]?.footerGuide}
      </span>

      {currentStepIdx < SHIGUANG_WIZARD_STEPS.length - 1 ? (
        <button
          type="button"
          onClick={onNextStep}
          className="h-9 rounded-[6px] bg-[#38261B] px-5 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
        >
          确认本步，下一步
        </button>
      ) : (
        <button
          type="button"
          disabled={exportBusy || !canExportZip}
          onClick={onExportZip}
          className="h-9 rounded-[6px] bg-[#38261B] px-5 text-[13.5px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
        >
          {exportBusy ? "正在导出..." : "质检并导出双图 ZIP"}
        </button>
      )}
    </footer>
  );
}
