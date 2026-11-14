export type WorkspaceId =
  | "theme"
  | "replicate"
  | "creative"
  | "color"
  | "upscale-crop";

export type ThemeIntentMode =
  | "smart-blend"
  | "one-click"
  | "light-color-match"
  | "color-match";

export type CanvasViewMode = "grid" | "loupe";

export type CanvasToolMode =
  | "view"
  | "compare"
  | "face-restore"
  | "inpaint"
  | "crop";

export type CanvasBgMode = "dark" | "neutral" | "light";

export const CANVAS_BG_HEX: Record<CanvasBgMode, string> = {
  dark: "#131315",
  neutral: "#232326",
  light: "#D8D8DC",
};

export type AspectRatioOption =
  | "auto"
  | "1:1"
  | "3:4"
  | "4:3"
  | "9:16"
  | "16:9"
  | "2:3"
  | "3:2";

export type ResolutionOption = "1K" | "2K" | "4K";

export type OutputFormatOption = "png" | "jpg" | "webp";

export type PoseTag = "standing" | "sitting" | "closeup" | "any";

export type IdentitySlotKey = "face" | "full" | "side";

export type RedrawStrengthTier = "soft" | "standard" | "strong";

export type ReferenceMode =
  | "single"
  | "pair"
  | "one-to-many"
  | "multiple"
  | "unified";

export type AgentPromptStyle = "multi-image" | "instruction" | "description";

export interface WorkspaceDescriptor {
  id: WorkspaceId;
  label: string;
  shortDesc: string;
  shortcut: string;
}

export const WORKSPACE_ITEMS: WorkspaceDescriptor[] = [
  {
    id: "theme",
    label: "主题成片",
    shortDesc: "锁客片人衣姿，套商业主题与整单排片",
    shortcut: "1",
  },
  {
    id: "replicate",
    label: "锁脸复刻",
    shortDesc: "三视图身份锚点 × 外部参考样片批量复刻",
    shortcut: "2",
  },
  {
    id: "creative",
    label: "自由创作",
    shortDesc: "多图生图、文生图、光学机位与门店主题研发",
    shortcut: "3",
  },
  {
    id: "color",
    label: "无损调色",
    shortDesc: "本地 CIE Lab / YCbCr 像素级统色与肤色白纱保护",
    shortcut: "4",
  },
  {
    id: "upscale-crop",
    label: "超清切图",
    shortDesc: "2x/4K 超清重绘与 2×2~5×5 宫格自动切片",
    shortcut: "5",
  },
];

export interface ThemeIntentDescriptor {
  id: ThemeIntentMode;
  label: string;
  lockBoundary: string;
  description: string;
}

export const THEME_INTENT_ITEMS: ThemeIntentDescriptor[] = [
  {
    id: "smart-blend",
    label: "智能溶图",
    lockBoundary: "锁人衣姿 · 换三维实景",
    description: "保留人物身份、穿搭与构图景别，自然融入目标场景并匹配环境光影",
  },
  {
    id: "one-click",
    label: "一键同款",
    lockBoundary: "锁人衣姿 · 套商业样片",
    description: "去除参考样片原模特与水印，完整复刻样片场景氛围、布光与影调",
  },
  {
    id: "light-color-match",
    label: "AI 追光",
    lockBoundary: "锁原景人物 · 仅投3D光效",
    description: "保留原片人物与既有背景墙面结构，仅提取并投射参考图光斑与主逆光",
  },
  {
    id: "color-match",
    label: "AI 影调",
    lockBoundary: "锁原景原光 · 胶片级追色",
    description: "不改变人物、景物与布光方向，迁移商业色温反差矩阵并保护通透肤色",
  },
];

export const ASPECT_RATIO_OPTIONS: { value: AspectRatioOption; label: string }[] = [
  { value: "auto", label: "自动原比例" },
  { value: "3:4", label: "3:4 影楼竖幅" },
  { value: "4:3", label: "4:3 标准横幅" },
  { value: "2:3", label: "2:3 全画幅竖" },
  { value: "3:2", label: "3:2 全画幅横" },
  { value: "1:1", label: "1:1 方画幅" },
  { value: "9:16", label: "9:16 全屏竖版" },
  { value: "16:9", label: "16:9 电影宽幅" },
];

export const RESOLUTION_OPTIONS: { value: ResolutionOption; label: string }[] = [
  { value: "1K", label: "1K 快速小样" },
  { value: "2K", label: "2K 商业精修" },
  { value: "4K", label: "4K 印前超清" },
];

export interface ModelOption {
  id: string;
  name: string;
  description: string;
  type: "image" | "text";
}

export const MODEL_ALIAS_MAP: Record<string, string> = {
  im_15: "gemini-nano-banana-2.1",
  im_17: "gpt-image-2.6-flare",
  im_25_sunburst: "gpt-image-2.5-sunburst",
  im_seedream_pro: "gemini-3-pro-image-preview",
};

export const BUILTIN_IMAGE_MODELS: ModelOption[] = [
  {
    id: "gpt-image-2.6-flare",
    name: "Flare 2.6 旗舰版",
    description: "新一代商业精修旗舰模型",
    type: "image",
  },
  {
    id: "gpt-image-2.6-sunburst",
    name: "Sunburst 2.6 旗舰版",
    description: "新一代追光追色与大师级影调",
    type: "image",
  },
  {
    id: "gpt-image-2.5-flare",
    name: "Flare 2.5 质感版",
    description: "自然光晕与通透肤质表现",
    type: "image",
  },
  {
    id: "gpt-image-2.5-sunburst",
    name: "Sunburst 2.5 光影版",
    description: "专精追光追色与影楼商业布光",
    type: "image",
  },
  {
    id: "gpt-image-2",
    name: "GPT Image 2.0",
    description: "强语义理解与局部精细编辑",
    type: "image",
  },
  {
    id: "gemini-nano-banana-2.1",
    name: "KADA 2.1 (Nano Banana)",
    description: "商业摄影修图与风格迁移主力模型",
    type: "image",
  },
  {
    id: "gemini-3.1-flash-image-preview",
    name: "Gemini 3.1 Flash 生图",
    description: "极速高性价比文生图与图生图",
    type: "image",
  },
  {
    id: "gemini-3-pro-image-preview",
    name: "Gemini 3 Pro 精绘版",
    description: "复杂构图、高精度细节与人像质感",
    type: "image",
  },
];

export const BUILTIN_TEXT_MODELS: ModelOption[] = [
  {
    id: "gpt-4o-mini",
    name: "GPT-4o mini (多模态识图)",
    description: "高速低延迟视觉反推与提示词编译",
    type: "text",
  },
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash (视觉导演)",
    description: "细腻光影分析与多轮中文提示词推演",
    type: "text",
  },
  {
    id: "gemini-3.1-flash-image-preview",
    name: "Gemini 3.1 Flash (多模态兼容)",
    description: "单网关免切换视觉理解与识词",
    type: "text",
  },
  {
    id: "gemini-3-pro-image-preview",
    name: "Gemini 3 Pro (深度光影解析)",
    description: "高精度商业摄影布光与构图拆解",
    type: "text",
  },
  {
    id: "gpt-4o",
    name: "GPT-4o (旗舰视觉分析)",
    description: "复杂多参考图角色分工与指令编排",
    type: "text",
  },
];

export interface KadaSettings {
  apiMode: "direct" | "proxy";
  endpoint: string;
  apiKey: string;
  accessCode: string;
  imageModelId: string;
  textModelId: string;
  customModels: string[];
  ratio: AspectRatioOption;
  resolution: ResolutionOption;
  concurrency: number;
  outputFormat: OutputFormatOption;
  canvasBg: CanvasBgMode;
  autoSaveToDisk: boolean;
  settingsSchemaVersion?: number;
}

export const DEFAULT_KADA_SETTINGS: KadaSettings = {
  apiMode: "proxy",
  endpoint: "https://ai.centos.hk/v1",
  apiKey: "",
  accessCode: "",
  imageModelId: "gpt-image-2.6-flare",
  textModelId: "gpt-4o-mini",
  customModels: [],
  ratio: "3:4",
  resolution: "2K",
  concurrency: 3,
  outputFormat: "png",
  canvasBg: "dark",
  autoSaveToDisk: true,
  settingsSchemaVersion: 2,
};

export interface PinnedThemeAssignment {
  intentMode: ThemeIntentMode;
  themeId: string;
  themeName: string;
  variantId: string;
  variantName: string;
  referenceUrl: string;
  prompt: string;
}

export interface RawPhotoItem {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
  pinnedAssignment?: PinnedThemeAssignment;
}

export interface IdentityCard {
  face?: RawPhotoItem;
  full?: RawPhotoItem;
  side?: RawPhotoItem;
}

export type RevisionStage =
  | "e1-gen"
  | "e3-face-restore"
  | "e1-inpaint"
  | "e3-lossless-color"
  | "e1-upscale"
  | "e3-crop";

export interface DeliverableRecipe {
  workspace: WorkspaceId;
  mode: string;
  modelId?: string;
  prompt?: string;
  ratio?: string;
  resolution?: string;
  referenceUrl?: string;
}

export interface DeliverableRevision {
  revId: string;
  stage: RevisionStage;
  dataUrl: string;
  width?: number;
  height?: number;
  label: string;
  recipe: DeliverableRecipe;
  createdAt: number;
}

export interface DeliverableCard {
  id: string;
  title: string;
  sourceName: string;
  originRawId?: string;
  originFaceUrl?: string;
  compareBaseUrl?: string;
  sourceWorkspace: WorkspaceId;
  starred: boolean;
  activeRevIndex: number;
  revisions: DeliverableRevision[];
  createdAt: number;
}

export interface CustomCommercialThemeVariant {
  id: string;
  name: string;
  imageUrl: string;
  referenceDataUrl: string;
  prompt: string;
  poseTag?: PoseTag;
}

export interface CustomCommercialTheme {
  id: string;
  name: string;
  category?: string;
  intentMode: ThemeIntentMode;
  poseTag: PoseTag;
  preferredRatio?: AspectRatioOption;
  variants: CustomCommercialThemeVariant[];
  createdAt: number;
}

export interface KadaThemeBundleFile {
  format: "kada-theme-v1";
  exportedAt: number;
  themes: CustomCommercialTheme[];
}

export type GenerationJobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed";

export interface GenerationJob {
  id: string;
  title: string;
  workspace: WorkspaceId;
  status: GenerationJobStatus;
  error?: string;
  deliverableId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface KadaSessionSnapshot {
  orderName: string;
  rawPool: RawPhotoItem[];
  identityCard: IdentityCard;
  deliverables: DeliverableCard[];
  updatedAt: number;
}

export interface GatewayPingStatus {
  ok: boolean;
  latencyMs: number | null;
  mode: "direct" | "proxy";
  endpoint: string;
  modelCount?: number;
  availableModelIds?: string[];
  accessCodeRequired?: boolean;
  accessCodeVerified?: boolean;
  corsBlocked?: boolean;
  message: string;
  checkedAt: number | null;
}

export interface AgentHistoryMessage {
  role: "user" | "assistant";
  text: string;
  optimizedPrompt?: string;
}

export interface AgentWorkspaceSummary {
  activeTool?: string;
  originalCount?: number;
  referenceCount?: number;
  modelId?: string;
  ratio?: string;
  resolution?: string;
}

export type LocalEditAnnotateTool = "brush" | "rect" | "circle" | "arrow";

export interface LocalEditMarkItem {
  index: number;
  colorName: string;
  colorHex?: string;
  tool: LocalEditAnnotateTool;
  instruction: string;
  referenceIndex?: number;
}

export const SAMPLE_STUDIO_ASSETS = {
  childSeated: {
    url: "/test-samples/01_儿童坐姿_棚拍原图.jpg",
    name: "01_儿童坐姿_棚拍原图.jpg",
  },
  portraitHalf: {
    url: "/test-samples/02_人像半身_平光原图.jpg",
    name: "02_人像半身_平光原图.jpg",
  },
  identityFace: {
    url: "/test-samples/03_样片复刻_人物正面近景.jpg",
    name: "03_样片复刻_人物正面近景.jpg",
  },
  identityFull: {
    url: "/test-samples/04_样片复刻_人物正面全身.jpg",
    name: "04_样片复刻_人物正面全身.jpg",
  },
  identitySide: {
    url: "/test-samples/05_样片复刻_人物侧面半身.jpg",
    name: "05_样片复刻_人物侧面半身.jpg",
  },
  warmCinemaSample: {
    url: "/test-samples/06_暖阳电影感_参考样片与调色源.jpg",
    name: "06_暖阳电影感_参考样片与调色源.jpg",
  },
  nineGridSample: {
    url: "/test-samples/07_九宫格分镜测试图.jpg",
    name: "07_九宫格分镜测试图.jpg",
  },
} as const;
