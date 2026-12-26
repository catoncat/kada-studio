"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookmarkPlus, Check, ChevronDown, FileText, LayoutGrid, Moon, Redo2, Sun, Tag, Undo2 } from "lucide-react";
import type { ShiguangOrderState, ShiguangShopRecipe, ShiguangWizardStepId } from "@/data/shiguang-catalog";
import type { ShiguangNextOrderMode, ShiguangWorkbenchPanel } from "./ShiguangStepControlsTypes";
import type { ShiguangUiTheme } from "./useShiguangTheme";

export type ShiguangNavMode = "start" | "samples" | "projects" | "walls" | "editor";

export interface ShiguangQueueSummary {
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly attentionCount: number;
  readonly onClick: () => void;
}

const NEXT_ORDER_OPTIONS: readonly { readonly mode: ShiguangNextOrderMode; readonly label: string; readonly desc: string }[] = [
  { mode: "same-customer", label: "同顾客再做一款", desc: "保留客片与顾客信息，重选款式" },
  { mode: "next-customer-keep-layout", label: "保留版式 · 换下一位顾客", desc: "保留墙/文案/画框版式，清空原片与姓名" },
  { mode: "fresh-new", label: "完全新建一单", desc: "清空全部内容，重新开始制作" },
];

const iconBtn = "inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)] disabled:opacity-30";

export function ShiguangLeftNavRail({
  navMode, projectsCount, hasActiveOrderPhoto, onSelectNav, uiTheme = "dark", onSetUiTheme,
}: {
  readonly navMode: ShiguangNavMode;
  readonly projectsCount: number;
  readonly hasActiveOrderPhoto: boolean;
  readonly onSelectNav: (mode: ShiguangNavMode) => void;
  readonly uiTheme?: ShiguangUiTheme;
  readonly onSetUiTheme?: (next: ShiguangUiTheme) => void;
}) {
  if (navMode === "editor") return null;

  const isCreateActive = navMode === "start" || navMode === "samples";
const navBtnCls = (active: boolean) =>
  `w-full rounded-[7px] border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors ${
    active ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
      : "border-[var(--sg-rail-item-border)] bg-transparent text-[var(--sg-rail-item-text)] hover:border-[var(--sg-rail-item-hover-border)] hover:text-[var(--sg-rail-active-text)]"
  }`;
const mobilePillCls = (active: boolean) =>
  `inline-flex shrink-0 items-center gap-1 rounded-[6px] border px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors ${
    active ? "border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
      : "border-transparent text-[var(--sg-rail-item-text)] hover:text-[var(--sg-rail-active-text)]"
  }`;

  return (
    <>
      <nav
        aria-label="时光对望移动导航"
        className="flex md:hidden w-full shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--sg-rail-border)] bg-[var(--sg-rail-bg)] px-3 py-2 text-[var(--sg-rail-item-text)]"
      >
        <span className="mr-1 shrink-0 text-[15px] font-semibold tracking-wide text-[var(--sg-rail-title)]" style={{ fontFamily: "var(--sg-font-display)" }}>
          时光对望
        </span>
        <button type="button" onClick={() => onSelectNav("start")} className={mobilePillCls(isCreateActive)}>新建出片</button>
        <button type="button" onClick={() => onSelectNav("projects")} className={mobilePillCls(navMode === "projects")}>
          <span>我的制作</span>
          {projectsCount > 0 && <span className="rounded-full bg-[var(--sg-rail-badge-bg)] px-1.5 text-[11px] tabular-nums text-[var(--sg-rail-badge-text)]">{projectsCount}</span>}
        </button>
        {hasActiveOrderPhoto && (
          <button type="button" onClick={() => onSelectNav("editor")} className="inline-flex shrink-0 items-center rounded-[6px] border border-[var(--sg-rail-return-border)] bg-[var(--sg-rail-return-bg)] px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--sg-rail-return-text)]">返回制作</button>
        )}
        <button type="button" onClick={() => onSelectNav("walls")} className={`${mobilePillCls(navMode === "walls")} ml-auto`}>墙模板</button>
      </nav>

      <aside className="hidden md:flex md:w-[186px] shrink-0 flex-col justify-between border-r border-[var(--sg-rail-border)] bg-[var(--sg-rail-bg)] px-3.5 py-5 text-[var(--sg-rail-item-text)]">
        <div className="space-y-6">
          <div className="px-2 space-y-1">
            <div className="text-[20px] font-semibold tracking-wide text-[var(--sg-rail-title)]" style={{ fontFamily: "var(--sg-font-display)" }}>
              时光对望
            </div>
            <div className="text-[12.5px] text-[var(--sg-rail-muted)]">样片选款与制作</div>
          </div>

          <nav className="space-y-2" aria-label="时光对望导航">
            <button type="button" onClick={() => onSelectNav("start")} className={navBtnCls(isCreateActive)}>新建出片</button>
            <button type="button" onClick={() => onSelectNav("projects")} className={`flex items-center justify-between gap-1.5 ${navBtnCls(navMode === "projects")}`}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">我的制作</span>
                <span className="shrink-0 rounded-[4px] border border-[var(--sg-rail-item-border)] px-1 py-0.5 text-[10px] leading-none text-[var(--sg-rail-muted)]">本机</span>
              </span>
              {projectsCount > 0 && <span className="shrink-0 rounded-full bg-[var(--sg-rail-badge-bg)] px-2 py-0.5 text-[12px] tabular-nums text-[var(--sg-rail-badge-text)]">{projectsCount}</span>}
            </button>
            {hasActiveOrderPhoto && (
              <button type="button" onClick={() => onSelectNav("editor")} className="w-full rounded-[7px] border border-[var(--sg-rail-return-border)] bg-[var(--sg-rail-return-bg)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[var(--sg-rail-return-text)] transition-opacity hover:opacity-90">返回当前制作</button>
            )}
          </nav>
        </div>

        <div className="space-y-3 border-t border-[var(--sg-rail-border)] pt-3">
          <button
            type="button"
            onClick={() => onSelectNav("walls")}
            className={`flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
              navMode === "walls"
                ? "bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]"
                : "text-[var(--sg-rail-muted)] hover:text-[var(--sg-rail-active-text)]"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
            <span>墙模板</span>
          </button>

          {onSetUiTheme && (
            <div className="space-y-1.5">
              <div className="px-1 text-[11.5px] text-[var(--sg-rail-muted)]">界面外观</div>
              <div role="group" aria-label="界面外观切换" className="grid grid-cols-2 gap-1 rounded-[7px] border border-[var(--sg-rail-item-border)] bg-black/20 p-1">
                {(["dark", "light"] as const).map((theme) => (
                  <button key={theme} type="button" aria-pressed={uiTheme === theme} onClick={() => onSetUiTheme(theme)}
                    className={`inline-flex items-center justify-center gap-1 rounded-[5px] py-1.5 text-[12px] font-medium transition-colors ${
                      uiTheme === theme ? "border border-[var(--sg-rail-active-border)] bg-[var(--sg-rail-active-bg)] text-[var(--sg-rail-active-text)]" : "border border-transparent text-[var(--sg-rail-muted)] hover:text-[var(--sg-rail-active-text)]"
                    }`}
                  >
                    {theme === "dark" ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
                    <span>{theme === "dark" ? "暗房" : "亮色"}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

export function ShiguangEditorTopChrome({
  order, stepId, panel, onSelectPanel, projectsCount = 0, onSelectStep, onNewOrder,
  onSameCustomerAnotherStyle, onNextCustomerKeepLayout, onFreshNewOrder,
  lastNextOrderMode, onSelectNextOrderMode, queueSummary, onOpenPrompts,
  onBackToSamples, onOpenProjects, onUpdateOrderNo, savedRecipes, onApplyRecipe,
  onSaveCurrentRecipe, canUndo, canRedo, onUndo, onRedo, uiTheme = "dark", onToggleUiTheme,
}: {
  readonly order: ShiguangOrderState;
  readonly stepId: ShiguangWizardStepId;
  readonly panel?: ShiguangWorkbenchPanel;
  readonly onSelectPanel?: (panel: ShiguangWorkbenchPanel) => void;
  readonly projectsCount?: number;
  readonly onSelectStep: (step: ShiguangWizardStepId) => void;
  readonly onNewOrder: () => void;
  readonly onSameCustomerAnotherStyle?: () => void;
  readonly onNextCustomerKeepLayout?: () => void;
  readonly onFreshNewOrder?: () => void;
  readonly lastNextOrderMode?: ShiguangNextOrderMode;
  readonly onSelectNextOrderMode?: (mode: ShiguangNextOrderMode) => void;
  readonly queueSummary?: ShiguangQueueSummary;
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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [nextMenuOpen, setNextMenuOpen] = useState(false);
  const [localNextMode, setLocalNextMode] = useState<ShiguangNextOrderMode>("fresh-new");
  const [editingOrderNo, setEditingOrderNo] = useState(false);
  const [orderNoDraft, setOrderNoDraft] = useState("");
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const nextMenuRef = useRef<HTMLDivElement | null>(null);

  const activePanel: ShiguangWorkbenchPanel = panel ?? (stepId === "result" ? "result" : "refine");
  const activeNextMode = lastNextOrderMode ?? localNextMode;
  const activeNextMeta = NEXT_ORDER_OPTIONS.find((opt) => opt.mode === activeNextMode) ?? NEXT_ORDER_OPTIONS[2];

  useEffect(() => {
    if (!toolsOpen && !nextMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (toolsOpen && toolsRef.current && !toolsRef.current.contains(target)) setToolsOpen(false);
      if (nextMenuOpen && nextMenuRef.current && !nextMenuRef.current.contains(target)) setNextMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") { setToolsOpen(false); setNextMenuOpen(false); } };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("mousedown", onDocDown); document.removeEventListener("keydown", onKeyDown); };
  }, [nextMenuOpen, toolsOpen]);

  const handleSelectPanel = (next: ShiguangWorkbenchPanel) => {
    if (onSelectPanel) { onSelectPanel(next); return; }
    onSelectStep(next === "result" ? "result" : stepId === "result" || stepId === "export" ? "photo" : stepId);
  };

  const runNextOrder = (mode: ShiguangNextOrderMode) => {
    setLocalNextMode(mode);
    onSelectNextOrderMode?.(mode);
    setNextMenuOpen(false);
    if (mode === "same-customer") (onSameCustomerAnotherStyle ?? onNewOrder)();
    else if (mode === "next-customer-keep-layout") (onNextCustomerKeepLayout ?? onNewOrder)();
    else (onFreshNewOrder ?? onNewOrder)();
  };

  const queueText = queueSummary
    ? [
        queueSummary.activeCount > 0 && `${queueSummary.activeCount} 生成中`,
        queueSummary.queuedCount > 0 && `${queueSummary.queuedCount} 排队`,
        queueSummary.attentionCount > 0 && `${queueSummary.attentionCount} 待核对`,
      ].filter(Boolean).join(" · ")
    : "";

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--sg-border)] bg-[var(--sg-bg-topbar)] px-2.5 sm:px-4 text-[var(--sg-text)]">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        {onBackToSamples && (
          <button
            type="button"
            onClick={onBackToSamples}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[13px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">新建出片</span>
          </button>
        )}
        {onOpenProjects && projectsCount > 0 && (
          <button
            type="button"
            onClick={onOpenProjects}
            className="hidden md:inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--sg-text-muted)] transition-colors hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <span>我的制作</span>
            <span className="tabular-nums">({projectsCount})</span>
          </button>
        )}
        <span aria-hidden="true" className="hidden lg:inline-block h-3.5 w-[1px] bg-[var(--sg-border-strong)]" />
        <span className="hidden lg:inline-block max-w-[160px] truncate text-[13.5px] font-medium text-[var(--sg-text)]">{order.title}</span>
        {onUpdateOrderNo && (editingOrderNo ? (
          <form onSubmit={(e) => { e.preventDefault(); onUpdateOrderNo(orderNoDraft.trim()); setEditingOrderNo(false); }} className="hidden sm:inline-flex items-center">
            <input
              type="text"
              value={orderNoDraft}
              maxLength={40}
              autoFocus
              onChange={(e) => setOrderNoDraft(e.target.value)}
              onBlur={() => { onUpdateOrderNo(orderNoDraft.trim()); setEditingOrderNo(false); }}
              onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEditingOrderNo(false); } }}
              placeholder="顾客编号 / 单号"
              aria-label="编辑当前顾客编号"
              className="h-7 w-28 sm:w-32 rounded-[5px] border border-[var(--sg-accent)] bg-[var(--sg-bg-input)] px-2 text-[12px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => { setOrderNoDraft(order.orderNo); setEditingOrderNo(true); }}
            title="点击设置或修改顾客编号"
            className={`hidden sm:inline-flex h-6 max-w-[132px] items-center gap-1 rounded-[4px] px-2 text-[12px] font-medium transition-colors ${
              order.orderNo.trim()
                ? "border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)]"
                : "border border-dashed border-[var(--sg-border-strong)] text-[var(--sg-text-muted)] hover:border-[var(--sg-accent)] hover:text-[var(--sg-accent-text)]"
            }`}
          >
            <Tag className="h-3 w-3 shrink-0" />
            <span className="truncate">{order.orderNo.trim() || "填编号"}</span>
          </button>
        ))}
      </div>

      <nav aria-label="工作台视图切换" className="inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-0.5">
        {(["result", "refine"] as const).map((tab) => {
          const active = activePanel === tab;
          return (
            <button
              key={tab}
              type="button"
              aria-pressed={active}
              onClick={() => handleSelectPanel(tab)}
              className={`inline-flex h-7 items-center rounded-[5px] border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors ${
                active
                  ? "border-[var(--sg-step-active-border)] bg-[var(--sg-step-active-bg)] text-[var(--sg-step-active-fg)]"
                  : "border-transparent text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
              }`}
            >
              {tab === "result" ? "成片" : "精修"}
            </button>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-1">
        {queueSummary && queueText && (
          <button
            type="button"
            onClick={queueSummary.onClick}
            className={`hidden sm:inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
              queueSummary.attentionCount > 0
                ? "border-[var(--sg-warn-border)] bg-[var(--sg-warn-bg)] text-[var(--sg-warn-text)]"
                : "border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] text-[var(--sg-accent-text)] hover:bg-[var(--sg-accent-soft-hover)]"
            }`}
          >
            {queueText}
          </button>
        )}

        {(onUndo || onRedo) && (
          <div className="hidden sm:flex items-center gap-0.5">
            <button type="button" disabled={!canUndo} onClick={onUndo} title="撤销 (⌘Z)" aria-label="撤销" className={iconBtn}><Undo2 className="h-4 w-4" /></button>
            <button type="button" disabled={!canRedo} onClick={onRedo} title="重做" aria-label="重做" className={iconBtn}><Redo2 className="h-4 w-4" /></button>
          </div>
        )}

        {onToggleUiTheme && (
          <button
            type="button"
            onClick={onToggleUiTheme}
            title={uiTheme === "dark" ? "切换为亮色画廊外观" : "切换为卡达暗房外观"}
            aria-label={uiTheme === "dark" ? "切换为亮色外观" : "切换为暗色外观"}
            className="hidden lg:inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)]"
          >
            {uiTheme === "dark" ? <Sun className="h-3.5 w-3.5 text-[var(--sg-accent)]" /> : <Moon className="h-3.5 w-3.5 text-[var(--sg-accent)]" />}
            <span>{uiTheme === "dark" ? "亮色" : "暗房"}</span>
          </button>
        )}

        <div ref={toolsRef} className="relative">
          <button
            type="button"
            onClick={() => { setToolsOpen((prev) => !prev); setNextMenuOpen(false); }}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-2 sm:px-2.5 text-[12.5px] sm:text-[13px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)]"
          >
            <span className="hidden sm:inline">配方与工具</span>
            <span className="sm:hidden">工具</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--sg-text-muted)]" />
          </button>

          {toolsOpen && (
            <div className="absolute right-0 top-9 z-40 w-60 rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-popover)] p-1.5 shadow-xl space-y-1">
              {onSaveCurrentRecipe && (
                <button type="button" onClick={() => { onSaveCurrentRecipe(); setToolsOpen(false); }} className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium text-[var(--sg-text)] hover:bg-[var(--sg-bg-hover)]">
                  <BookmarkPlus className="h-4 w-4 text-[var(--sg-accent)]" />
                  <span>保存当前为门店配方</span>
                </button>
              )}
              {savedRecipes && savedRecipes.length > 0 && onApplyRecipe && (
                <div className="border-t border-[var(--sg-border-subtle)] pt-1">
                  <div className="px-2.5 py-1 text-[12px] text-[var(--sg-text-muted)]">套用常用配方</div>
                  <div className="max-h-44 overflow-y-auto space-y-0.5">
                    {savedRecipes.map((rc) => (
                      <button key={rc.id} type="button" onClick={() => { onApplyRecipe(rc); setToolsOpen(false); }} className="w-full rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-[var(--sg-text)] hover:bg-[var(--sg-bg-hover)]">
                        <div className="truncate font-medium">{rc.name}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="border-t border-[var(--sg-border-subtle)] pt-1 space-y-0.5">
                {onToggleUiTheme && (
                  <button type="button" onClick={() => { onToggleUiTheme(); setToolsOpen(false); }} className="flex lg:hidden w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]">
                    {uiTheme === "dark" ? <Sun className="h-4 w-4 text-[var(--sg-accent)]" /> : <Moon className="h-4 w-4 text-[var(--sg-accent)]" />}
                    <span>{uiTheme === "dark" ? "切换为亮色外观" : "切换为暗房外观"}</span>
                  </button>
                )}
                <button type="button" onClick={() => { onOpenPrompts(); setToolsOpen(false); }} className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] text-[var(--sg-text-secondary)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]">
                  <FileText className="h-4 w-4 text-[var(--sg-text-muted)]" />
                  <span>查看外部 AI 提示词</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div ref={nextMenuRef} className="relative inline-flex shrink-0 items-center">
          <button
            type="button"
            title={`默认执行：${activeNextMeta.label}`}
            onClick={() => runNextOrder(activeNextMode)}
            className="inline-flex h-8 items-center rounded-l-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] px-2.5 text-[12.5px] sm:text-[13px] font-medium whitespace-nowrap text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)]"
          >
            下一单
          </button>
          <button
            type="button"
            aria-label="选择下一单方式"
            aria-expanded={nextMenuOpen}
            onClick={() => { setNextMenuOpen((prev) => !prev); setToolsOpen(false); }}
            className="inline-flex h-8 w-7 items-center justify-center rounded-r-[6px] border border-l-0 border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[var(--sg-text-muted)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)] hover:text-[var(--sg-text)]"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          {nextMenuOpen && (
            <div className="absolute right-0 top-9 z-40 w-64 rounded-[8px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-popover)] p-1.5 shadow-xl space-y-0.5">
              {NEXT_ORDER_OPTIONS.map((opt) => {
                const selected = opt.mode === activeNextMode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => runNextOrder(opt.mode)}
                    className={`flex w-full items-start gap-2 rounded-[6px] px-2.5 py-2 text-left transition-colors ${selected ? "bg-[var(--sg-accent-soft)]" : "hover:bg-[var(--sg-bg-hover)]"}`}
                  >
                    <Check className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${selected ? "text-[var(--sg-accent-text)]" : "opacity-0"}`} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-[var(--sg-text)]">{opt.label}</span>
                      <span className="block text-[11.5px] leading-[1.35] text-[var(--sg-text-muted)]">{opt.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
