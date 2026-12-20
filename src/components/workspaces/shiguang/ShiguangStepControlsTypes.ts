import type {
  ShiguangEdgeRefine,
  ShiguangOrderState,
  ShiguangSignatureFontId,
  ShiguangSignaturePresetId,
  ShiguangWizardStepId,
} from "@/data/shiguang-catalog";
import type { ShiguangJevOrderState } from "@/types/shiguang-jev";
import type { RawPhotoItem } from "@/types/kada";
import type { PreflightCheckItem } from "@/lib/shiguang-compositor";
import type { GazeVectorSummary } from "@/lib/shiguang-prompts";

export const SECTION_LABEL = "block text-[13px] font-medium text-[#5A493E] mb-1.5";
export const INPUT_FIELD =
  "w-full rounded-[6px] border border-[#D8CEC1] bg-[#FFFFFF] px-3 py-1.5 text-[13.5px] text-[#261B14] placeholder:text-[#9D8D7F] focus:border-[#895533] focus:outline-none";

export interface ShiguangStepControlsProps {
  readonly stepId: ShiguangWizardStepId;
  readonly currentStepIdx: number;
  readonly totalSteps: number;
  readonly onPrevStep: () => void;
  readonly onNextStep: () => void;
  readonly order: ShiguangOrderState;
  readonly rawPool: readonly RawPhotoItem[];
  readonly cutoutDiagnostic: string;
  readonly gazeSummary: GazeVectorSummary | null;
  readonly preflightItems: readonly PreflightCheckItem[];
  readonly aiBusyLabel: string | null;
  readonly exportBusy: boolean;
  readonly isOrderBound: boolean;
  readonly onPatchOrder: (patch: Partial<ShiguangOrderState>) => void;
  readonly onOpenRawPickerModal: (target: "main" | "second") => void;
  readonly onPickMainFromRaw: (raw: RawPhotoItem) => void;
  readonly onUploadMainFile: (file: File) => void;
  readonly onOpenWallModal: () => void;
  readonly onUploadCustomWallFile: (file: File) => void;
  readonly onRevertBuiltinWall: () => void;
  readonly onOpenCopyModal: () => void;
  readonly onUploadCustomCopyFile: (file: File) => void;
  readonly onMatchOfficialCopy: () => void;
  readonly onUploadSecondRefFile: (file: File) => void;
  readonly onUploadDirectCutoutFile: (file: File, forceMatte: boolean) => void;
  readonly onOpenLassoModal: (source: "main" | "second") => void;
  readonly onRunAiOutsideFigure: () => void;
  readonly onRunAiStrictMatting?: () => void;
  readonly onOpenEyeModal: () => void;
  readonly onRunAiGazeFix: () => void;
  readonly onUpdateFontSignature: (
    text: string,
    fontId: ShiguangSignatureFontId,
    presetId: ShiguangSignaturePresetId,
    followCopyInk: boolean,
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
  readonly lastExportReceipt?: string | null;
  readonly onNextCustomerWithRecipe?: () => void;
}
