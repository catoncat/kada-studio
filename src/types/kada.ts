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

export interface GatewayPresetOption {
  id: string;
  label: string;
  endpoint: string;
  hint: string;
}

export const FALLBACK_UPSTREAM_ENDPOINT = "https://api.openai.com/v1";

export const GATEWAY_PRESET_OPTIONS: GatewayPresetOption[] = [
  {
    id: "siliconflow",
    label: "硅基流动",
    endpoint: "https://api.siliconflow.cn/v1",
    hint: "国内直连 · 支持 Kolors / FLUX / Qwen-VL 等",
  },
  {
    id: "volcengine",
    label: "火山方舟",
    endpoint: "https://ark.cn-beijing.volces.com/api/v3",
    hint: "国内直连 · 支持豆包 Seedream / Vision 模型",
  },
  {
    id: "dashscope",
    label: "阿里百炼",
    endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    hint: "国内直连 · OpenAI 兼容模式接口",
  },
  {
    id: "openai",
    label: "OpenAI / 通用中转",
    endpoint: "https://api.openai.com/v1",
    hint: "官方接口，或将域名替换为 NewAPI / OneAPI 中转地址",
  },
];

export const MODEL_ALIAS_MAP: Record<string, string> = {
  im_15: "gpt-image-2.6-flare",
  im_17: "gpt-image-2.6-flare",
  im_25_sunburst: "gpt-image-2.6-sunburst",
  im_seedream_pro: "gpt-image-2.6-sunburst",
};

/**
 * 线上受口令保护实例（设置 `KADA_ACCESS_CODE` 时）默认开放的内置生图模型集合。
 * 本地开源运行（未设 `KADA_ACCESS_CODE`）或填写自有 API Key 时不受此集合限制。
 */
export const HOSTED_QUOTA_IMAGE_MODELS: ModelOption[] = [
  {
    id: "gpt-image-2.6-flare",
    name: "GPT Image 2.6 · Flare",
    description: "商业人像精修与场景光影融合模型",
    type: "image",
  },
  {
    id: "gpt-image-2.6-sunburst",
    name: "GPT Image 2.6 · Sunburst",
    description: "商业布光、追光追色与影调复刻模型",
    type: "image",
  },
];

export const BUILTIN_IMAGE_MODELS: ModelOption[] = [
  {
    id: "gpt-image-1",
    name: "GPT Image 1",
    description: "OpenAI 兼容通用多模态生图与局部重绘模型",
    type: "image",
  },
  ...HOSTED_QUOTA_IMAGE_MODELS,
  {
    id: "Kwai-Kolors/Kolors",
    name: "Kolors 可图",
    description: "硅基流动等国内平台兼容文生图模型",
    type: "image",
  },
  {
    id: "black-forest-labs/FLUX.1-schnell",
    name: "FLUX.1 Schnell",
    description: "高速写实生图模型（支持 OpenAI Images 兼容接口）",
    type: "image",
  },
  {
    id: "doubao-seedream-3-0-t2i-250415",
    name: "豆包 Seedream 3.0",
    description: "火山方舟兼容商业摄影生图模型",
    type: "image",
  },
];

export const ALLOWED_PER_REQUEST_IMAGE_MODEL_IDS = new Set<string>(
  HOSTED_QUOTA_IMAGE_MODELS.map((m) => m.id)
);

export const BUILTIN_TEXT_MODELS: ModelOption[] = [
  {
    id: "gpt-4o-mini",
    name: "GPT-4o mini",
    description: "高速多模态识图与提示词编译",
    type: "text",
  },
  {
    id: "gpt-4o",
    name: "GPT-4o",
    description: "多参考图视觉解析与指令编排",
    type: "text",
  },
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    description: "光影分析与多轮中文提示词推演",
    type: "text",
  },
  {
    id: "Qwen/Qwen2.5-VL-72B-Instruct",
    name: "Qwen2.5-VL 72B",
    description: "国内平台兼容多模态视觉分析与提示词反推",
    type: "text",
  },
];

export const KNOWN_MODEL_LABELS: Record<string, string> = {
  "gpt-image-1": "GPT Image 1",
  "gpt-image-2.6-flare": "GPT Image 2.6 · Flare",
  "gpt-image-2.6-sunburst": "GPT Image 2.6 · Sunburst",
  "gpt-image-2.5-flare": "GPT Image 2.5 · Flare",
  "gpt-image-2.5-sunburst": "GPT Image 2.5 · Sunburst",
  "gpt-image-2": "GPT Image 2.0",
  "Kwai-Kolors/Kolors": "Kolors 可图",
  "black-forest-labs/FLUX.1-schnell": "FLUX.1 Schnell",
  "doubao-seedream-3-0-t2i-250415": "豆包 Seedream 3.0",
  "gpt-4o-mini": "GPT-4o mini",
  "gpt-4o": "GPT-4o",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "Qwen/Qwen2.5-VL-72B-Instruct": "Qwen2.5-VL 72B",
  "local-compiler": "本地提示词编译器",
};

export function formatModelDisplayName(modelId: string): string {
  const clean = (modelId || "").trim();
  if (!clean) return "GPT Image 1";
  const resolved = MODEL_ALIAS_MAP[clean] || clean;
  return KNOWN_MODEL_LABELS[resolved] || resolved;
}

export interface KadaSettings {
  apiMode: "direct" | "proxy";
  endpoint: string;
  apiKey: string;
  accessCode: string;
  imageModelId: string;
  textModelId: string;
  customModels: string[];
  customTextModels?: string[];
  ratio: AspectRatioOption;
  resolution: ResolutionOption;
  concurrency: number;
  outputFormat: OutputFormatOption;
  canvasBg: CanvasBgMode;
  autoSaveToDisk: boolean;
  settingsSchemaVersion?: number;
}

const ENV_DEFAULT_ENDPOINT = (
  process.env.NEXT_PUBLIC_DEFAULT_ENDPOINT || ""
)
  .trim()
  .replace(/\/+$/, "");

const ENV_DEFAULT_IMAGE_MODEL = (
  process.env.NEXT_PUBLIC_DEFAULT_IMAGE_MODEL || "gpt-image-1"
).trim();

const ENV_DEFAULT_TEXT_MODEL = (
  process.env.NEXT_PUBLIC_DEFAULT_TEXT_MODEL || "gpt-4o-mini"
).trim();

export const DEFAULT_KADA_SETTINGS: KadaSettings = {
  apiMode: "proxy",
  endpoint: ENV_DEFAULT_ENDPOINT,
  apiKey: "",
  accessCode: "",
  imageModelId: ENV_DEFAULT_IMAGE_MODEL,
  textModelId: ENV_DEFAULT_TEXT_MODEL,
  customModels: [],
  customTextModels: [],
  ratio: "3:4",
  resolution: "2K",
  concurrency: 3,
  outputFormat: "png",
  canvasBg: "dark",
  autoSaveToDisk: true,
  settingsSchemaVersion: 6,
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
  /** 产生本版本的直接上游输入底图（用于「基于上一版重做」与 `\` 默认对比本步输入；旧数据为空时回退） */
  inputDataUrl?: string;
  /** 产生本版本的直接父版本 revId（v1 为 undefined，v2+ 指向输入源版本 revId） */
  parentRevId?: string;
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
  /** 当前画布正在查看的版本索引（点击旧版胶囊仅更新此字段，绝不篡改交付版） */
  activeRevIndex: number;
  /** ★ 交付版本索引（成片墙缩略图、ZIP 导出、跨模块默认取图使用；旧数据未定义时回退至 revisions.length - 1） */
  deliveryRevIndex?: number;
  revisions: DeliverableRevision[];
  createdAt: number;
}

export function getActiveRevIndex(card: DeliverableCard): number {
  const len = card.revisions.length;
  if (len === 0) return 0;
  return Math.max(0, Math.min(len - 1, card.activeRevIndex ?? 0));
}

export function getActiveRevision(
  card: DeliverableCard | null | undefined
): DeliverableRevision | null {
  if (!card || card.revisions.length === 0) return null;
  return card.revisions[getActiveRevIndex(card)] ?? card.revisions[0] ?? null;
}

export function getDeliveryRevIndex(card: DeliverableCard): number {
  const len = card.revisions.length;
  if (len === 0) return 0;
  const raw = card.deliveryRevIndex ?? len - 1;
  return Math.max(0, Math.min(len - 1, raw));
}

export function getDeliveryRevision(
  card: DeliverableCard | null | undefined
): DeliverableRevision | null {
  if (!card || card.revisions.length === 0) return null;
  return card.revisions[getDeliveryRevIndex(card)] ?? card.revisions[0] ?? null;
}

export type DeliverablePairSourceMode = "continue" | "redo-upstream";

export interface ThemeContinueRelayPayload {
  nonce: string;
  deliverableIds: string[];
  intentMode?: ThemeIntentMode;
  pairMode: DeliverablePairSourceMode;
  /** 单张从特定版本胶囊发起时传入；未传则默认取查看版/交付版 */
  sourceRevIndex?: number;
}

export type CreativeLabRelayPayload =
  | {
      nonce: string;
      role: "main";
      deliverableIds: string[];
      preferredRevIndex?: number;
    }
  | {
      nonce: string;
      role: "raw-main";
      rawIds: string[];
    }
  | {
      nonce: string;
      role: "reference";
      items: Array<{
        name: string;
        dataUrl: string;
      }>;
    };

export interface ReplicateSampleRelayItem {
  name: string;
  dataUrl: string;
  width?: number;
  height?: number;
  originDeliverableId?: string;
}

export interface ReplicateSampleRelayPayload {
  nonce: string;
  items: ReplicateSampleRelayItem[];
}

export interface ColorReferenceRelayPayload {
  nonce: string;
  name: string;
  dataUrl: string;
}

export interface GridCropRelayPayload {
  nonce: string;
  name: string;
  dataUrl: string;
  originDeliverableId?: string;
  originRawId?: string;
  originFaceUrl?: string;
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
  allowedBuiltinModelIds?: string[];
  serverDefaultImageModel?: string;
  serverDefaultTextModel?: string;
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
  girlPrincess: {
    url: "/test-samples/02_女童公主裙_皇冠站姿棚拍.jpg",
    name: "02_女童公主裙_皇冠站姿棚拍.jpg",
  },
  girlHanfu: {
    url: "/test-samples/03_女童花神_古风汉服棚拍.jpg",
    name: "03_女童花神_古风汉服棚拍.jpg",
  },
  boyGuofeng: {
    url: "/test-samples/04_男童国风_少爷衫站姿棚拍.jpg",
    name: "04_男童国风_少爷衫站姿棚拍.jpg",
  },
  boyBritish: {
    url: "/test-samples/05_男童英伦_背带裤坐姿棚拍.jpg",
    name: "05_男童英伦_背带裤坐姿棚拍.jpg",
  },
  girlAngel: {
    url: "/test-samples/06_女童天使纱裙_仙气站姿棚拍.jpg",
    name: "06_女童天使纱裙_仙气站姿棚拍.jpg",
  },
  babyKnit: {
    url: "/test-samples/07_周岁萌宝_针织趴姿棚拍.jpg",
    name: "07_周岁萌宝_针织趴姿棚拍.jpg",
  },
  momDaughter: {
    url: "/test-samples/08_母女亲子_白纱礼服棚拍.jpg",
    name: "08_母女亲子_白纱礼服棚拍.jpg",
  },
  portraitHalf: {
    url: "/test-samples/03_女童花神_古风汉服棚拍.jpg",
    name: "03_女童花神_古风汉服棚拍.jpg",
  },
  identityFace: {
    url: "/test-samples/09_锁脸档案_女童正面近景.jpg",
    name: "09_锁脸档案_女童正面近景.jpg",
  },
  identityFull: {
    url: "/test-samples/10_锁脸档案_女童正面全身.jpg",
    name: "10_锁脸档案_女童正面全身.jpg",
  },
  identitySide: {
    url: "/test-samples/11_锁脸档案_女童侧面半身.jpg",
    name: "11_锁脸档案_女童侧面半身.jpg",
  },
  warmCinemaSample: {
    url: "/test-samples/12_儿童外景_暖阳电影感调色源.jpg",
    name: "12_儿童外景_暖阳电影感调色源.jpg",
  },
  nineGridSample: {
    url: "/test-samples/13_儿童表情抓拍_九宫格分镜测试图.jpg",
    name: "13_儿童表情抓拍_九宫格分镜测试图.jpg",
  },
} as const;

export const SAMPLE_STUDIO_RAW_LIST = [
  SAMPLE_STUDIO_ASSETS.childSeated,
  SAMPLE_STUDIO_ASSETS.girlPrincess,
  SAMPLE_STUDIO_ASSETS.girlHanfu,
  SAMPLE_STUDIO_ASSETS.boyGuofeng,
  SAMPLE_STUDIO_ASSETS.boyBritish,
  SAMPLE_STUDIO_ASSETS.girlAngel,
  SAMPLE_STUDIO_ASSETS.babyKnit,
  SAMPLE_STUDIO_ASSETS.momDaughter,
] as const;

export const LEGACY_ADULT_DEMO_NAMES = new Set<string>([
  "02_人像半身_平光原图.jpg",
  "03_样片复刻_人物正面近景.jpg",
  "04_样片复刻_人物正面全身.jpg",
  "05_样片复刻_人物侧面半身.jpg",
]);
