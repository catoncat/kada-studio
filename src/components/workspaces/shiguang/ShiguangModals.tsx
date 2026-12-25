"use client";

import React from "react";
import type {
  NormalizedPoint,
  ShiguangOrderState,
  ShiguangSignatureFontId,
  ShiguangSignaturePresetId,
  ShiguangWallStyle,
} from "@/data/shiguang-catalog";
import type { RawPhotoItem } from "@/types/kada";
import type { ResolvedShiguangAssets } from "@/lib/shiguang-compositor";
import type { GazeVectorSummary, ShiguangPromptKind } from "@/lib/shiguang-prompts";
import { ShiguangPickerModals } from "./ShiguangPickerModals";
import { ShiguangCanvasModals } from "./ShiguangCanvasModals";
import { ShiguangRawPickerModal } from "./ShiguangRawPickerModal";

export type ActiveShiguangModal =
  | { readonly kind: "none" }
  | { readonly kind: "raw-picker"; readonly target: "main" | "secondary" | "second" }
  | { readonly kind: "walls" }
  | { readonly kind: "copies" }
  | { readonly kind: "sig-presets" }
  | { readonly kind: "prompts"; readonly initialKind?: ShiguangPromptKind }
  | { readonly kind: "eye" }
  | { readonly kind: "lasso"; readonly sourceUrl: string; readonly sourceTitle: string };

export interface ShiguangModalsProps {
  readonly modal: ActiveShiguangModal;
  readonly wallStyles: readonly ShiguangWallStyle[];
  readonly order: ShiguangOrderState;
  readonly rawPool: readonly RawPhotoItem[];
  readonly assets: ResolvedShiguangAssets;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly onClose: () => void;
  readonly onPickRawPhoto: (target: "main" | "secondary" | "second", raw: RawPhotoItem) => void;
  readonly onUploadPhotoFile: (target: "main" | "secondary" | "second", file: File) => void;
  readonly onSelectWallStyle: (styleId: string) => void;
  readonly onSelectCopyNo: (copyNo: string) => void;
  readonly onSelectSignatureStyle: (
    fontId: ShiguangSignatureFontId,
    presetId: ShiguangSignaturePresetId,
  ) => void;
  readonly onUpdateEyes: (eyesIn: NormalizedPoint | null, eyesOut: NormalizedPoint | null) => void;
  readonly onApplyLassoPoints: (sourceUrl: string, points: readonly NormalizedPoint[]) => Promise<void>;
  readonly onApplyMaskedCutout?: (cutoutUrl: string, label: string) => Promise<void>;
}

export function ShiguangModals(props: ShiguangModalsProps) {
  const { modal, onClose } = props;
  if (modal.kind === "none") return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-kada-overlay="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--sg-overlay)] p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {modal.kind === "raw-picker" ? (
        <ShiguangRawPickerModal
          target={modal.target}
          rawPool={props.rawPool}
          selectedRawId={
            modal.target === "main"
              ? props.order.mainPhotoRawId
              : modal.target === "secondary"
                ? props.order.secondaryPhotoRawId
                : undefined
          }
          onPickRaw={(raw) => props.onPickRawPhoto(modal.target, raw)}
          onUploadLocalFile={(file) => props.onUploadPhotoFile(modal.target, file)}
          onClose={onClose}
        />
      ) : modal.kind === "walls" ||
        modal.kind === "copies" ||
        modal.kind === "sig-presets" ||
        modal.kind === "prompts" ? (
        <ShiguangPickerModals
          kind={modal.kind}
          wallStyles={props.wallStyles}
          initialPromptKind={modal.kind === "prompts" ? modal.initialKind : undefined}
          order={props.order}
          gazeSummary={props.gazeSummary}
          onClose={onClose}
          onSelectWallStyle={props.onSelectWallStyle}
          onSelectCopyNo={props.onSelectCopyNo}
          onSelectSignatureStyle={props.onSelectSignatureStyle}
        />
      ) : (
        <ShiguangCanvasModals
          modal={modal}
          order={props.order}
          assets={props.assets}
          gazeSummary={props.gazeSummary}
          onClose={onClose}
          onUpdateEyes={props.onUpdateEyes}
          onApplyLassoPoints={props.onApplyLassoPoints}
          onApplyMaskedCutout={props.onApplyMaskedCutout}
        />
      )}
    </div>
  );
}
