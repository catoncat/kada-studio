import type {
  ShiguangEdgeRefine,
  ShiguangOrderState,
  ShiguangSignatureFontId,
  ShiguangSignaturePresetId,
  ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ShiguangWallLibrary } from "@/data/shiguang-wall-cards";
import type { ShiguangJevOrderState } from "@/types/shiguang-jev";
import type { RawPhotoItem } from "@/types/kada";
import type { PreflightCheckItem } from "@/lib/shiguang-compositor";
import type { ShiguangAssetLoadStatus } from "@/lib/shiguang-geometry";
import type { ShiguangPersistedJob } from "@/lib/shiguang-idb";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";
import type { ShiguangAutoActivity } from "./useShiguangAutoCompose";

export interface ShiguangAutoActions {
  readonly library: ShiguangWallLibrary;
  readonly runLabel: string | undefined;
  readonly activity: ShiguangAutoActivity | undefined;
  readonly onRunAgent: (order: ShiguangOrderState) => void;
  readonly onRunFigure: () => void;
  readonly onSwapPhotos: () => void;
  readonly onNextOrder: () => void;
}

export type ShiguangWorkbenchPanel = "result" | "refine";
export type ShiguangRefineSection = "photo" | "wall-copy" | "figure" | "gaze-shadow" | "signature-mount";
export type ShiguangNextOrderMode = "same-customer" | "next-customer-keep-layout" | "fresh-new";

export const SECTION_LABEL = "block text-[12.5px] font-medium text-[var(--sg-text-secondary)] mb-1.5";
export const INPUT_FIELD =
  "w-full rounded-[6px] border border-[var(--sg-border-strong)] bg-[var(--sg-bg-input)] px-3 py-1.5 text-[13px] text-[var(--sg-text)] placeholder:text-[var(--sg-text-muted)] focus:border-[var(--sg-accent)] focus:outline-none";

export interface ShiguangStepControlsProps {
  readonly stepId: ShiguangWizardStepId;
  readonly currentStepIdx: number;
  readonly totalSteps: number;
  readonly onPrevStep: () => void;
  readonly onSelectStep: (step: ShiguangWizardStepId) => void;
  readonly onNextStep: () => void;
  readonly order: ShiguangOrderState;
  readonly mainPhotoImg?: HTMLImageElement | null;
  readonly mainPhotoStatus?: ShiguangAssetLoadStatus;
  readonly mainPhotoError?: string;
  readonly secondaryPhotoImg?: HTMLImageElement | null;
  readonly secondaryPhotoStatus?: ShiguangAssetLoadStatus;
  readonly secondaryPhotoError?: string;
  readonly photoUploadError?: {
    readonly primary?: string;
    readonly secondary?: string;
  };
  readonly rawPool: readonly RawPhotoItem[];
  readonly cutoutDiagnostic: string;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly preflightItems: readonly PreflightCheckItem[];
  readonly aiBusyLabel: string | null;
  readonly unconfirmedFigure?: string;
  readonly exportBusy: boolean;
  readonly isOrderBound: boolean;
  readonly onPatchOrder: (patch: Partial<ShiguangOrderState>) => void;
  readonly onOpenRawPickerModal: (target: "main" | "secondary" | "second") => void;
  readonly onPickMainFromRaw: (raw: RawPhotoItem) => void;
  readonly onUploadMainFile: (file: File) => void;
  readonly onPickSecondaryFromRaw?: (raw: RawPhotoItem) => void;
  readonly onUploadSecondaryFile?: (file: File) => void;
  readonly onOpenWallModal: () => void;
  readonly onUploadCustomWallFile: (file: File) => void;
  readonly onRevertBuiltinWall: () => void;
  readonly onOpenCopyModal: () => void;
  readonly onUploadCustomCopyFile: (file: File) => void;
  readonly onMatchOfficialCopy: () => void;
  readonly onPatchCopyText?: (rows: readonly string[] | null) => void;
  readonly onUploadSecondRefFile: (file: File) => void;
  readonly onUploadDirectCutoutFile: (file: File, forceMatte: boolean) => void;
  readonly onOpenLassoModal: (source: "main" | "second") => void;
  readonly onRunAiFigure: (kind: "outside" | "matting", confirmed?: boolean) => void;
  readonly onOpenEyeModal: () => void;
  readonly onRunAiGazeFix: () => void;
  readonly onRunAiTextEdit: (instruction: string) => Promise<boolean>;
  readonly onUpdateFontSignature: (
    text: string,
    fontId: ShiguangSignatureFontId,
    presetId: ShiguangSignaturePresetId,
    followCopyInk: boolean,
    inkHex?: string,
  ) => void;
  readonly onOpenSigPresetsModal: () => void;
  readonly onUploadPaperOrPngSignature: (file: File) => void;
  readonly onResetMountToPreset: () => void;
  readonly onExportZip: () => void;
  readonly onExportSingleJpg: (kind: "vertical" | "crosspage") => void;
  readonly onSaveToKadaDeliverables: () => void;
  readonly jevState?: ShiguangJevOrderState;
  readonly rawCutoutExists?: boolean;
  readonly onChangeEdgeRefine?: (next: ShiguangEdgeRefine) => void;
  readonly showSeamGuide?: boolean;
  readonly onToggleSeamGuide?: (next: boolean) => void;
  readonly showGazeGuide?: boolean;
  readonly onToggleGazeGuide?: (next: boolean) => void;
  readonly standalone?: boolean;
  readonly lastExportReceipt?: string | null;
  readonly onNextCustomerWithRecipe?: () => void;
  readonly panel?: ShiguangWorkbenchPanel;
  readonly onSelectPanel?: (panel: ShiguangWorkbenchPanel) => void;
  readonly focusedSection?: ShiguangRefineSection;
  readonly onFocusSection?: (section: ShiguangRefineSection) => void;
  readonly onSelectCutoutVersion?: (versionId: string) => void;
  readonly activeJob?: ShiguangPersistedJob | null;
  readonly postProcessJob?: ShiguangPersistedJob | null;
  readonly persistFailedJob?: ShiguangPersistedJob | null;
  readonly onRetryPostProcess?: (jobId: string, mode: "rematte" | "use-raw") => void;
  readonly onRetryPersist?: (jobId: string) => void;
  readonly canRetryPersist?: boolean;
  readonly onDismissJob?: (jobId: string) => void;
  readonly onCancelJob?: (jobId: string, stopRedoOnly?: boolean) => void;
  readonly onSameCustomerAnotherStyle?: () => void;
  readonly onFreshNewOrder?: () => void;
  readonly lastNextOrderMode?: ShiguangNextOrderMode;
  readonly onSelectNextOrderMode?: (mode: ShiguangNextOrderMode) => void;
  readonly isReadonlyTab?: boolean;
}
