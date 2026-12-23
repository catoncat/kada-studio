"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useState } from "react";
import { FolderOpen, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { fileToDataUrl } from "@/lib/idb";
import { registerManagedBlob } from "@/lib/image-memory";
import type { RawPhotoItem } from "@/types/kada";
import { ShiguangRawPickerModal } from "./ShiguangRawPickerModal";
import { INPUT_FIELD } from "./ShiguangStepControlsTypes";
import { isAcceptedShiguangImageFile, ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";
import type { AutoPhoto } from "./useShiguangAutoCompose";

type Slot = 0 | 1;
const SLOTS: readonly { readonly title: string; readonly hint: string }[] = [
  { title: "框内照片", hint: "挂在画框里的那张" },
  { title: "框外人物", hint: "站在画框外的人，全身照最好" },
];

/** 自动出片入口：两张照片到齐就开始，不需要再按任何按钮。 */
export function ShiguangAutoStart({ reading, rawPool, resolveRawFullUrl, onStart }: {
  readonly reading: boolean;
  readonly rawPool: readonly RawPhotoItem[];
  readonly resolveRawFullUrl: (rawId: string, fallbackUrl: string) => Promise<string>;
  /** assignRoles：两张一起放进来，由 AI 判断哪张进画框。 */
  readonly onStart: (photos: readonly [AutoPhoto, AutoPhoto], assignRoles: boolean, customerName: string) => void;
}) {
  const [photos, setPhotos] = useState<readonly [AutoPhoto | null, AutoPhoto | null]>([null, null]);
  const [name, setName] = useState("");
  const [picking, setPicking] = useState<Slot | null>(null);

  const place = (slot: Slot, photo: AutoPhoto) => {
    const next: readonly [AutoPhoto | null, AutoPhoto | null] = slot === 0 ? [photo, photos[1]] : [photos[0], photo];
    setPhotos(next);
    if (next[0] && next[1]) onStart([next[0], next[1]], false, name);
  };
  const toPhoto = async (file: File): Promise<AutoPhoto> => ({
    url: registerManagedBlob(file) || (await fileToDataUrl(file)),
    name: file.name,
  });
  const addFiles = async (files: readonly File[], slot: Slot) => {
    if (reading || files.length === 0) return;
    if (files.length > 2) {
      toast.error("一单只要两张照片：框内一张，框外一张");
      return;
    }
    const [first, second] = await Promise.all(files.map(toPhoto));
    if (!second) {
      place(slot, first);
      return;
    }
    setPhotos([first, second]);
    onStart([first, second], true, name);
  };

  const pageDrop = useShiguangPhotoDrop((_, all) => void addFiles(all, photos[0] ? 1 : 0));

  return (
    <div {...pageDrop.dropHandlers} className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-8 text-[var(--sg-text)]">
      <div className="m-auto w-full max-w-[860px] space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[28px] font-semibold tracking-[-0.02em]" style={{ fontFamily: "var(--sg-font-display)" }}>
            放两张照片，直接出片
          </h1>
          <p className="text-[14px] text-[var(--sg-text-secondary)]">可以两张一起拖进来，AI 会分清哪张进画框。</p>
        </div>

        <label className="block max-w-[420px] space-y-1.5">
          <span className="block text-[13px] font-medium text-[var(--sg-text-secondary)]">顾客姓名（作为手写签名，出片后也能填）</span>
          <input
            type="text"
            maxLength={12}
            value={name}
            disabled={reading}
            onChange={(e) => setName(e.target.value)}
            className={`${INPUT_FIELD} h-10 text-[15px]`}
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          {SLOTS.map(({ title, hint }, index) => (
            <PhotoSlot
              key={title}
              title={title}
              hint={hint}
              photo={photos[index as Slot]}
              disabled={reading}
              canPickRaw={rawPool.length > 0}
              onFiles={(files) => void addFiles(files, index as Slot)}
              onPickRaw={() => setPicking(index as Slot)}
            />
          ))}
        </div>

        <p role="status" className="flex min-h-6 items-center gap-2 text-[14px] text-[var(--sg-accent-text)]">
          {reading && (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              AI 正在看照片，挑墙、配色、选文案…
            </>
          )}
        </p>
      </div>

      {picking !== null && (
        <div
          role="dialog"
          aria-modal="true"
          data-kada-overlay="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--sg-overlay)] p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPicking(null);
          }}
        >
          <ShiguangRawPickerModal
            target={picking === 0 ? "main" : "second"}
            rawPool={rawPool}
            selectedRawId={photos[picking]?.rawId}
            onPickRaw={(raw) => {
              const slot = picking;
              void resolveRawFullUrl(raw.id, raw.dataUrl).then((url) => place(slot, { url, name: raw.name, rawId: raw.id }));
            }}
            onUploadLocalFile={(file) => void addFiles([file], picking)}
            onClose={() => setPicking(null)}
          />
        </div>
      )}
    </div>
  );
}

function PhotoSlot({ title, hint, photo, disabled, canPickRaw, onFiles, onPickRaw }: {
  readonly title: string;
  readonly hint: string;
  readonly photo: AutoPhoto | null;
  readonly disabled: boolean;
  readonly canPickRaw: boolean;
  readonly onFiles: (files: readonly File[]) => void;
  readonly onPickRaw: () => void;
}) {
  const drop = useShiguangPhotoDrop((_, all) => onFiles(all));
  return (
    <div className="space-y-2">
      <label
        {...drop.dropHandlers}
        className={[
          "relative flex aspect-[4/5] max-h-[52vh] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-[10px] border text-center transition-colors focus-within:ring-2 focus-within:ring-[var(--sg-accent)]",
          photo ? "border-[var(--sg-border-strong)] bg-[var(--sg-bg-canvas-well)]" : "border-dashed border-[var(--sg-border-strong)] bg-[var(--sg-bg-subtle)]",
          disabled ? "" : "cursor-pointer hover:border-[var(--sg-accent)]",
        ].join(" ")}
      >
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          aria-label={title}
          className="sr-only"
          disabled={disabled}
          onChange={(e) => {
            onFiles([...(e.target.files ?? [])].filter(isAcceptedShiguangImageFile));
            e.target.value = "";
          }}
        />
        {photo ? (
          <img src={photo.url} alt={photo.name} className="h-full w-full object-contain" />
        ) : (
          <>
            <Upload className="h-6 w-6 text-[var(--sg-accent-text)]" />
            <span className="text-[17px] font-semibold">{title}</span>
            <span className="text-[13px] text-[var(--sg-text-muted)]">{hint}</span>
          </>
        )}
        {drop.isDragOver && <ShiguangDropOverlay label={`松手作为${title}`} />}
      </label>
      {canPickRaw && (
        <button
          type="button"
          disabled={disabled}
          onClick={onPickRaw}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-card)] text-[13px] font-medium transition-colors hover:border-[var(--sg-accent)] disabled:opacity-45"
        >
          <FolderOpen className="h-4 w-4 text-[var(--sg-accent-text)]" />
          从客单里选
        </button>
      )}
    </div>
  );
}
