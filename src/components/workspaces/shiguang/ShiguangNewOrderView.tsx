"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useEffect, useRef, useState } from "react";
import { FolderOpen, History, ImagePlus, Images, Layers, Sparkles, Upload, UserCheck, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import type { ShiguangEditionId, ShiguangShopRecipe, ShiguangWallStyle } from "@/data/shiguang-catalog";
import { fileToDataUrl } from "@/lib/idb";
import { ensureOwnedManagedBlob, registerManagedBlob } from "@/lib/image-memory";
import { prefetchSignatureFont } from "@/lib/shiguang-typography";
import type { RawPhotoItem } from "@/types/kada";
import { ShiguangTimelineList } from "./ShiguangAutoTimeline";
import { ShiguangRawPickerModal } from "./ShiguangRawPickerModal";
import { ShiguangSampleGalleryView } from "./ShiguangSampleGalleryView";
import { INPUT_FIELD } from "./ShiguangStepControlsTypes";
import type { AutoPhoto } from "./useShiguangAutoCompose";
import { isAcceptedShiguangImageFile, ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";

type Slot = 0 | 1;
const SLOTS: readonly { readonly title: string; readonly hint: string }[] = [
  { title: "框内照片", hint: "点选或拖入照片" },
  { title: "框外人物", hint: "建议全身照" },
];
const NOOP = () => {};

export interface ShiguangNewOrderViewProps {
  readonly reading: boolean;
  readonly rawPool: readonly RawPhotoItem[];
  readonly defaultOrderNo?: string;
  readonly resolveRawFullUrl: (rawId: string, fallbackUrl: string) => Promise<string>;
  readonly onStartAuto: (
    photos: readonly [AutoPhoto, AutoPhoto],
    assignRoles: boolean,
    customerName: string,
    orderNo: string,
  ) => void;
  readonly onStartCustomMode: (options: {
    readonly mode: "single-photo" | "framed-only" | "direct-cutout" | "dual-frame";
    readonly file?: File;
    readonly customerName: string;
    readonly orderNo: string;
  }) => void;
  readonly wallStyles: readonly ShiguangWallStyle[];
  readonly recommendedStyleIds: readonly string[];
  readonly hasCustomerPhoto?: boolean;
  readonly recommendationReasons?: Readonly<Record<string, string>>;
  readonly savedRecipes: readonly ShiguangShopRecipe[];
  readonly hasPreviousLayout?: boolean;
  readonly onSelectSample: (style: ShiguangWallStyle) => void;
  readonly onSelectEdition: (edition: Exclude<ShiguangEditionId, "standard">) => void;
  readonly onStartCustomWall: () => void;
  readonly onApplyShopRecipeNewOrder: (recipe: ShiguangShopRecipe) => void;
  readonly onReusePreviousLayout?: () => void;
}

export function ShiguangNewOrderView({
  reading,
  rawPool,
  defaultOrderNo = "",
  resolveRawFullUrl,
  onStartAuto,
  onStartCustomMode,
  wallStyles,
  recommendedStyleIds,
  hasCustomerPhoto = false,
  recommendationReasons,
  savedRecipes,
  hasPreviousLayout = false,
  onSelectSample,
  onSelectEdition,
  onStartCustomWall,
  onApplyShopRecipeNewOrder,
  onReusePreviousLayout,
}: ShiguangNewOrderViewProps) {
  const [photos, setPhotos] = useState<readonly [AutoPhoto | null, AutoPhoto | null]>([null, null]);
  const photosRef = useRef<readonly [AutoPhoto | null, AutoPhoto | null]>([null, null]);
  const pickSeqRef = useRef<[number, number]>([0, 0]);
  const [name, setName] = useState("");
  const [orderNo, setOrderNo] = useState(defaultOrderNo);
  const [prevDefaultOrderNo, setPrevDefaultOrderNo] = useState(defaultOrderNo);
  if (defaultOrderNo !== prevDefaultOrderNo) {
    setPrevDefaultOrderNo(defaultOrderNo);
    setOrderNo(defaultOrderNo);
  }
  const latestRef = useRef({ name: "", orderNo: defaultOrderNo, reading });
  useEffect(() => {
    latestRef.current = { name, orderNo, reading };
  }, [name, orderNo, reading]);

  const [picking, setPicking] = useState<Slot | null>(null);
  const singleFileInputRef = useRef<HTMLInputElement | null>(null);
  const autoSectionRef = useRef<HTMLElement | null>(null);
  const sampleSectionRef = useRef<HTMLElement | null>(null);
  const visibleRecipes = savedRecipes.slice(0, 4);

  const place = (slot: Slot, photo: AutoPhoto) => {
    if (latestRef.current.reading) return;
    const current = photosRef.current;
    const next: readonly [AutoPhoto | null, AutoPhoto | null] = slot === 0 ? [photo, current[1]] : [current[0], photo];
    photosRef.current = next;
    setPhotos(next);
    if (next[0] && next[1]) {
      onStartAuto([next[0], next[1]], false, latestRef.current.name, latestRef.current.orderNo);
    }
  };

  const clearSlot = (slot: Slot) => {
    pickSeqRef.current[slot] += 1;
    const current = photosRef.current;
    const next: readonly [AutoPhoto | null, AutoPhoto | null] = slot === 0 ? [null, current[1]] : [current[0], null];
    photosRef.current = next;
    setPhotos(next);
  };

  const toPhoto = async (file: File): Promise<AutoPhoto> => ({
    url: registerManagedBlob(file) || (await fileToDataUrl(file)),
    name: file.name,
  });

  const addFiles = async (files: readonly File[], slot: Slot) => {
    if (latestRef.current.reading || files.length === 0) return;
    if (files.length > 2) {
      toast.error("一次最多放两张照片");
      return;
    }
    const seq0 = files.length === 2 ? ++pickSeqRef.current[0] : ++pickSeqRef.current[slot];
    const seq1 = files.length === 2 ? ++pickSeqRef.current[1] : 0;
    const [first, second] = await Promise.all(files.map(toPhoto));
    if (latestRef.current.reading) return;
    if (!second) {
      if (pickSeqRef.current[slot] !== seq0) return;
      place(slot, first);
      return;
    }
    if (pickSeqRef.current[0] !== seq0 || pickSeqRef.current[1] !== seq1) return;
    const next: readonly [AutoPhoto, AutoPhoto] = [first, second];
    photosRef.current = next;
    setPhotos(next);
    onStartAuto(next, true, latestRef.current.name, latestRef.current.orderNo);
  };

  const autoDrop = useShiguangPhotoDrop((_, all) => void addFiles(all, photosRef.current[0] ? 1 : 0));
  const handleAltMode = (mode: "single-photo" | "framed-only" | "direct-cutout" | "dual-frame") => {
    if (mode === "single-photo") {
      singleFileInputRef.current?.click();
      return;
    }
    onStartCustomMode({ mode, customerName: name, orderNo });
  };

  const pickRawForSlot = (raw: RawPhotoItem) => {
    if (picking === null || latestRef.current.reading) return;
    const slot = picking;
    const seq = ++pickSeqRef.current[slot];
    void resolveRawFullUrl(raw.id, raw.dataUrl)
      .then((url) => ensureOwnedManagedBlob(url))
      .then((ownedUrl) => {
        if (pickSeqRef.current[slot] !== seq || latestRef.current.reading) return;
        place(slot, { url: ownedUrl, name: raw.name, rawId: raw.id });
      })
      .catch((err) => {
        if (pickSeqRef.current[slot] !== seq) return;
        toast.error(err instanceof Error ? err.message : "原片读取失败，请重新选择该照片");
      });
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--sg-bg-page)] px-5 py-5 text-[var(--sg-text)] sm:px-6">
      <input
        ref={singleFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="选择单张起步照片"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (!isAcceptedShiguangImageFile(file)) {
            toast.error("仅支持 JPG、PNG 或 WebP 图片");
            return;
          }
          onStartCustomMode({ mode: "single-photo", file, customerName: name, orderNo });
        }}
      />

      <div className="mx-auto w-full max-w-[1720px] space-y-6 pb-8">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sg-border)] pb-3.5">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-[24px] font-semibold tracking-[-0.02em]" style={{ fontFamily: "var(--sg-font-display)" }}>
              新建出片
            </h1>
            <span className="text-[13px] text-[var(--sg-text-secondary)]">可放齐两张客片自动搭配，也可直接挑一款样片开单</span>
          </div>
          <nav aria-label="开单方式直达" className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] p-1">
            <button
              type="button"
              onClick={() => autoSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] bg-[var(--sg-bg-seg-active)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--sg-text)] shadow-[var(--sg-shadow-seg)]"
            >
              <Wand2 className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" /><span>自动搭配</span>
            </button>
            <button
              type="button"
              onClick={() => sampleSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:text-[var(--sg-text)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" /><span>按样片制作</span>
            </button>
          </nav>
        </header>

        <section
          ref={autoSectionRef}
          id="sg-new-auto"
          aria-label="自动搭配"
          {...autoDrop.dropHandlers}
          className="relative rounded-[12px] border border-[var(--sg-border)] bg-[var(--sg-bg-card)] p-4 sm:p-5"
        >
          <div className="grid gap-4 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)] lg:items-start">
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-[var(--sg-accent-text)]" />
                  <h2 className="text-[16px] font-semibold">自动搭配</h2>
                </div>
                <p className="text-[12.5px] leading-[1.45] text-[var(--sg-text-secondary)]">放齐框内照与框外全身照后自动选墙出片，也可一次拖入两张。</p>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
                <label className="block space-y-1">
                  <span className="block text-[12.5px] font-medium text-[var(--sg-text-secondary)]">顾客编号 / 单号（选填）</span>
                  <input
                    type="text" maxLength={40} value={orderNo} disabled={reading} placeholder="用于制作记录分组区分"
                    onChange={(e) => { latestRef.current.orderNo = e.target.value; setOrderNo(e.target.value); }}
                    className={`${INPUT_FIELD} h-9 text-[13.5px]`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="block text-[12.5px] font-medium text-[var(--sg-text-secondary)]">顾客姓名（选填）</span>
                  <input
                    type="text" maxLength={12} value={name} disabled={reading} placeholder="用于墙面手写落款"
                    onChange={(e) => {
                      const next = e.target.value;
                      latestRef.current.name = next;
                      setName(next);
                      if (next.trim()) prefetchSignatureFont("zhimangxing");
                    }}
                    className={`${INPUT_FIELD} h-9 text-[13.5px]`}
                  />
                </label>
              </div>
              {reading && (
                <div role="status" className="pt-0.5">
                  <ShiguangTimelineList steps={[{ id: "read", title: "看照片", active: true }]} />
                </div>
              )}
            </div>

            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {SLOTS.map(({ title, hint }, index) => (
                  <AutoPhotoSlot
                    key={title} title={title} hint={hint} photo={photos[index as Slot]} disabled={reading}
                    canPickRaw={rawPool.length > 0}
                    onFiles={(files) => void addFiles(files, index as Slot)}
                    onPickRaw={() => setPicking(index as Slot)}
                    onClear={() => clearSlot(index as Slot)}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--sg-border-subtle)] pt-3">
                <span className="text-[12px] font-medium text-[var(--sg-text-muted)]">其他开单方式</span>
                {(
                  [
                    { mode: "single-photo", label: "单张照片起步", icon: ImagePlus },
                    { mode: "dual-frame", label: "双框照片", icon: Images },
                    { mode: "framed-only", label: "纯框内照（无框外人物）", icon: Layers },
                    { mode: "direct-cutout", label: "直接导入透明人物", icon: UserCheck },
                  ] as const
                ).map(({ mode, label, icon: Icon }) => (
                  <button
                    key={mode} type="button" disabled={reading} onClick={() => handleAltMode(mode)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] px-2.5 text-[12.5px] font-medium text-[var(--sg-text)] transition-colors hover:border-[var(--sg-accent)] hover:bg-[var(--sg-bg-hover)] disabled:opacity-45"
                  >
                    <Icon className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" /><span>{label}</span>
                  </button>
                ))}
              </div>

              {((hasPreviousLayout && onReusePreviousLayout) || visibleRecipes.length > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-medium text-[var(--sg-text-muted)]">快速沿用</span>
                  {hasPreviousLayout && onReusePreviousLayout && (
                    <button
                      type="button" disabled={reading} onClick={onReusePreviousLayout}
                      className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--sg-accent-border)] bg-[var(--sg-accent-soft)] px-2.5 text-[12px] font-medium text-[var(--sg-accent-text)] transition-colors hover:bg-[var(--sg-accent-soft-hover)] disabled:opacity-45"
                    >
                      <History className="h-3 w-3" /><span>沿用上一单版式</span>
                    </button>
                  )}
                  {visibleRecipes.map((recipe) => (
                    <button
                      key={recipe.id} type="button" disabled={reading} onClick={() => onApplyShopRecipeNewOrder(recipe)}
                      className="inline-flex h-7 max-w-[180px] items-center rounded-[5px] border border-[var(--sg-border)] bg-[var(--sg-bg-muted)] px-2.5 text-[12px] font-medium text-[var(--sg-text-secondary)] transition-colors hover:border-[var(--sg-accent)] hover:text-[var(--sg-text)] disabled:opacity-45"
                    >
                      <span className="truncate">{recipe.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {autoDrop.isDragOver && <ShiguangDropOverlay label="松手放入照片自动搭配" />}
        </section>

        <section ref={sampleSectionRef} id="sg-new-samples" aria-label="按样片制作">
          <ShiguangSampleGalleryView
            mode="samples" embedded wallStyles={wallStyles} recommendedStyleIds={recommendedStyleIds}
            hasCustomerPhoto={hasCustomerPhoto} recommendationReasons={recommendationReasons}
            projects={[]} activeProjectId={null} onSelectSample={onSelectSample} onSelectEdition={onSelectEdition}
            onStartCustomWall={onStartCustomWall} onOpenProject={NOOP} onDuplicateProject={NOOP}
            onDeleteProject={NOOP} onSwitchToSamples={NOOP}
          />
        </section>
      </div>

      {picking !== null && (
        <div
          role="dialog" aria-modal="true" data-kada-overlay="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--sg-overlay)] p-4 backdrop-blur-[2px]"
          onClick={(e) => { if (e.target === e.currentTarget) setPicking(null); }}
        >
          <ShiguangRawPickerModal
            target={picking === 0 ? "main" : "second"} rawPool={rawPool} selectedRawId={photos[picking]?.rawId}
            onPickRaw={pickRawForSlot}
            onUploadLocalFile={(file) => void addFiles([file], picking)}
            onClose={() => setPicking(null)}
          />
        </div>
      )}
    </div>
  );
}

function AutoPhotoSlot({ title, hint, photo, disabled, canPickRaw, onFiles, onPickRaw, onClear }: {
  readonly title: string;
  readonly hint: string;
  readonly photo: AutoPhoto | null;
  readonly disabled: boolean;
  readonly canPickRaw: boolean;
  readonly onFiles: (files: readonly File[]) => void;
  readonly onPickRaw: () => void;
  readonly onClear: () => void;
}) {
  const drop = useShiguangPhotoDrop((_, all) => onFiles(all));
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <label
          {...drop.dropHandlers}
          className={[
            "relative flex h-[168px] w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[9px] border text-center transition-colors focus-within:ring-2 focus-within:ring-[var(--sg-accent)] sm:h-[184px]",
            photo ? "border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)]" : "border-dashed border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)]",
            disabled ? "opacity-60" : "cursor-pointer hover:border-[var(--sg-accent)]",
          ].join(" ")}
        >
          <input
            type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label={title} className="sr-only" disabled={disabled}
            onChange={(e) => { onFiles([...(e.target.files ?? [])].filter(isAcceptedShiguangImageFile)); e.target.value = ""; }}
          />
          {photo ? (
            <img src={photo.url} alt={photo.name} className="h-full w-full object-contain" />
          ) : (
            <>
              <Upload className="h-5 w-5 text-[var(--sg-accent-text)]" />
              <span className="text-[15.5px] font-semibold">{title}</span>
              <span className="text-[12.5px] text-[var(--sg-text-muted)]">{hint}</span>
            </>
          )}
          {drop.isDragOver && <ShiguangDropOverlay label={`松手作为${title}`} />}
        </label>
        {photo && !disabled && (
          <button
            type="button" onClick={onClear} title={`移除${title}`} aria-label={`移除${title}`}
            className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black/85"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {canPickRaw && (
        <button
          type="button" disabled={disabled} onClick={onPickRaw}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)] text-[12.5px] font-medium transition-colors hover:border-[var(--sg-accent)] disabled:opacity-45"
        >
          <FolderOpen className="h-3.5 w-3.5 text-[var(--sg-accent-text)]" /><span>从客单里选</span>
        </button>
      )}
    </div>
  );
}
