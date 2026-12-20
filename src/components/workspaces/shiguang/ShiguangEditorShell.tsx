"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronDown, FileText, BookmarkPlus, Redo2, Undo2 } from "lucide-react";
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
  if (navMode === "editor") return null;

  return (
    <aside
      style={{ colorScheme: "light" }}
      className="flex w-[186px] shrink-0 flex-col justify-between bg-[#281E17] px-3.5 py-5 text-[#EFE8DE]"
    >
      <div className="space-y-6">
        <div className="px-2 space-y-1">
          <div
            className="text-[22px] font-semibold tracking-wide text-[#FAF5EE]"
            style={{ fontFamily: '"Songti SC", "STSong", "Noto Serif CJK SC", serif' }}
          >
            时光对望
          </div>
          <div className="text-[13px] text-[#B7A695]">样片选款与制作</div>
        </div>

        <nav className="space-y-2" aria-label="时光对望导航">
          <button
            type="button"
            onClick={() => onSelectNav("samples")}
            className={[
              "w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[14px] font-medium transition-colors",
              navMode === "samples"
                ? "border-[#9C724D] bg-[#36281F] text-[#FFFDF9]"
                : "border-[#433329] bg-transparent text-[#D6C8B8] hover:border-[#6A513E] hover:text-[#FFFDF9]",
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
                ? "border-[#9C724D] bg-[#36281F] text-[#FFFDF9]"
                : "border-[#433329] bg-transparent text-[#D6C8B8] hover:border-[#6A513E] hover:text-[#FFFDF9]",
            ].join(" ")}
          >
            <span>我的制作</span>
            {projectsCount > 0 && (
              <span className="rounded-full bg-[#47362B] px-2 py-0.5 text-[13px] tabular-nums text-[#E5D7C7]">
                {projectsCount}
              </span>
            )}
          </button>

          {hasActiveOrderPhoto && (
            <button
              type="button"
              onClick={() => onSelectNav("editor")}
              className="w-full rounded-[7px] border border-[#6E5038] bg-[#3E2C20] px-3.5 py-2.5 text-left text-[14px] font-medium text-[#F5DFC6] hover:bg-[#4C3627]"
            >
              返回当前制作
            </button>
          )}
        </nav>
      </div>
    </aside>
  );
}

export function ShiguangEditorTopChrome({
  order,
  stepId,
  projectsCount = 0,
  onSelectStep,
  onNewOrder,
  onOpenPrompts,
  onBackToSamples,
  onOpenProjects,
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
  readonly projectsCount?: number;
  readonly onSelectStep: (step: ShiguangWizardStepId) => void;
  readonly onNewOrder: () => void;
  readonly onOpenPrompts: () => void;
  readonly onBackToSamples?: () => void;
  readonly onOpenProjects?: () => void;
  readonly savedRecipes?: readonly ShiguangShopRecipe[];
  readonly onApplyRecipe?: (recipe: ShiguangShopRecipe) => void;
  readonly onSaveCurrentRecipe?: () => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [menuOpen]);

  return (
    <header
      style={{ colorScheme: "light" }}
      className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#E3DBD0] bg-[#FDFBF8] px-4"
    >
      <div className="flex items-center gap-2 min-w-0">
        {onBackToSamples && (
          <button
            type="button"
            onClick={onBackToSamples}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-[13px] font-medium text-[#4A3A30] hover:bg-[#F2ECE3] hover:text-[#241A14]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>样片库</span>
          </button>
        )}
        {onOpenProjects && projectsCount > 0 && (
          <button
            type="button"
            onClick={onOpenProjects}
            className="hidden sm:inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-[13px] text-[#6A5A4E] hover:bg-[#F2ECE3] hover:text-[#241A14]"
          >
            <span>我的制作</span>
            <span className="tabular-nums text-[#8E7D70]">({projectsCount})</span>
          </button>
        )}
        <span aria-hidden="true" className="hidden md:inline-block h-3.5 w-[1px] bg-[#E2D9CE]" />
        <span className="hidden md:inline-block truncate text-[13.5px] font-medium text-[#2E221B]">
          {order.title}
        </span>
      </div>

      <nav aria-label="制作步骤" className="flex items-center gap-1">
        {SHIGUANG_WIZARD_STEPS.map((st) => {
          const isActive = st.id === stepId;
          const isDone =
            (st.id === "photo" && Boolean(order.mainPhotoUrl)) ||
            (st.id === "wall-copy" && Boolean(order.mainPhotoUrl)) ||
            (st.id === "figure" &&
              Boolean(order.mainPhotoUrl) &&
              (order.figureSource === "none" || Boolean(order.cutoutDataUrl))) ||
            (st.id === "gaze-shadow" &&
              Boolean(order.mainPhotoUrl) &&
              (order.figureSource === "none" || Boolean(order.eyesIn))) ||
            (st.id === "signature-mount" &&
              Boolean(order.mainPhotoUrl) &&
              (order.signature.kind !== "font" || Boolean(order.signature.text.trim())));

          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onSelectStep(st.id)}
              className={[
                "inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors",
                isActive
                  ? "bg-[#38261B] text-[#FDFBF8]"
                  : "text-[#6A5A4E] hover:bg-[#F2ECE3] hover:text-[#241A14]",
              ].join(" ")}
            >
              {isDone && !isActive ? (
                <Check className="h-3.5 w-3.5 text-[#4E8B57]" />
              ) : (
                <span
                  className={[
                    "tabular-nums text-[13px]",
                    isActive ? "text-[#E8D5BE]" : "text-[#9A897B]",
                  ].join(" ")}
                >
                  {st.index}
                </span>
              )}
              <span>{st.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-1">
        {(onUndo || onRedo) && (
          <div className="flex items-center gap-0.5 mr-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="撤销 (⌘Z)"
              aria-label="撤销"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#5C4B3F] hover:bg-[#F2ECE3] disabled:opacity-30"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="重做"
              aria-label="重做"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#5C4B3F] hover:bg-[#F2ECE3] disabled:opacity-30"
            >
              <Redo2 className="h-4 w-4" />
            </button>
          </div>
        )}

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[#DDD3C6] bg-[#FAF7F2] px-2.5 text-[13px] font-medium text-[#3A2A1F] hover:border-[#895533]"
          >
            <span>配方与工具</span>
            <ChevronDown className="h-3.5 w-3.5 text-[#7A685B]" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-9 z-40 w-60 rounded-[8px] border border-[#DDD3C6] bg-[#FDFBF8] p-1.5 shadow-xl space-y-1">
              {onSaveCurrentRecipe && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveCurrentRecipe();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium text-[#2E221B] hover:bg-[#F2E9DD]"
                >
                  <BookmarkPlus className="h-4 w-4 text-[#895533]" />
                  <span>保存当前为门店配方</span>
                </button>
              )}

              {savedRecipes && savedRecipes.length > 0 && onApplyRecipe && (
                <div className="border-t border-[#ECE4DA] pt-1">
                  <div className="px-2.5 py-1 text-[13px] text-[#8A796B]">套用常用配方</div>
                  <div className="max-h-44 overflow-y-auto space-y-0.5">
                    {savedRecipes.map((rc) => (
                      <button
                        key={rc.id}
                        type="button"
                        onClick={() => {
                          onApplyRecipe(rc);
                          setMenuOpen(false);
                        }}
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-[#2E221B] hover:bg-[#F2E9DD]"
                      >
                        <div className="truncate font-medium">{rc.name}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-[#ECE4DA] pt-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onOpenPrompts();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[#4A3A30] hover:bg-[#F2E9DD]"
                >
                  <FileText className="h-4 w-4 text-[#7A685B]" />
                  <span>查看外部 AI 提示词</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onNewOrder}
          className="h-8 rounded-[6px] px-2.5 text-[13px] font-medium text-[#5C4B3F] hover:bg-[#F2ECE3] hover:text-[#241A14]"
        >
          新单
        </button>
      </div>
    </header>
  );
}
