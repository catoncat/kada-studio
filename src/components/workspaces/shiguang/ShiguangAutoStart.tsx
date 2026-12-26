"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useRef, useState } from "react";
import { FolderOpen, Upload } from "lucide-react";
import { toast } from "sonner";
import { fileToDataUrl } from "@/lib/idb";
import { ensureOwnedManagedBlob, registerManagedBlob } from "@/lib/image-memory";
import type { RawPhotoItem } from "@/types/kada";
import { prefetchSignatureFont } from "@/lib/shiguang-typography";
import { ShiguangTimelineList } from "./ShiguangAutoTimeline";
import { ShiguangRawPickerModal } from "./ShiguangRawPickerModal";
import { INPUT_FIELD } from "./ShiguangStepControlsTypes";
import { isAcceptedShiguangImageFile, ShiguangDropOverlay, useShiguangPhotoDrop } from "./ShiguangWarmPrimitives";
import type { AutoPhoto } from "./useShiguangAutoCompose";

type Slot = 0 | 1;
const SLOTS: readonly { readonly title: string; readonly hint?: string }[] = [
  { title: "框内照片" },
  { title: "框外人物", hint: "建议全身照" },
];

/** 自动出片入口：两张照片到齐就开始，不需要再按任何按钮。 */
export function ShiguangAutoStart({ reading, rawPool, defaultOrderNo = "", resolveRawFullUrl, onStart }: {
  readonly reading: boolean;
  readonly rawPool: readonly RawPhotoItem[];
  readonly defaultOrderNo?: string;
  readonly resolveRawFullUrl: (rawId: string, fallbackUrl: string) => Promise<string>;
  /** assignRoles：两张一起放进来，由 AI 判断哪张进画框。 */
  readonly onStart: (photos: readonly [AutoPhoto, AutoPhoto], assignRoles: boolean, customerName: string, orderNo: string) => void;
}) {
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
  const [picking, setPicking] = useState<Slot | null>(null);

  const place = (slot: Slot, photo: AutoPhoto) => {
    const current = photosRef.current;
    const next: readonly [AutoPhoto | null, AutoPhoto | null] = slot === 0 ? [photo, current[1]] : [current[0], photo];
    photosRef.current = next;
    setPhotos(next);
    if (next[0] && next[1]) onStart([next[0], next[1]], false, name, orderNo);
  };
  const toPhoto = async (file: File): Promise<AutoPhoto> => ({
    url: registerManagedBlob(file) || (await fileToDataUrl(file)),
    name: file.name,
  });
  const addFiles = async (files: readonly File[], slot: Slot) => {
    if (reading || files.length === 0) return;
    if (files.length > 2) {
      toast.error("一次最多放两张照片");
      return;
    }
    const seq0 = files.length === 2 ? ++pickSeqRef.current[0] : ++pickSeqRef.current[slot];
    const seq1 = files.length === 2 ? ++pickSeqRef.current[1] : 0;
    const [first, second] = await Promise.all(files.map(toPhoto));
    if (!second) {
      if (pickSeqRef.current[slot] !== seq0) return;
      place(slot, first);
      return;
    }
    if (pickSeqRef.current[0] !== seq0 || pickSeqRef.current[1] !== seq1) return;
    const next: readonly [AutoPhoto, AutoPhoto] = [first, second];
    photosRef.current = next;
    setPhotos(next);
    onStart(next, true, name, orderNo);
  };

  const pageDrop = useShiguangPhotoDrop((_, all) => void addFiles(all, photosRef.current[0] ? 1 : 0));

  return (
    <div {...pageDrop.dropHandlers} className="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--sg-bg-page)] px-6 py-8 text-[var(--sg-text)]">
      <div className="m-auto w-full max-w-[860px] space-y-6">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em]" style={{ fontFamily: "var(--sg-font-display)" }}>
          自动出片
        </h1>

        <div className="grid max-w-[640px] gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--sg-text-secondary)]">顾客编号 / 单号（选填）</span>
            <input
              type="text"
              maxLength={40}
              value={orderNo}
              disabled={reading}
              placeholder="用于制作记录分组区分"
              onChange={(e) => setOrderNo(e.target.value)}
              className={`${INPUT_FIELD} h-10 text-[15px]`}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--sg-text-secondary)]">顾客姓名（选填）</span>
            <input
              type="text"
              maxLength={12}
              value={name}
              disabled={reading}
              placeholder="用于墙面手写落款"
              onChange={(e) => {
                const next = e.target.value;
                setName(next);
                if (next.trim()) prefetchSignatureFont("zhimangxing");
              }}
              className={`${INPUT_FIELD} h-10 text-[15px]`}
            />
          </label>
        </div>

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

        <div role="status" className="min-h-8">
          {reading && <ShiguangTimelineList steps={[{ id: "read", title: "看照片", active: true }]} />}
        </div>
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
              const seq = ++pickSeqRef.current[slot];
              void resolveRawFullUrl(raw.id, raw.dataUrl)
                .then((url) => ensureOwnedManagedBlob(url))
                .then((ownedUrl) => {
                  if (pickSeqRef.current[slot] !== seq) return;
                  place(slot, { url: ownedUrl, name: raw.name, rawId: raw.id });
                })
                .catch((err) => {
                  if (pickSeqRef.current[slot] !== seq) return;
                  toast.error(err instanceof Error ? err.message : "原片读取失败，请重新选择该照片");
                });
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
  readonly hint?: string;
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
            {hint && <span className="text-[13px] text-[var(--sg-text-muted)]">{hint}</span>}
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
