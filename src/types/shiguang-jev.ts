import type {
  NormalizedPoint,
  NormalizedRect,
  ShiguangFaceDirection,
  ShiguangOutsideFigureSource,
  ShiguangPeopleKind,
} from "@/data/shiguang-catalog";
import type { ShiguangPairRead } from "@/lib/shiguang-auto-plan";

export type ShiguangJevSubjectProfile =
  | "young_child"
  | "adult_woman"
  | "boy_or_man"
  | "family_group";

export type ShiguangJevStylingMood =
  | "white_veil_fairy"
  | "red_gold_royal"
  | "chinese_celadon_ink"
  | "minimal_suit_editorial"
  | "warm_family_earth"
  | "pink_pastel_birthday";

export interface ShiguangWallRecommendationItem {
  readonly styleId: string;
  readonly reason: string;
}

export interface ShiguangJevPhotoPrefillResponse {
  readonly scene: "photo-prefill";
  readonly available: boolean;
  readonly latencyMs?: number;
  readonly peopleKind?: ShiguangPeopleKind;
  readonly suggestedDirection?: Exclude<ShiguangFaceDirection, "">;
  readonly hasReadableTextRisk?: boolean;
  readonly readableTextProb?: number;
  readonly mainEyesCenter?: NormalizedPoint | null;
  readonly mainSubjectBox?: NormalizedRect | null;
  readonly recommendedFigureSource?: Extract<
    ShiguangOutsideFigureSource,
    "ai" | "ai-matting"
  >;
  readonly subjectProfile?: ShiguangJevSubjectProfile;
  readonly stylingMood?: ShiguangJevStylingMood;
  readonly wallRecommendations?: readonly ShiguangWallRecommendationItem[];
  readonly summaryNote?: string;
}

export interface ShiguangJevPairReadResponse {
  readonly scene: "pair-read";
  readonly available: boolean;
  readonly read?: ShiguangPairRead;
}

export interface ShiguangJevCutoutQcResponse {
  readonly scene: "cutout-qc";
  readonly available: boolean;
  readonly latencyMs?: number;
  readonly passed?: boolean;
  readonly garmentEatenProb?: number;
  readonly backdropRemnantProb?: number;
  readonly feetGroundedProb?: number;
  readonly samePersonProb?: number;
  readonly outsideEyesCenter?: NormalizedPoint | null;
  readonly issues?: readonly string[];
  readonly suggestHighFidelityMatting?: boolean;
}

export interface ShiguangJevGazeQcResponse {
  readonly scene: "gaze-qc";
  readonly available: boolean;
  readonly latencyMs?: number;
  readonly passed?: boolean;
  readonly lookingAtCameraProb?: number;
  readonly gazeTowardFrameProb?: number;
  readonly handCoveringInnerProb?: number;
  readonly detectedPitch?: "up" | "level" | "down";
  readonly issues?: readonly string[];
}

export type ShiguangJevRequestPayload =
  | {
      readonly scene: "photo-prefill";
      readonly mainPhotoDataUrl: string;
    }
  | {
      readonly scene: "pair-read";
      readonly photoDataUrls: readonly [string, string];
    }
  | {
      readonly scene: "cutout-qc";
      readonly diagnosticBoardDataUrl: string;
      readonly sourcePhotoDataUrl?: string;
    }
  | {
      readonly scene: "gaze-qc";
      readonly pairCropDataUrl: string;
      readonly headCropDataUrl: string;
    };

export type ShiguangJevResponsePayload =
  | ShiguangJevPhotoPrefillResponse
  | ShiguangJevPairReadResponse
  | ShiguangJevCutoutQcResponse
  | ShiguangJevGazeQcResponse;

export interface ShiguangJevOrderState {
  readonly prefillLoading: boolean;
  readonly prefill: ShiguangJevPhotoPrefillResponse | null;
  readonly cutoutQcLoading: boolean;
  readonly cutoutQc: ShiguangJevCutoutQcResponse | null;
  readonly gazeQcLoading: boolean;
  readonly gazeQc: ShiguangJevGazeQcResponse | null;
}

export const INITIAL_SHIGUANG_JEV_STATE: ShiguangJevOrderState = {
  prefillLoading: false,
  prefill: null,
  cutoutQcLoading: false,
  cutoutQc: null,
  gazeQcLoading: false,
  gazeQc: null,
};
