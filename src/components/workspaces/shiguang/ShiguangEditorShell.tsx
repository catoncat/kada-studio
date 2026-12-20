"use client";

import React, { useState } from "react";
import { ArrowLeft, BookmarkPlus, ChevronDown, Redo2, Undo2 } from "lucide-react";
import {
  SHIGUANG_WIZARD_STEPS,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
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
  if (navMode === "editor") {
    return null;
  }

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
          {hasActiveOrderPhoto && (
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
  onBackToSamples,
  onOpenProjects,
  onPatchOrder,
  savedRecipes,
  onApplyRecipe,
  onSaveCurrentRecipe,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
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
  readonly onBackToSamples?: () => void;
  readonly onOpenProjects?: () => void;
  readonly onPatchOrder?: (patch: Partial<ShiguangOrderState>) => void;
  readonly savedRecipes?: readonly ShiguangShopRecipe[];
  readonly onApplyRecipe?: (recipe: ShiguangShopRecipe) => void;
  readonly onSaveCurrentRecipe?: () => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
}) {
  const [recipeMenuOpen, setRecipeMenuOpen] = useState(false);

  return (
    <div style={{ colorScheme: "light" }}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3DBD0] bg-[#FDFBF8] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {onBackToSamples && (
            <button
              type="button"
              onClick={onBackToSamples}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>样片库</span>
            </button>
          )}
          {onOpenProjects && (
            <button
              type="button"
              onClick={onOpenProjects}
              className="inline-flex h-8 items-center rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
            >
              我的制作
            </button>
          )}

          <div className="flex items-center gap-2 pl-1">
            <h1
              className="text-[19px] font-semibold text-[#241A14] whitespace-nowrap"
              style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
            >
              时光对望
            </h1>
            <span className="hidden xl:inline-block rounded-[5px] bg-[#F2EAE0] px-2 py-0.5 text-[13px] text-[#6E5644] whitespace-nowrap">
              {order.title}
            </span>
          </div>

          {onPatchOrder && (
            <div className="flex items-center gap-1.5 pl-1">
              <input
                type="text"
                maxLength={24}
                value={order.customerName}
                onChange={(e) => onPatchOrder({ customerName: e.target.value })}
                placeholder="客户姓名"
                aria-label="客户姓名"
                className="h-8 w-[104px] rounded-[6px] border border-[#DDD3C6] bg-[#FFFFFF] px-2.5 text-[13px] text-[#261B14] placeholder:text-[#9D8D7F] focus:border-[#895533] focus:outline-none"
              />
              <input
                type="text"
                maxLength={24}
                value={order.orderNo}
                onChange={(e) => onPatchOrder({ orderNo: e.target.value })}
                placeholder="单号"
                aria-label="订单编号"
                className="h-8 w-[96px] rounded-[6px] border border-[#DDD3C6] bg-[#FFFFFF] px-2.5 text-[13px] tabular-nums text-[#261B14] placeholder:text-[#9D8D7F] focus:border-[#895533] focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(onSaveCurrentRecipe || (savedRecipes && onApplyRecipe)) && (
            <div className="relative flex items-center gap-1">
              {onSaveCurrentRecipe && (
                <button
                  type="button"
                  onClick={onSaveCurrentRecipe}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[#895533]" />
                  <span>存配方</span>
                </button>
              )}
              {savedRecipes && onApplyRecipe && (
                <>
                  <button
                    type="button"
                    disabled={savedRecipes.length === 0}
                    onClick={() => setRecipeMenuOpen((prev) => !prev)}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533] disabled:opacity-45"
                  >
                    <span>套配方{savedRecipes.length > 0 ? `(${savedRecipes.length})` : ""}</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  {recipeMenuOpen && savedRecipes.length > 0 && (
                    <div className="absolute right-0 top-9 z-40 w-60 rounded-[8px] border border-[#DDD3C6] bg-[#FDFBF8] p-1.5 shadow-lg">
                      <div className="px-2 py-1 text-[13px] font-semibold text-[#5E4E42]">
                        选择本店常用配方
                      </div>
                      <div className="max-h-56 overflow-y-auto space-y-1">
                        {savedRecipes.map((rc) => (
                          <button
                            key={rc.id}
                            type="button"
                            onClick={() => {
                              onApplyRecipe(rc);
                              setRecipeMenuOpen(false);
                            }}
                            className="w-full rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-[#2E221B] hover:bg-[#F2E9DD]"
                          >
                            <div className="truncate font-medium">{rc.name}</div>
                            <div className="truncate text-[13px] text-[#7A6859]">
                              墙 {rc.wallStyleId} · 文案 {rc.copyNo}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {(onUndo || onRedo) && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="撤销"
                aria-label="撤销"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] text-[#3A2A1F] hover:border-[#895533] disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="重做"
                aria-label="重做"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] text-[#3A2A1F] hover:border-[#895533] disabled:opacity-40"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenWalls}
            className="h-8 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            切换墙款
          </button>
          <button
            type="button"
            onClick={onOpenSigPresets}
            className="h-8 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            签名选款
          </button>
          <button
            type="button"
            onClick={onNewOrder}
            className="h-8 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            新订单
          </button>
          <button
            type="button"
            onClick={onSaveNow}
            className="h-8 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            立即保存
          </button>
          <button
            type="button"
            onClick={onOpenPrompts}
            className="h-8 rounded-[6px] bg-[#38261B] px-3.5 text-[13px] font-semibold text-[#FDFBF8] shadow-sm hover:bg-[#4B3426]"
          >
            本单提示词
          </button>
        </div>
      </header>

      <div className="border-b border-[#E5DDD2] bg-[#FAF7F2] px-4 py-1.5 space-y-1.5">
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <div className="flex items-center gap-3">
            <span className="font-semibold tabular-nums text-[#2E221B]">
              本单进度　{completedCount}/6 步已完成
            </span>
            <span className="text-[#78685B]">已自动保存</span>
          </div>
          {missingSummaryItems.length > 0 && (
            <span className="truncate text-[#9E4620]">
              当前缺：{missingSummaryItems.slice(0, 2).join(" · ")}
            </span>
          )}
        </div>

        <div className="grid grid-cols-6 gap-1.5">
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
                  "relative overflow-hidden rounded-[6px] border px-2 py-1.5 text-center text-[13px] font-medium transition-colors",
                  isActive
                    ? "border-[#895533] bg-[#FDFBF8] text-[#241A14]"
                    : "border-[#E2D9CE] bg-[#FDFBF8]/70 text-[#6B5B50] hover:bg-[#FDFBF8] hover:text-[#241A14]",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className={[
                    "absolute inset-x-0 top-0 h-[3px]",
                    isDone ? "bg-[#4E8B57]" : "bg-[#BD743A]",
                  ].join(" ")}
                />
                <span>{st.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ShiguangEditorBottomFooter({
  currentStepIdx,
  exportBusy,
  canExportZip,
  onPrevStep,
  onNextStep,
  onExportZip,
  onNextCustomerWithRecipe,
}: {
  readonly currentStepIdx: number;
  readonly exportBusy: boolean;
  readonly canExportZip: boolean;
  readonly onPrevStep: () => void;
  readonly onNextStep: () => void;
  readonly onExportZip: () => void;
  readonly onNextCustomerWithRecipe?: () => void;
}) {
  const isLastStep = currentStepIdx >= SHIGUANG_WIZARD_STEPS.length - 1;

  return (
    <footer
      style={{ colorScheme: "light" }}
      className="flex items-center justify-between gap-3 border-t border-[#E3DBD0] bg-[#FDFBF8] px-4 py-2.5"
    >
      <button
        type="button"
        disabled={currentStepIdx <= 0}
        onClick={onPrevStep}
        className="h-9 shrink-0 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-4 text-[13px] font-medium text-[#4A3A30] hover:border-[#895533] disabled:opacity-40"
      >
        上一步
      </button>

      <span className="min-w-0 flex-1 truncate text-center text-[13px] text-[#6E5E53]">
        {SHIGUANG_WIZARD_STEPS[currentStepIdx]?.footerGuide}
      </span>

      <div className="flex shrink-0 items-center gap-2">
        {isLastStep && onNextCustomerWithRecipe && (
          <button
            type="button"
            onClick={onNextCustomerWithRecipe}
            className="h-9 rounded-[6px] border border-[#B89B7E] bg-[#F7EFE5] px-3.5 text-[13px] font-medium text-[#6B4226] hover:bg-[#EFE2D2]"
          >
            保留配方 · 下一单
          </button>
        )}

        {!isLastStep ? (
          <button
            type="button"
            onClick={onNextStep}
            className="h-9 rounded-[6px] bg-[#38261B] px-5 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426]"
          >
            确认本步，下一步
          </button>
        ) : (
          <button
            type="button"
            disabled={exportBusy || !canExportZip}
            onClick={onExportZip}
            className="h-9 rounded-[6px] bg-[#38261B] px-5 text-[13px] font-medium text-[#FDFBF8] hover:bg-[#4B3426] disabled:opacity-45"
          >
            {exportBusy ? "正在导出..." : "一键导出双图 ZIP"}
          </button>
        )}
      </div>
    </footer>
  );
}
