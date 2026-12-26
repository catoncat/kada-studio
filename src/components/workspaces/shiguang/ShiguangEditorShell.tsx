"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  FileText,
  Moon,
  Redo2,
  Sun,
  Tag,
  Undo2,
} from "lucide-react";
import {
  SHIGUANG_AUTO_TABS,
  SHIGUANG_WIZARD_STEPS,
  type ShiguangOrderState,
  type ShiguangShopRecipe,
  type ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ShiguangUiTheme } from "./useShiguangTheme";

export type ShiguangNavMode = "start" | "samples" | "projects" | "walls" | "editor";

export function ShiguangLeftNavRail({
  navMode,
  projectsCount,
  hasActiveOrderPhoto,
  onSelectNav,
  uiTheme = "dark",
  onSetUiTheme,
}: {
  readonly navMode: ShiguangNavMode;
  readonly projectsCount: number;
  readonly hasActiveOrderPhoto: boolean;
  readonly onSelectNav: (mode: ShiguangNavMode) => void;
  readonly uiTheme?: ShiguangUiTheme;
  readonly onSetUiTheme?: (next: ShiguangUiTheme) => void;
}) {
  if (navMode === "editor") return null;

  return (
    <aside className="flex w-[186px] shrink-0 flex-col justify-between border-r border-[var(--sg-rail-border)] bg-[var(--sg-rail-bg)] px-3.5 py-5 text-[var(--sg-rail-item-text)]">
      <div className="space-y-6">
        <div className="px-2 space-y-1">
          <div
            className="text-[20px] font-semibold tracking-wide text-[var(--sg-rail-title)]"
            style={{ fontFamily: "var(--sg-font-display)" }}
          >
            时光对望
          </div>
          <div className="text-[12.5px] text-[var(--sg-rail-muted)]">样片选款与制作</div>
        </div>

        <nav className="space-y-2" aria-label="时光对望导航">
          <button
            type="button"
            onClick={() => onSelectNav("start")}
            className={[
              "w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors",
              navMode === "start"
                ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
                : "border-[var(--sg-rail-item-border)] bg-transparent text-[var(--sg-rail-item-text)] hover:border-[var(--sg-rail-item-hover-border)] hover:text-[var(--sg-rail-active-text)]",
            ].join(" ")}
          >
            自动出片
          </button>

          <button
            type="button"
            onClick={() => onSelectNav("samples")}
            className={[
              "w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors",
              navMode === "samples"
                ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
                : "border-[var(--sg-rail-item-border)] bg-transparent text-[var(--sg-rail-item-text)] hover:border-[var(--sg-rail-item-hover-border)] hover:text-[var(--sg-rail-active-text)]",
            ].join(" ")}
          >
            手动制作
          </button>

          <button
            type="button"
            onClick={() => onSelectNav("projects")}
            className={[
              "flex w-full items-center justify-between rounded-[7px] border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors",
              navMode === "projects"
                ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
                : "border-[var(--sg-rail-item-border)] bg-transparent text-[var(--sg-rail-item-text)] hover:border-[var(--sg-rail-item-hover-border)] hover:text-[var(--sg-rail-active-text)]",
            ].join(" ")}
          >
            <span>我的制作</span>
            {projectsCount > 0 && (
              <span className="rounded-full bg-[var(--sg-rail-badge-bg)] px-2 py-0.5 text-[12px] tabular-nums text-[var(--sg-rail-badge-text)]">
                {projectsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectNav("walls")}
            className={[
              "w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors",
              navMode === "walls"
                ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
                : "border-[var(--sg-rail-item-border)] bg-transparent text-[var(--sg-rail-item-text)] hover:border-[var(--sg-rail-item-hover-border)] hover:text-[var(--sg-rail-active-text)]",
            ].join(" ")}
          >
            墙模板
          </button>

          {hasActiveOrderPhoto && (
            <button
              type="button"
              onClick={() => onSelectNav("editor")}
              className="w-full rounded-[7px] border border-[var(--sg-rail-return-border)] bg-[var(--sg-rail-return-bg)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[var(--sg-rail-return-text)] transition-opacity hover:opacity-90"
            >
              返回当前制作
            </button>
          )}
        </nav>
      </div>

      {onSetUiTheme && (
        <div className="space-y-1.5 border-t border-[var(--sg-rail-border)] pt-3.5">
          <div className="px-1 text-[11.5px] text-[var(--sg-rail-muted)]">界面外观</div>
          <div
            role="group"
            aria-label="界面外观切换"
            className="grid grid-cols-2 gap-1 rounded-[7px] border border-[var(--sg-rail-item-border)] bg-black/20 p-1"
          >
            <button
              type="button"
              aria-pressed={uiTheme === "dark"}
              onClick={() => onSetUiTheme("dark")}
              className={[
                "inline-flex items-center justify-center gap-1 rounded-[5px] py-1.5 text-[12px] font-medium transition-colors",
                uiTheme === "dark"
                  ? "bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)] border border-[var(--sg-rail-active-border)]"
                  : "border border-transparent text-[var(--sg-rail-muted)] hover:text-[var(--sg-rail-active-text)]",
              ].join(" ")}
            >
              <Moon className="h-3 w-3" />
              <span>暗房</span>
            </button>
            <button
              type="button"
              aria-pressed={uiTheme === "light"}
              onClick={() => onSetUiTheme("light")}
              className={[
                "inline-flex items-center justify-center gap-1 rounded-[5px] py-1.5 text-[12px] font-medium transition-colors",
                uiTheme === "light"
                  ? "bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)] border border-[var(--sg-rail-active-border)]"
                  : "border border-transparent text-[var(--sg-rail-muted)] hover:text-[var(--sg-rail-active-text)]",
              ].join(" ")}
            >
              <Sun className="h-3 w-3" />
              <span>亮色</span>
            </button>
          </div>
        </div>
      )}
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
  onUpdateOrderNo,
  savedRecipes,
  onApplyRecipe,
  onSaveCurrentRecipe,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  uiTheme = "dark",
  onToggleUiTheme,
}: {
  readonly order: ShiguangOrderState;
  readonly stepId: ShiguangWizardStepId;
  readonly projectsCount?: number;
  readonly onSelectStep: (step: ShiguangWizardStepId) => void;
  readonly onNewOrder: () => void;
  readonly onOpenPrompts: () => void;
  readonly onBackToSamples?: () => void;
  readonly onOpenProjects?: () => void;
  readonly onUpdateOrderNo?: (orderNo: string) => void;
  readonly savedRecipes?: readonly ShiguangShopRecipe[];
  readonly onApplyRecipe?: (recipe: ShiguangShopRecipe) => void;
  readonly onSaveCurrentRecipe?: () => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly uiTheme?: ShiguangUiTheme;
  readonly onToggleUiTheme?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingOrderNo, setEditingOrderNo] = useState(false);
  const [orderNoDraft, setOrderNoDraft] = useState("");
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
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--sg-border)] bg-[var(--sg-bg-topbar)] px-4 text-[var(--sg-text)]">
      <div className="flex items-center gap-2 min-w-0">
        {onBackToSamples && (
          <button
            type="button"
            onClick={onBackToSamples}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{order.auto ? "自动出片" : "样片库"}</span>
          </button>
        )}
        {onOpenProjects && projectsCount > 0 && (
          <button
            type="button"
            onClick={onOpenProjects}
            className="hidden sm:inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-[13px] text-[var(--sg-text-muted)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <span>我的制作</span>
            <span className="tabular-nums">({projectsCount})</span>
          </button>
        )}
        <span aria-hidden="true" className="hidden md:inline-block h-3.5 w-[1px] bg-[var(--sg-border-strong)]" />
        <span className="hidden md:inline-block truncate text-[13.5px] font-medium text-[var(--sg-text)]">
          {order.title}
        </span>
        {onUpdateOrderNo && (
          editingOrderNo ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onUpdateOrderNo(orderNoDraft.trim());
                setEditingOrderNo(false);
              }}
              className="hidden sm:inline-flex items-center"
            >
              <input
                type="text"
                value={orderNoDraft}
                maxLength={40}
                autoFocus
                onChange={(e) => setOrderNoDraft(e.target.value)}
                onBlur={() => {
                  onUpdateOrderNo(orderNoDraft.trim());
                  setEditingOrderNo(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingOrderNo(false);
                  }
                }}
                placeholder="顾客编号 / 单号"
                aria-label="编辑当前顾客编号"
                className="h-7 w-32 rounded-[5px] border border-[var(--sg-accent)] bg-[var(--sg-bg-input)] px-2 text-[12px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setOrderNoDraft(order.orderNo);
                setEditingOrderNo(true);
              }}
              title="点击设置或修改顾客编号"
              className={[
                "hidden sm:inline-flex h-6 max-w-[140px] items-center gap-1 rounded-[4px] px-2 text-[12px] font-medium transition-colors",
                order.orderNo.trim()
                  ? "border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)]"
                  : "border border-dashed border-[var(--sg-border-strong)] text-[var(--sg-text-muted)] hover:border-[var(--sg-accent)] hover:text-[var(--sg-accent-text)]",
              ].join(" ")}
            >
              <Tag className="h-3 w-3 shrink-0" />
              <span className="truncate">{order.orderNo.trim() || "填编号"}</span>
            </button>
          )
        )}
      </div>

      <nav aria-label={order.auto ? "成片与调整" : "制作步骤"} className="flex items-center gap-1">
        {order.auto && SHIGUANG_AUTO_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={tab.id === stepId}
            onClick={() => onSelectStep(tab.id)}
            className={[
              "inline-flex h-8 items-center rounded-[6px] border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors",
              tab.id === stepId
                ? "border-[var(--sg-step-active-border)] bg-[var(--sg-step-active-bg)] text-[var(--sg-step-active-fg)]"
                : "border-transparent text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]",
            ].join(" ")}
          >
            {tab.shortLabel}
          </button>
        ))}
        {!order.auto && SHIGUANG_WIZARD_STEPS.map((st) => {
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
                "inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors",
                isActive
                  ? "border-[var(--sg-step-active-border)] bg-[var(--sg-step-active-bg)] text-[var(--sg-step-active-fg)]"
                  : "border-transparent text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]",
              ].join(" ")}
            >
              {isDone && !isActive ? (
                <Check className="h-3.5 w-3.5 text-[var(--sg-ok)]" />
              ) : (
                <span
                  className={[
                    "tabular-nums text-[12.5px]",
                    isActive ? "text-[var(--sg-step-active-num)]" : "text-[var(--sg-text-muted)]",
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
          <div className="flex items-center gap-0.5 mr-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="撤销 (⌘Z)"
              aria-label="撤销"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-30"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="重做"
              aria-label="重做"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-30"
            >
              <Redo2 className="h-4 w-4" />
            </button>
          </div>
        )}

        {onToggleUiTheme && (
          <button
            type="button"
            onClick={onToggleUiTheme}
            title={uiTheme === "dark" ? "切换为亮色画廊外观" : "切换为卡达暗房外观"}
            aria-label={uiTheme === "dark" ? "切换为亮色外观" : "切换为暗色外观"}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
          >
            {uiTheme === "dark" ? (
              <>
                <Sun className="h-3.5 w-3.5 text-[var(--sg-accent)]" />
                <span>亮色</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[var(--sg-accent)]" />
                <span>暗房</span>
              </>
            )}
          </button>
        )}

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-2.5 text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)]"
          >
            <span>配方与工具</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--sg-text-muted)]" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-9 z-40 w-60 rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-popover)] p-1.5 shadow-xl space-y-1">
              {onSaveCurrentRecipe && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveCurrentRecipe();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium text-[var(--sg-text)] hover:bg-[var(--sg-bg-hover)]"
                >
                  <BookmarkPlus className="h-4 w-4 text-[var(--sg-accent)]" />
                  <span>保存当前为门店配方</span>
                </button>
              )}

              {savedRecipes && savedRecipes.length > 0 && onApplyRecipe && (
                <div className="border-t border-[var(--sg-border-subtle)] pt-1">
                  <div className="px-2.5 py-1 text-[12px] text-[var(--sg-text-muted)]">套用常用配方</div>
                  <div className="max-h-44 overflow-y-auto space-y-0.5">
                    {savedRecipes.map((rc) => (
                      <button
                        key={rc.id}
                        type="button"
                        onClick={() => {
                          onApplyRecipe(rc);
                          setMenuOpen(false);
                        }}
                        className="w-full rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-[var(--sg-text)] hover:bg-[var(--sg-bg-hover)]"
                      >
                        <div className="truncate font-medium">{rc.name}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-[var(--sg-border-subtle)] pt-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onOpenPrompts();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
                >
                  <FileText className="h-4 w-4 text-[var(--sg-text-muted)]" />
                  <span>查看外部 AI 提示词</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onNewOrder}
          className="h-8 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
        >
          新单
        </button>
      </div>
    </header>
  );
}
