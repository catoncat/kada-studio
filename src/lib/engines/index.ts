export {
  type ColorAlgorithm,
  type ColorTransferParams,
  type ColorAlgorithmMeta,
  type LabStats,
  DEFAULT_COLOR_PARAMS,
  COLOR_ALGORITHMS,
  computeSkinWeight,
  computeWhiteNeutralWeight,
  computeBlackNeutralWeight,
  computeSubjectWeight,
  sampleReferenceLabStats,
  applyColorTransfer,
} from "./color-transfer";

export {
  type FaceAlignment,
  type FaceRestoreParams,
  type LabChannelStats,
  type LabRegionStats,
  type LabDeltaSummary,
  type BrushStrokeOptions,
  type CompositeFaceRestoreOptions,
  type CompositeFaceRestoreResult,
  DEFAULT_FACE_RESTORE_PARAMS,
  buildEdgeMapCanvas,
  buildFeatheredEdgeMaskCanvas,
  paintEdgeAwareBrushStroke,
  applyFrequencySeparationHarmonization,
  buildTransformedOriginalLayer,
  compositeFaceRestore,
} from "./face-restore";

export {
  type DividerLine,
  type OuterInsets,
  type GridDetectionResult,
  type GridSlice,
  type NormRect,
  CANDIDATE_GRID_LAYOUTS,
  insertDividerInLargestGap,
  detectImageGrid,
  sliceImageByGrid,
  cropImageByRect,
} from "./grid-crop";

export {
  type PosePoint,
  type BoneConnection,
  type PosePresetId,
  type PoseTemplate,
  type RenderPoseSkeletonOptions,
  type SobelLineArtOptions,
  POSE_KEYPOINT_META,
  POSE_BONE_CONNECTIONS,
  POSE_TEMPLATES,
  buildPoseTemplatePoints,
  mirrorPosePoints,
  drawPoseSkeletonCanvas,
  renderPoseSkeletonDataUrl,
  renderSobelEdgeCanvas,
  extractSobelLineArt,
} from "./pose-sobel";

export {
  type FramingOption,
  type FocalLengthOption,
  type LightQualityOption,
  type SpecialLightEffect,
  type CameraOpticalParams,
  type LightingOpticalParams,
  type CompiledOpticalPrompt,
  DEFAULT_CAMERA_OPTICAL_PARAMS,
  DEFAULT_LIGHTING_OPTICAL_PARAMS,
  CAMERA_AZIMUTH_PRESETS,
  CAMERA_ELEVATION_PRESETS,
  CAMERA_FRAMING_OPTIONS,
  CAMERA_FOCAL_OPTIONS,
  LIGHT_QUALITY_OPTIONS,
  SPECIAL_LIGHT_EFFECT_PRESETS,
  kelvinToRgb,
  lightStageCoordsToAngles,
  lightAnglesToStageCoords,
  compileCameraPrompt,
  compileLightingPrompt,
  compileOpticalPrompt,
} from "./optical-prompt";

export {
  type CompareAlignment,
  type ImageDims,
  type CompareAlignmentResult,
  IDENTITY_COMPARE_ALIGNMENT,
  COMPARE_ALIGN_SCALE_LIMITS,
  isIdentityAlignment,
  computeBaseLayerBox,
  estimateCompareAlignment,
} from "./compare-align";

export {
  type WeightedLabChromaStats,
  type ColorDriftCorrectionPlan,
  type ColorDriftGuardOptions,
  type ColorDriftGuardResult,
  computeWeightedLabChromaStats,
  computeColorDriftCorrection,
  applyLabChromaShiftToPixels,
  stabilizeTextEditColorDrift,
} from "./color-drift-guard";

export type { EngineImageMime } from "./_shared";
