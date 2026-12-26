export type WorkspaceId =
  | "theme"
  | "replicate"
  | "creative"
  | "color"
  | "upscale-crop"
  | "layout-studio"
  | "shiguang";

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

export type AspectRatioOption = "auto" | `${number}:${number}`;

export type ResolutionOption = "1K" | "2K" | "4K";

export type OutputFormatOption = "png" | "jpg" | "webp";

export type AutoSaveSubfolderMode =
  | "fx"
  | "order-workspace"
  | "order"
  | "workspace"
  | "flat";

export type OutputDirPermissionState =
  | "unsupported"
  | "unmounted"
  | "granted"
  | "prompt"
  | "denied";

export interface AutoSaveStatusInfo {
  savedCount: number;
  failedCount: number;
  lastRelativeDir: string;
  lastFilename: string;
  updatedAt: number;
}

export const WORKSPACE_FOLDER_NAME: Record<WorkspaceId, string> = {
  theme: "主题成片",
  replicate: "锁脸复刻",
  creative: "自由创作",
  color: "无损调色",
  "upscale-crop": "超清切图",
  "layout-studio": "特色排版",
  shiguang: "时光对望",
};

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

export type AgentBatchStrategy = "unified" | "grouped" | "per-image";
export type AgentConflictRule = "protect-original" | "reference-first" | "blend";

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
    shortDesc: "文字改图、多图生图、文生图、光学机位与门店主题研发",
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
  {
    id: "layout-studio",
    label: "特色排版",
    shortDesc: "1–5张娃照 × 2:1跨页版式 × 迁移参考，一键出多美姿与文案特色版",
    shortcut: "6",
  },
  {
    id: "shiguang",
    label: "时光对望",
    shortDesc: "21款原色光影墙 × 跨时空对望双图印刷专案（20×25 摆台 + 60×30 相册跨页）",
    shortcut: "7",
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
    lockBoundary: "锁原景人物 · 只迁移光线",
    description: "保留原片人物与背景，按参考图的主光方向、光质与光色重新布光",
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
  { value: "2:1", label: "2:1 相册跨页" },
];

export const RESOLUTION_OPTIONS: { value: ResolutionOption; label: string }[] = [
  { value: "1K", label: "1K 快速小样" },
  { value: "2K", label: "2K 商业精修" },
  { value: "4K", label: "4K 印前超清" },
];

export const MODEL_ALIAS_MAP: Record<string, string> = {
  im_15: "gpt-image-2.6-flare",
  im_17: "gpt-image-2.6-flare",
  im_25_sunburst: "gpt-image-2.6-sunburst",
  im_seedream_pro: "gpt-image-2.6-sunburst",
};

export interface ManagedModelOption {
  name: string;
  kind: "image" | "agent";
  modelId: string;
  outputSizes?: string[];
  deliveryMode?: "proxy" | "direct";
  coolingDown?: boolean;
  pricePerImageMicroCny?: number | null;
  personal?: boolean;
  upstreamModelId?: string;
}

export interface KadaSettings {
  imageModelId: string;
  ratio: AspectRatioOption;
  imageOutputSize?: string;
  resolution: ResolutionOption;
  concurrency: number;
  outputFormat: OutputFormatOption;
  askExportLocation: boolean;
  canvasBg: CanvasBgMode;
  autoSaveToDisk: boolean;
  autoSaveSubfolderMode: AutoSaveSubfolderMode;
  settingsVersion?: number;
}

export const DEFAULT_KADA_SETTINGS: KadaSettings = {
  imageModelId: "auto",
  ratio: "auto",
  resolution: "4K",
  concurrency: 3,
  outputFormat: "jpg",
  askExportLocation: false,
  canvasBg: "dark",
  autoSaveToDisk: true,
  autoSaveSubfolderMode: "fx",
  settingsVersion: 6,
};

export interface PinnedThemeAssignment {
  intentMode: ThemeIntentMode;
  themeId: string;
  themeName: string;
  variantId: string;
  variantName: string;
  referenceUrl: string;
  prompt: string;
  flipHorizontal?: boolean;
  /** 配对来源："auto" 为智能匹配自动分配（可被重新匹配覆盖，也可随时换款或锁定）；缺省或 "manual" 为手动锁定 */
  source?: "manual" | "auto";
  /** 智能匹配依据（构图/姿势/角度/人数简述） */
  matchReason?: string;
}

export function isManuallyPinnedAssignment(
  assignment?: PinnedThemeAssignment | null
): boolean {
  return Boolean(assignment && assignment.source !== "auto");
}

export type AssetSourceKind = "order" | "external";
export type TaskScope = "order" | "scratch";

export interface RawPhotoItem {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
  pinnedAssignment?: PinnedThemeAssignment;
  sourceKind?: AssetSourceKind;
  relativePath?: string;
  hasFileHandle?: boolean;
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
  | "e1-layout-edit"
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
  themeId?: string;
  variantId?: string;
  flipHorizontal?: boolean;
}

export interface DeliverableDiskSavedMeta {
  subdirs: string[];
  filename: string;
  rootName: string;
}

export interface DeliverableRevision {
  revId: string;
  stage: RevisionStage;
  dataUrl: string;
  thumbDataUrl?: string;
  diskSaved?: DeliverableDiskSavedMeta;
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
  scope?: TaskScope;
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
  requestId?: string;
  requiresConfirmation?: boolean;
  batchId?: string;
  batchIndex?: number;
  sourceName?: string;
  sourceItemId?: string;
  originRawId?: string;
  targetDeliverableId?: string;
  previewUrl?: string;
  referenceUrl?: string;
  progress?: string;
  /** 实际发送给上游生图模型的最终提示词（编译后原文，含失败请求） */
  actualPrompt?: string;
  /** 本次请求实际使用的模型 ID */
  modelId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface KadaSessionSnapshot {
  sessionId?: string;
  orderName: string;
  hasOrderDir?: boolean;
  isWatching?: boolean;
  rawPool: RawPhotoItem[];
  identityCard: IdentityCard;
  deliverables: DeliverableCard[];
  scratchDeliverables?: DeliverableCard[];
  updatedAt: number;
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
