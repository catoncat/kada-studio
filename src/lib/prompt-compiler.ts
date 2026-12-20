import {
  MODEL_ALIAS_MAP,
  type AgentBatchStrategy,
  type AgentConflictRule,
  type AgentHistoryMessage,
  type AgentPromptStyle,
  type AgentWorkspaceSummary,
  type LocalEditAnnotateTool,
  type LocalEditMarkItem,
  type RedrawStrengthTier,
} from "@/types/kada";
import {
  ANTI_BEAUTY_FACE_CLAUSE,
  compileCreativeGuardrailBlock,
  isCreativeFaceLockEnabled,
  normalizeCreativeGuardrails,
  promptExplicitlyRequestsColorShift,
  type CreativeGuardrailId,
} from "@/lib/creative-guardrails";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatCompletionMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface CompileGenerationRequest {
  mode?: string;
  prompt?: string;
  sourceDataUrl?: string;
  referenceDataUrl?: string;
  referenceDataUrls?: string[];
  sourceLabel?: string;
  referenceLabels?: string[];
  referenceMode?: string;
  scale?: string;
  redrawStrength?: RedrawStrengthTier;
  keepFaceFidelity?: boolean;
  identityLock?: "balanced" | "strict";
  creativeGuardrails?: CreativeGuardrailId[];
  enhanceTexture?: boolean;
  isLocalEdit?: boolean;
  localEditMarks?: LocalEditMarkItem[];
  ratio?: string;
  size?: string;
  resolution?: string;
  modelId?: string;
}

export interface CompiledGenerationPayload {
  model: string;
  finalPrompt: string;
  messages: ChatCompletionMessage[];
  hasSource: boolean;
  refCount: number;
}

export interface CompileAgentRequest {
  mode?: "chat" | "ref-analyze" | "batch-ref-analyze" | string;
  message?: string;
  originalImageDataUrls?: string[];
  referenceImageDataUrls?: string[];
  currentPrompt?: string;
  history?: AgentHistoryMessage[];
  promptStyle?: AgentPromptStyle;
  batchStrategy?: AgentBatchStrategy;
  conflictRule?: AgentConflictRule;
  workspaceSummary?: AgentWorkspaceSummary;
}

export interface CompiledAgentPayload {
  messages: ChatCompletionMessage[];
  isBatchRefAnalyze: boolean;
  effectivePromptStyle: AgentPromptStyle;
  sanitizedHistory: AgentHistoryMessage[];
  attachedOriginals: string[];
  attachedRefs: string[];
}

export const MAX_AGENT_IMAGES_PER_TURN = 6;
export const MAX_AGENT_HISTORY_MESSAGES = 20;

export const LOCAL_EDIT_MARK_PALETTE: { hex: string; name: string }[] = [
  { hex: "#EF4444", name: "红色" },
  { hex: "#3B82F6", name: "蓝色" },
  { hex: "#10B981", name: "绿色" },
  { hex: "#F59E0B", name: "黄色" },
  { hex: "#EC4899", name: "洋红" },
  { hex: "#06B6D4", name: "青色" },
];

export const MODE_SYSTEM_PROMPTS: Record<string, string> = {
  "smart-blend":
    "【输入角色】第1张图为待融合原图主体，第2张图为目标场景参考图。\n【核心要求】以第1张原图为唯一主体基准：原位保留人物身份、脸型轮廓、五官比例、发型发际线、表情神态、自然人物比例、姿态动作与身体朝向、服饰细节及原构图景别不变。\n【姿态与直立朝向锁定】以第1张原图人物的身体中轴与重心为基准：保持原图人物的朝向、站姿坐姿、手势与姿态结构不变；第2张参考图仅提供场景、光线、色彩与氛围，不迁移参考图人物姿态或动作。\n移除第2张参考图中的原有人物、文字与水印（保留场景中的自然景物与环境道具），将原图主体自然融入第2张图的三维空间环境中，并匹配参考场景的主光方向、光比、明暗层次、环境反光、地面接触阴影与色温氛围。保留自然肤质纹理与清晰发丝边缘，不继承参考图的低清噪点或柔焦发虚，保持主体商业摄影级光学锐度。",
  "one-click":
    "【输入角色】第1张图为待处理原图主体，第2张图为同款效果参考样片。\n【核心要求】保持第1张原图人物的身份特征、脸部五官、表情神态、发型配饰、衣服版型材质、姿态动作与自然人物比例及原始景别一致。\n【姿态与直立朝向锁定】以第1张原图人物的身体中轴与重心为基准：保持原图人物的朝向、站姿坐姿、手势与姿态结构不变；第2张参考样片仅提供场景、光线、色彩与氛围，不迁移参考样片人物姿态或动作。\n移除第2张参考图中的原有人物、文字、Logo与水印，将原图主体自然融入第2张图同款的场景氛围中，完整复刻其光线种类（逆光/侧光/轮廓光）、光比、明暗层次、光效辉光氛围与商业摄影色彩风格。若有平面布景元素需转为写实立体空间，不继承参考样片的柔焦雾化或低清压缩，保留商业摄影级光学锐度、自然肤质纹理与清晰发丝细节。",
  "light-color-match":
    "【输入角色】第1张图是待追光原图，是画面内容、构图与清晰度的唯一基准；第2张图只提供光线。\n【任务】读出第2张图的光：主光方向与高度、光质软硬、逆光与轮廓光、明暗光比、光的冷暖；把这套光按真实光路打到第1张图已有的人物、服装、道具与背景上。\n【只改光，不改物】第1张图中每个物体的固有颜色、材质、形状、位置与整体构图保持不变，画面变化只能来自光：受光与背光的明暗、光色染色、高光、阴影与投影。只迁移第2张图中实际存在的光，不新增参考图里没有的光源或光效；第2张图中的人物、物体、背景、颜色与图案都不属于光，不得进入结果。\n【人物与几何】第1张图中每一位人物主体的脸型五官、表情眼神、发型、自然姿态与服饰材质，以及所有物体的轮廓与位置，都与原图保持原位一致；不缩放、不裁切、不拉伸。\n【画质】保留第1张原片的光学锐度、真实肌理与清晰发丝织物细节，不迁移第2张图的柔焦、雾化或噪点。",
  "color-match":
    "【输入角色】第1张图为待追色高清原图，第2张图为色调参考图。\n【核心要求】以第1张原图为主体、构图、人物五官身份、服装细节、背景物体、既有光影方向与光学锐度保持不变，不迁移第2张图中的人物、景物或柔焦效果。仅提取并迁移第2张参考图的商业调色矩阵：整体色温冷暖、影调反差曲线、高光与阴影分离色调、胶片质感及色彩饱和度关系；保护人物面部肤色通透自然、无偏色脏色，完整保留原片清晰发丝、织物与自然肤质细节。",
  "high-definition-redraw":
    "【输入角色】第1张图为待高清重绘的原图。\n【核心要求】严格保持原图构图、人物五官神态、发型服饰与既有光影色温一致，执行商业精修级超清光学纹理重建，消除低清模糊、噪点与压缩伪影，还原清晰眼神、自然肤质纹理、细腻发丝与真实织物材质，保持自然真实摄影质感。",
  "text-edit":
    "【输入角色】第1张图为待修改的高清原图底片（无参考图，仅按下方文字指令执行原位无损编辑）。\n【原位保真】原位保留第1张原片中每位人物主体的面部轮廓、眉眼眼神、原始表情神态与发型服饰不变。\n【编辑边界】仅在人物面部以外的环境、前后景或指定局部执行编辑，匹配原图主光方向、景深层次与商业摄影光学锐度；新增雪花、星光、光斑、花瓣等氛围元素仅位于面部之外的前后景空间，保持面部清晰完整；除文字明确要求改色调外，保持原图整体白平衡、冷暖色温与人物肤色基准一致。",
};

const TEXT_EDIT_UNLOCKED_SYSTEM_PROMPT =
  "【输入角色】第1张图为待修改的高清原图底片（无需参考图，仅依据下方文字指令直接改图）。\n【核心要求】以第1张原图为构图景别、主体比例与光学清晰度的基准，精准执行下方用户文字修改指令（允许按指令调整人物表情、妆容、光影色调、氛围特效、背景环境或指定局部），同时保持未提及区域的服饰材质、动作姿态与背景细节自然一致，保留商业摄影级光学锐度与真实质感。";

const THEME_GENERATION_MODES: ReadonlySet<string> = new Set([
  "one-click",
  "smart-blend",
  "light-color-match",
  "color-match",
]);

const THEME_SUBJECT_GUARDRAIL_MODES: ReadonlySet<string> = new Set([
  "one-click",
  "smart-blend",
]);

const THEME_REFERENCE_SCALE_CONFLICT_RE =
  /[\s，,；;]*人物比例为参考图(?=[，,。；;\s]|$)/g;

/**
 * 上游主题词里的「人物比例为参考图」常与同句「保持身体比例不变」冲突：
 * 统一改写为只参考画面占位大小、必须保持原片人物自身比例。
 */
export function normalizeThemeSubjectPrompt(prompt: string): string {
  return prompt.replace(
    THEME_REFERENCE_SCALE_CONFLICT_RE,
    "，人物在画面中的占位大小可参考参考图构图等比缩放，同时保持原片人物的自然人物比例、姿态结构与五官神态不变"
  );
}

export function buildThemeSubjectFidelityGuardrail(
  hasReference = true
): string {
  const referenceClause = hasReference
    ? "参考图仅提供场景环境、背景、光线、色彩与氛围，不包含参考图人物身份，不拉伸或压扁原片人物。"
    : "";
  return (
    "【原片人物保真约束】" +
    "第1张原片是人物身份的唯一基准：严格保持第1张原片每位人物主体的面部轮廓、五官神态、自然体态比例与真实身份一致。" +
    ANTI_BEAUTY_FACE_CLAUSE +
    "。" +
    "主题可按需求调整动作与场景氛围，始终保持原片人物自然比例与身份一致。" +
    referenceClause
  );
}

export function buildPortraitFaceFidelityGuardrail(): string {
  return (
    "【人像五官与神态保真】原位保留第1张原片每位人物主体的面部轮廓、眉眼眼神、原始微表情与妆饰细节一致，特效仅作用于面部之外的环境与前后景；" +
    ANTI_BEAUTY_FACE_CLAUSE +
    "。"
  );
}

export function buildColorConsistencyGuardrail(): string {
  return "【白平衡与同组色彩一致红线】严格以第1张原图的白平衡、冷暖色温、雪景/浅色背景中性色基准与人物自然肤色为全局锚点：严禁擅自施加暖黄滤镜、整体偏暖或异常色偏，确保同组批量改图每张成片色调高度统一且贴近原片。";
}

export function resolveModelId(modelId?: string): string {
  const cleaned = (modelId || "").trim() || "gpt-image-1";
  return MODEL_ALIAS_MAP[cleaned] || cleaned;
}

export function isOpenAiImagesModel(modelId?: string): boolean {
  const id = (modelId || "").trim();
  if (!id || /gemini|gpt-4o/i.test(id)) return false;
  return (
    /^(gpt-image|dall-e|flux|sdxl|stable-diffusion|ideogram|recraft|imagen|cogview|wanx|seedream|doubao-seedream)/i.test(
      id
    ) ||
    /(?:^|\/)(?:gpt-image|flux|kolors|qwen-image|stable-diffusion|sdxl|hunyuan-image)/i.test(
      id
    )
  );
}

export function shouldRerouteChatErrorToImagesApi(
  status: number,
  errorText: string
): boolean {
  if (status !== 400 && status !== 404 && status !== 405) return false;
  const lower = (errorText || "").toLowerCase();
  return (
    lower.includes("not supported on the chat completions endpoint") ||
    lower.includes("not a chat model") ||
    lower.includes("does not support chat") ||
    lower.includes("images/edits") ||
    lower.includes("images/generations") ||
    lower.includes("不支持对话") ||
    lower.includes("仅支持文生图")
  );
}

export function buildOpenAiImagesEditPrompt(options: {
  finalPrompt: string;
  hasSource: boolean;
  refCount: number;
  mode?: string;
  isLocalEdit?: boolean;
  keepFaceFidelity?: boolean;
  lockColor?: boolean;
}): string {
  const {
    finalPrompt,
    hasSource,
    refCount,
    mode,
    isLocalEdit,
    keepFaceFidelity,
    lockColor,
  } = options;
  const total = (hasSource ? 1 : 0) + refCount;
  if (total === 0) return finalPrompt;

  const faceLockEnabled = keepFaceFidelity !== false;
  const colorLockEnabled = lockColor !== false;

  if (
    mode === "special-layout" ||
    mode === "layout-copy-edit" ||
    mode === "layout-palette-edit" ||
    mode === "region-crop-edit" ||
    mode === "shiguang-cutout"
  ) {
    return finalPrompt;
  }

  if (mode === "text-edit" && hasSource && refCount === 0) {
    const colorClause = colorLockEnabled
      ? "，保持原图白平衡、冷暖色温与人物肤色基准一致"
      : "";
    if (!faceLockEnabled) {
      return colorLockEnabled
        ? `第1张图为高清商业人像底片（保持原图整体白平衡与冷暖色温基准不变）；${finalPrompt}`
        : finalPrompt;
    }
    return `第1张图为原位无损编辑底片（每位人物的面部轮廓、眼神、原始微表情与神态细节保持原位一致${colorClause}，仅按指令编辑面部以外的环境或局部）；${finalPrompt}`;
  }

  if (mode === "sample-replication" && hasSource && refCount > 0) {
    const refRange = refCount === 1 ? "第2张图" : `第2..${1 + refCount}张图`;
    return `第1张图为目标构图/姿态/光影参考样片（严禁保留样片原模特五官），${refRange}为当前客户真实人物身份底片（唯一锁脸基准）；${finalPrompt}`;
  }

  if (isLocalEdit && hasSource && refCount > 0) {
    const extraDesc =
      refCount > 1 ? `，第3..${1 + refCount}张图为局部元素融合参考图` : "";
    return `第1张图为干净无涂抹原始底片（唯一身份与未修改区域像素基准），第2张图为局部标注导航图（仅读取选区与编号，严禁将涂鸦圆点线框带入成片）${extraDesc}；${finalPrompt}`;
  }

  if (mode === "light-color-match" && hasSource && refCount > 0) {
    const refRange = refCount === 1 ? "第2张图" : `第2..${1 + refCount}张图`;
    return `第1张图为待追光原图（画面内容、构图、五官与清晰度的唯一基准），${refRange}只提供光线（只迁移光，不迁移其中的人物、物体、背景与颜色）；${finalPrompt}`;
  }

  if (mode === "color-match" && hasSource && refCount > 0) {
    const refRange = refCount === 1 ? "第2张图" : `第2..${1 + refCount}张图`;
    return `第1张图为高清商业人像底片（唯一人物五官、构图布光与光学锐度基准），${refRange}仅为商业调色参考图（只提取色温影调与色彩曲线，严禁迁移参考图的柔焦模糊、低清画质或景物人物）；${finalPrompt}`;
  }

  if (THEME_GENERATION_MODES.has(mode || "") && hasSource && refCount > 0) {
    const refRange = refCount === 1 ? "第2张图" : `第2..${1 + refCount}张图`;
    if (!faceLockEnabled) {
      return `第1张图为原片主体基准，${refRange}为场景/光线/色彩氛围参考图；${finalPrompt}`;
    }
    return `第1张图为唯一人物与原片基准（严格保持原片人物五官轮廓、自然体态比例与真实身份一致），${refRange}仅为场景、光线与色彩氛围参考图（不包含参考图人物身份，不继承参考图的低清模糊或柔焦发虚）；${finalPrompt}`;
  }

  if (hasSource && refCount > 0) {
    const refRange = refCount === 1 ? "第2张图" : `第2..${1 + refCount}张图`;
    if (!faceLockEnabled) {
      return `第1张图为高清原始底片（保持构图基准与商业摄影级光学锐度），${refRange}为风格/光影/样片参考图（严禁继承参考图的低清模糊或柔焦发虚）；${finalPrompt}`;
    }
    return `第1张图为高清原始人物底片（严格 1:1 锁定五官身份、表情神态、远景小脸清晰度、主体细节与商业摄影级光学锐度，严禁重绘变形人脸），${refRange}为风格/光影/样片参考图（严禁继承参考图的低清模糊或柔焦发虚）；${finalPrompt}`;
  }

  if (hasSource && refCount === 0) {
    if (!faceLockEnabled) return finalPrompt;
    return `基于第1张原图（严格 1:1 保持人物五官骨相、表情神态、头身与肢体比例及主体构图一致性，严禁重绘变形人脸）执行：${finalPrompt}`;
  }

  const onlyRefRange =
    refCount === 1 ? "第1张参考图" : `第1..${refCount}张参考图`;
  return `结合${onlyRefRange}的视觉元素执行：${finalPrompt}`;
}

export function buildSampleReplicationPrompt(
  hasSource: boolean,
  refCount: number,
  referenceLabels?: string[],
  identityLock?: string
): string {
  const lines: string[] = ["【输入图片角色锁定】"];
  if (hasSource) {
    lines.push(
      "- 第1张图【参考样片】：仅作为构图景别、机位透视、人物动作姿态、服装场景布景、光影氛围与商业色调的严格复刻模板；严禁保留或混入该样片中模特的脸型、五官身份与年龄特征。"
    );
  }
  const slotDefaults = [
    "人物正面脸照（核心身份唯一锁脸基准：严格锁定其脸型骨相、眉眼鼻唇间距比例、五官特征、神态气质与年龄感）",
    "人物正面全身照（优先参考其头身比例、体态骨架、肤色基准及发型发长）",
    "人物侧面照（辅助补全下颌线轮廓、鼻梁高度、颅顶与侧脸立体骨相结构）",
  ];
  const offset = hasSource ? 2 : 1;
  for (let i = 0; i < refCount; i++) {
    const customLabel = referenceLabels?.[i]?.trim();
    const desc =
      customLabel ||
      slotDefaults[i] ||
      "当前人物补充参考照（共同约束保持同一人身份一致性）";
    lines.push(`- 第${offset + i}张图【当前人物原图${i + 1}】：${desc}。`);
  }
  if (identityLock === "strict") {
    lines.push(
      "【身份锁定：严格档】人物原图中的脸型骨相、五官大小与间距、眼鼻嘴特征、发际线、发型发色、年龄感与头身比为最高优先级，必须与人物原图保持一致；样片只提供构图、机位、姿势、服装、场景与光影。两者冲突时以人物原图为准，宁可减弱样片的造型效果，也不得改变人物身份。严禁任何美颜式改写：不放大眼睛、不垫高鼻梁、不瘦脸缩脸、不收窄下颌线，不生成陌生人脸。"
    );
  }
  lines.push(
    "【样片复刻生成准则】",
    "1. 将第1张参考样片中的人物精准替换为后续人物原图中的同一人物，实现身份高保真移植。",
    "2. 完整保留第1张参考样片的构图景别、机位角度、人物动作姿势、背景环境、光影结构与色彩影调；若样片为多人或含杂物，严格保持单人主体且不出现样片原人脸残留。",
    "3. 严禁输出双脸重影、五官拼贴错位、分屏对比图、边框文字或水印，确保面部受光方向与参考样片环境光影完全一致、皮肤纹理自然真实。"
  );
  return lines.join("\n");
}

export function normalizeAtMentions(
  prompt: string,
  hasSource: boolean,
  refCount: number
): string {
  if (!prompt.trim()) return prompt;
  let normalized = prompt;
  // @原图 或 @原图1 -> 第1张图（原图）
  normalized = normalized.replace(/@原图(\d*)/g, (_m, idxStr: string) => {
    if (!hasSource) return _m;
    const idx = idxStr ? Number(idxStr) : 1;
    return idx === 1 ? "第1张图（原图）" : `第${idx}张图`;
  });
  // @参考图N -> 第(hasSource ? N+1 : N)张图（参考图N）
  normalized = normalized.replace(/@参考图(\d+)/g, (_m, idxStr: string) => {
    const refIdx = Number(idxStr);
    if (!Number.isFinite(refIdx) || refIdx < 1 || refIdx > Math.max(refCount, 1)) {
      return `参考图${idxStr}`;
    }
    const imgPos = hasSource ? refIdx + 1 : refIdx;
    return `第${imgPos}张图（参考图${refIdx}）`;
  });
  // @图片N / @图N -> 第N张图
  normalized = normalized.replace(/@图片?(\d+)/g, (_m, idxStr: string) => {
    const pos = Number(idxStr);
    return Number.isFinite(pos) && pos >= 1 ? `第${pos}张图` : _m;
  });
  return normalized;
}

export const normalizeMentionTokens = normalizeAtMentions;

export function buildImageIndexLegend(options: {
  hasSource: boolean;
  refCount: number;
  sourceLabel?: string;
  referenceLabels?: string[];
  isLocalEdit?: boolean;
}): string {
  const { hasSource, refCount, sourceLabel, referenceLabels, isLocalEdit } = options;
  const total = (hasSource ? 1 : 0) + refCount;
  if (total === 0) return "";
  const hasCustomLabels = Boolean(
    sourceLabel?.trim() || referenceLabels?.some((l) => l?.trim())
  );
  if (!hasCustomLabels && !isLocalEdit && total <= 1) return "";

  const lines: string[] = ["【输入图片位置索引】"];
  if (hasSource) {
    lines.push(
      `- 第1张图：${
        sourceLabel?.trim() ||
        (isLocalEdit
          ? "待编辑原图（干净无涂抹底图，唯一内容与身份基准）"
          : "原图主体")
      }`
    );
  }
  const refStart = hasSource ? 2 : 1;
  for (let i = 0; i < refCount; i++) {
    const label =
      referenceLabels?.[i]?.trim() ||
      (isLocalEdit && i === 0
        ? "局部标注导航图（仅用于读取彩色编号标尺、选区轮廓与箭头方向；严禁将图中的数字圆点、线框、色块涂鸦复制到输出图上）"
        : `参考图${i + 1}`);
    lines.push(`- 第${refStart + i}张图：${label}`);
  }
  return lines.join("\n");
}

export function buildReferenceModeHint(referenceMode?: string): string {
  switch (referenceMode) {
    case "single":
    case "unified":
      return "【多图参考模式：统一参考】所有传入参考图共同作用于当前原图，请综合提取其指定元素/风格并保持主体一致性。";
    case "pair":
    case "one-to-one":
      return "【多图参考模式：一对一匹配】当前原图与对应参考图严格一一对应融合或局部替换。";
    case "one-to-many":
      return "【多图参考模式：一对多变体】保持原图核心主体与基准，按当前对应的参考图氛围/构图/风格生成一致变体。";
    case "multiple":
      return "【多图参考模式：多参考组合】仅按提示词中 @ 或第N张图 的显式指代分工提取各参考图元素，避免未指代元素互相串扰。";
    default:
      return "";
  }
}

export function buildLocalEditStructuredPrompt(
  marks: LocalEditMarkItem[],
  extraReferenceNames: string[] = []
): string {
  if (marks.length === 0) return "";
  const toolNameMap: Record<LocalEditAnnotateTool, string> = {
    brush: "画笔涂抹",
    rect: "矩形框选",
    circle: "圆形圈选",
    arrow: "箭头指示",
  };

  const lines = marks.map((m) => {
    const req = m.instruction.trim() || "对该标注区域进行自然精修与细节优化";
    const refIdx =
      typeof m.referenceIndex === "number" && m.referenceIndex >= 0
        ? m.referenceIndex
        : -1;
    const refTag =
      refIdx >= 0
        ? `（局部融合参考：第${refIdx + 3}张图 / 参考图${refIdx + 1}）`
        : "";
    return `${m.index}. [${m.colorName}${toolNameMap[m.tool]} #${m.index}]${refTag} ${req}`;
  });

  const refLegend =
    extraReferenceNames.length > 0
      ? `\n${extraReferenceNames
          .map(
            (name, idx) =>
              `- 第${idx + 3}张图：参考图${idx + 1}（${name}，仅用于对应标注点位指定的服饰/配饰/背景/风格元素提取）`
          )
          .join("\n")}`
      : "";

  return [
    "[局部修改标注]",
    "【图片角色说明】",
    "- 第1张图：干净无标注底图（唯一内容、人物身份与未改区域像素基准）",
    "- 第2张图：局部标注导航图（仅用于定位下方编号对应的坐标区域与箭头指向）" + refLegend,
    "【局部修改清单】",
    ...lines,
    "【严格约束】",
    "1. 仅按上述编号对应位置与要求修改局部内容，未标注区域的构图、人物五官、光线与背景严格保持与第1张图完全一致。",
    "2. 严禁将第2张图中的彩色数字圆点、线框、圆圈、箭头或半透明色块复制到最终输出图中，边缘自然无痕融合。",
  ].join("\n");
}

export function buildHighDefRedrawDirectives(options: {
  scale?: string;
  redrawStrength?: RedrawStrengthTier;
  keepFaceFidelity?: boolean;
  creativeGuardrails?: CreativeGuardrailId[];
  enhanceTexture?: boolean;
}): string[] {
  const { scale, redrawStrength, keepFaceFidelity, enhanceTexture } = options;
  const clauses: string[] = [];

  if (scale) {
    clauses.push(`目标放大倍率：${scale}，保持原有构图与画面主体等比超清重建。`);
  }

  if (redrawStrength === "soft") {
    clauses.push(
      "重绘档位：柔和保真档（轻度消除噪点与压缩伪影，最大限度维持原图光影层次与细腻过渡，禁止过度生成额外纹理）。"
    );
  } else if (redrawStrength === "standard") {
    clauses.push(
      "重绘档位：标准精修档（均衡修复模糊与低清伪影，自然重建清晰人像肤质、眉眼与衣物细节）。"
    );
  } else if (redrawStrength === "strong") {
    clauses.push(
      "重绘档位：深度超清档（高密度重构微距级皮肤毛孔纹理、根根分明发丝边缘、清澈虹膜眼神光与高定织物肌理）。"
    );
  }

  if (keepFaceFidelity) {
    clauses.push(
      "五官保真约束：严格保持原图人物面部骨相结构、五官间距比例与微妙神态不发生任何漂移。"
    );
  }

  if (enhanceTexture) {
    clauses.push(
      "质感增强约束：精细还原真实人类皮肤毛孔肌理、发丝光泽与服装面料物理质感，杜绝磨皮塑料感。"
    );
  }

  return clauses;
}

/**
 * 100% 前后端同源生图提示词与多模态消息编译器。
 * 生图代理复用这里的商业锁脸、光影和局部编辑指令。
 */
export function compileGenerationMessages(
  req: CompileGenerationRequest
): CompiledGenerationPayload {
  const {
    mode = "image",
    prompt = "",
    sourceDataUrl,
    referenceDataUrl,
    referenceDataUrls = [],
    sourceLabel,
    referenceLabels,
    referenceMode,
    scale,
    redrawStrength,
    keepFaceFidelity,
    identityLock,
    creativeGuardrails,
    enhanceTexture,
    isLocalEdit = false,
    localEditMarks,
    ratio = "auto",
    size,
    resolution,
    modelId = "gpt-image-2.6-flare",
  } = req;

  const model = resolveModelId(modelId);
  const cleanSource = (sourceDataUrl || "").trim();
  const rawRefs =
    referenceDataUrls.length > 0
      ? referenceDataUrls
      : referenceDataUrl
        ? [referenceDataUrl]
        : [];
  const cleanRefs = rawRefs
    .map((u) => (u || "").trim())
    .filter(Boolean)
    .slice(0, 6);

  const hasSource = Boolean(cleanSource);
  const hasExplicitGuardrails = Array.isArray(creativeGuardrails);
  const normalizedGuardrails = hasExplicitGuardrails
    ? normalizeCreativeGuardrails(creativeGuardrails)
    : [];
  const faceLockEnabled = isCreativeFaceLockEnabled(
    creativeGuardrails,
    keepFaceFidelity
  );
  const instructionParts: string[] = [];

  const modePrompt =
    mode === "sample-replication"
      ? buildSampleReplicationPrompt(
          hasSource,
          cleanRefs.length,
          referenceLabels,
          identityLock
        )
      : mode === "text-edit" && !faceLockEnabled
        ? TEXT_EDIT_UNLOCKED_SYSTEM_PROMPT
        : MODE_SYSTEM_PROMPTS[mode];

  const isSelfContainedStructuredMode =
    mode === "special-layout" ||
    mode === "layout-copy-edit" ||
    mode === "layout-palette-edit" ||
    mode === "region-crop-edit" ||
    mode === "shiguang-cutout";

  if (isSelfContainedStructuredMode) {
    // 特色排版、改文案、调配色与本地坐标裁切编辑自带精确的 1-based 图片角色与约束说明
  } else if (modePrompt) {
    instructionParts.push(modePrompt);
  } else if (isLocalEdit) {
    instructionParts.push(
      "【局部涂抹重绘模式】第1张图为待修干净原图（唯一内容、身份与背景基准），第2张图为局部标注导航图（仅用于指示涂抹区域、编号位置与箭头指向）。请严格仅按标注编号与指令编辑对应局部；未标注区域必须与第1张原图保持像素级构图、五官、光影一致，严禁将任何彩色编号圆点、矩形框、圆圈或箭头复制到输出图中。"
    );
    const legend = buildImageIndexLegend({
      hasSource,
      refCount: cleanRefs.length,
      sourceLabel,
      referenceLabels,
      isLocalEdit: true,
    });
    if (legend) instructionParts.push(legend);
  } else {
    if (hasSource) {
      instructionParts.push(
        faceLockEnabled
          ? "请以第1张原图为主体、人物五官身份与编辑基准进行图像生成：严格 1:1 锁定原图人物骨相脸型、眉眼鼻唇、表情神态与远景/全身小脸清晰度不变，严禁重绘或变形人脸。"
          : "请以第1张原图为主体与编辑基准进行图像生成。"
      );
    }
    const legend = buildImageIndexLegend({
      hasSource,
      refCount: cleanRefs.length,
      sourceLabel,
      referenceLabels,
    });
    if (legend) {
      instructionParts.push(legend);
    } else if (cleanRefs.length > 0) {
      instructionParts.push(
        `后面的 ${cleanRefs.length} 张图片（第${hasSource ? 2 : 1}至第${
          (hasSource ? 1 : 0) + cleanRefs.length
        }张图）为参考图，请按指令提取其人物、场景、光线、造型或色调元素。`
      );
    }
    const modeHint = buildReferenceModeHint(referenceMode);
    if (modeHint) instructionParts.push(modeHint);
  }

  const structuredMarksText =
    isLocalEdit && localEditMarks && localEditMarks.length > 0 && !prompt.includes("[局部修改标注]")
      ? buildLocalEditStructuredPrompt(localEditMarks)
      : "";
  if (structuredMarksText) {
    instructionParts.push(structuredMarksText);
  }

  const isThemeMode = THEME_GENERATION_MODES.has(mode);
  const baseNormalizedPrompt = normalizeAtMentions(
    prompt.trim(),
    hasSource,
    cleanRefs.length
  );
  const normalizedPrompt =
    isThemeMode && hasSource && faceLockEnabled
      ? normalizeThemeSubjectPrompt(baseNormalizedPrompt)
      : baseNormalizedPrompt;
  if (normalizedPrompt) {
    instructionParts.push(normalizedPrompt);
  } else if (!modePrompt && !structuredMarksText) {
    instructionParts.push("商业摄影精修，画质细腻自然");
  }

  if (mode === "high-definition-redraw") {
    const hdClauses = buildHighDefRedrawDirectives({
      scale,
      redrawStrength,
      keepFaceFidelity,
      enhanceTexture,
    });
    instructionParts.push(...hdClauses);
  } else if (
    hasSource &&
    !isLocalEdit &&
    !isSelfContainedStructuredMode &&
    (mode === "text-edit" || mode === "image")
  ) {
    const explicitColorChange = promptExplicitlyRequestsColorShift(normalizedPrompt);
    const colorLockEnabled =
      !explicitColorChange &&
      (hasExplicitGuardrails
        ? normalizedGuardrails.includes("lock-color")
        : mode === "text-edit");

    if (hasExplicitGuardrails) {
      const guardrailBlock = compileCreativeGuardrailBlock(normalizedGuardrails, {
        skipColorLock: explicitColorChange,
      });
      if (guardrailBlock) {
        instructionParts.push(guardrailBlock);
      }
    } else {
      if (faceLockEnabled) {
        instructionParts.push(buildPortraitFaceFidelityGuardrail());
      }
      if (colorLockEnabled) {
        instructionParts.push(buildColorConsistencyGuardrail());
      }
    }
  } else if (
    hasSource &&
    !isLocalEdit &&
    !isSelfContainedStructuredMode &&
    THEME_SUBJECT_GUARDRAIL_MODES.has(mode) &&
    faceLockEnabled
  ) {
    instructionParts.push(buildThemeSubjectFidelityGuardrail(cleanRefs.length > 0));
  }

  if (mode !== "region-crop-edit" && mode !== "shiguang-cutout") {
    if (ratio && ratio !== "auto") {
      instructionParts.push(`输出画幅比例：${ratio}。`);
    }
    if (size) {
      instructionParts.push(`输出像素尺寸：${size}。`);
    } else if (resolution) {
      instructionParts.push(`目标清晰度：${resolution}。`);
    }
  }

  const finalPrompt = instructionParts.join("\n");

  const content: ChatContentPart[] = [{ type: "text", text: finalPrompt }];
  if (cleanSource) {
    content.push({ type: "image_url", image_url: { url: cleanSource } });
  }
  for (const refUrl of cleanRefs) {
    content.push({ type: "image_url", image_url: { url: refUrl } });
  }

  return {
    model,
    finalPrompt,
    messages: [
      {
        role: "user",
        content: content.length === 1 ? finalPrompt : content,
      },
    ],
    hasSource,
    refCount: cleanRefs.length,
  };
}

function getAgentPromptStyleInstruction(style: AgentPromptStyle): string {
  switch (style) {
    case "multi-image":
      return [
        "【出词格式契约：多图编号分工 (multi-image)】",
        "- 在 `optimizedPrompt` 中保留 `@原图`（多张原图时用 `@原图1`、`@原图2`）及 `@参考图1`、`@参考图2` 等编号引用。",
        "- 清晰划定每张图的多图融合分工边界：明确由 `@原图` 锁定主体人物骨相五官、动作与核心构图，由 `@参考图N` 提取光线方向、影调色彩、场景氛围或指定元素，并明确排除参考图原人物、无关文字与水印干扰。",
      ].join("\n");
    case "instruction":
      return [
        "【出词格式契约：自然语言指令 (instruction)】",
        "- 在 `optimizedPrompt` 中使用清晰、精准的自然语言编辑指令，不要出现 `@原图` / `@参考图N` 等编号占位符。",
        "- 明确列出【锁定不变边界】（如人物五官身份、表情神态、远景/全身小脸严禁重绘变形、身体比例或既有构图）与【执行修改项】（如光影方向、色温反差、镜头景别、背景替换或局部元素增删）。",
      ].join("\n");
    case "description":
      return [
        "【出词格式契约：纯画面描述 (description)】",
        "- 在 `optimizedPrompt` 中输出紧凑、纯粹的最终结果画面描述，适合直接文生图或终稿语义渲染。",
        "- 严禁出现“保持原图不变”“去掉前景”“参考图中的”“将主体替换为”等修图软件操作步骤词或编号指代词；直接正面描写最终画面中的主体形象、姿态神情、光线方向与光质、色彩影调、环境空间与摄影镜头质感。",
      ].join("\n");
  }
}

function buildAgentWorkspaceContextBlock(
  summary: AgentWorkspaceSummary | undefined,
  origCount: number,
  refCount: number
): string {
  const lines: string[] = [];
  if (summary) {
    const parts: string[] = [];
    if (summary.activeTool) parts.push(`当前工序「${summary.activeTool}」`);
    if (typeof summary.originalCount === "number") {
      parts.push(`工作区原图 ${summary.originalCount} 张`);
    }
    if (typeof summary.referenceCount === "number") {
      parts.push(`工作区参考图 ${summary.referenceCount} 张`);
    }
    if (summary.modelId) parts.push(`当前模型 ${summary.modelId}`);
    if (summary.ratio) parts.push(`画幅比例 ${summary.ratio}`);
    if (summary.resolution) parts.push(`清晰度 ${summary.resolution}`);
    if (parts.length > 0) {
      lines.push(`【工作区摘要】${parts.join("；")}。`);
    }
  }

  const totalAttached = origCount + refCount;
  if (totalAttached === 0) {
    lines.push(
      "【本轮附带图片：0 张】重要约束：本轮请求未附带任何图片像素内容（即使工作区可能存在未勾选的素材）。严禁假装看到了图片，严禁编造人物外貌、穿着颜色、背景物件等未看到的画面细节；只能基于用户文字需求、历史上下文与当前提示词进行推演优化。"
    );
  } else {
    const indexDesc: string[] = [];
    if (origCount === 1) {
      indexDesc.push("第1张附带图片 = @原图");
    } else if (origCount > 1) {
      indexDesc.push(`第1~${origCount}张附带图片依次 = @原图1 ~ @原图${origCount}`);
    }
    if (refCount > 0) {
      const start = origCount + 1;
      const end = origCount + refCount;
      indexDesc.push(
        refCount === 1
          ? `第${start}张附带图片 = @参考图1`
          : `第${start}~${end}张附带图片依次 = @参考图1 ~ @参考图${refCount}`
      );
    }
    lines.push(`【本轮附带图片索引（共 ${totalAttached} 张）】${indexDesc.join("；")}。`);
  }

  return lines.join("\n");
}

const AGENT_BATCH_STRATEGY_TEXT: Record<AgentBatchStrategy, string> = {
  unified:
    "【批量策略：整组统一】以第一张原图建立统一的光影、色调与修图规则，整批保持一致的视觉风格。",
  grouped:
    "【批量策略：按组统一】先按景别、动作、机位与构图把原图分组；同组保持一致，组间按各自画面补充必要差异。",
  "per-image":
    "【批量策略：逐张适配】逐张识别每张原图的景别、姿势与构图差异，提示词要写成能适配每张原图的通用描述，不要写死某一张的细节。",
};

const AGENT_CONFLICT_RULE_TEXT: Record<AgentConflictRule, string> = {
  "protect-original":
    "【冲突规则：原图优先】原图与参考图要求冲突时，以原图的人物身份、构图与姿势为准，参考图只提供光影、色调与氛围。",
  "reference-first":
    "【冲突规则：参考图优先】原图与参考图要求冲突时，除人物身份与五官外，其余以参考图为准。",
  blend:
    "【冲突规则：融合】原图与参考图要求冲突时，人物身份以原图为准，其余做折中融合，并在 response 里说明取舍。",
};

export function buildAgentBatchAndConflictBlock(options: {
  batchStrategy?: string;
  conflictRule?: string;
  origCount: number;
  refCount: number;
}): string {
  const { batchStrategy, conflictRule, origCount, refCount } = options;
  const parts: string[] = [];

  if (
    origCount > 1 &&
    batchStrategy &&
    Object.prototype.hasOwnProperty.call(AGENT_BATCH_STRATEGY_TEXT, batchStrategy)
  ) {
    parts.push(AGENT_BATCH_STRATEGY_TEXT[batchStrategy as AgentBatchStrategy]);
  }

  if (
    refCount > 0 &&
    conflictRule &&
    Object.prototype.hasOwnProperty.call(AGENT_CONFLICT_RULE_TEXT, conflictRule)
  ) {
    parts.push(AGENT_CONFLICT_RULE_TEXT[conflictRule as AgentConflictRule]);
  }

  return parts.join("\n");
}

function buildAgentSystemPrompt(options: {
  isBatchRefAnalyze: boolean;
  promptStyle: AgentPromptStyle;
  batchStrategy?: AgentBatchStrategy;
  conflictRule?: AgentConflictRule;
  workspaceSummary?: AgentWorkspaceSummary;
  origCount: number;
  refCount: number;
}): string {
  const {
    isBatchRefAnalyze,
    promptStyle,
    batchStrategy,
    conflictRule,
    workspaceSummary,
    origCount,
    refCount,
  } = options;

  if (isBatchRefAnalyze) {
    return [
      "你是 KADA Studio 视觉风格与光影反推专家，当前处于【参考图风格反推模式 (ref-analyze)】。",
      "请仔细观察附带的参考图，精准提炼其视觉风格、布光方向（主光/逆光/侧光/轮廓光与光质光比）、影调色彩（色温冷暖、高光与阴影倾向、胶片或商业质感）与环境氛围。",
      "严格要求：不要把参考图中原有模特的五官长相、无关人物或文字水印写入提示词；输出的 `optimizedPrompt` 必须是一段可直接用于「保留原图人物主体与五官、复刻该参考图视觉风格与光影氛围」的独立中文生图提示词。若用户已有 `currentPrompt`，请在不冲突的前提下融合保留其核心约束。",
      '严格只返回一个合法 JSON 对象：{"response": "简明提炼该参考图的光影、色彩与氛围特征（1~2句）", "optimizedPrompt": "可直接用于保留原图主体并复刻该参考图风格的独立中文提示词"}',
    ].join("\n\n");
  }

  return [
    "你是 KADA Studio 资深商业摄影导演与多轮视觉提示词编译器（PromptCompiler Agent）。",
    buildAgentWorkspaceContextBlock(workspaceSummary, origCount, refCount),
    getAgentPromptStyleInstruction(promptStyle),
    buildAgentBatchAndConflictBlock({
      batchStrategy,
      conflictRule,
      origCount,
      refCount,
    }),
    "【多轮上下文记忆要求】若上方包含历史对话（history）或当前工作区提示词（currentPrompt），请准确承接已确定的画面主体、风格设定与既有约束，针对用户本轮的追问做精确增量修改，保留前序有效约束，不要丢失上下文。",
    '严格只返回一个合法 JSON 对象（不要输出额外闲聊文本）：{"response": "简明中文建议与本轮修改说明（1~3句）", "optimizedPrompt": "严格符合上述出词格式契约的完整中文生图提示词"}',
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * 100% 前后端同源多模态 Agent 与参考图识词消息编译器。
 */
export function compileAgentMessages(
  req: CompileAgentRequest
): CompiledAgentPayload {
  const {
    mode = "chat",
    message = "",
    originalImageDataUrls = [],
    referenceImageDataUrls = [],
    currentPrompt = "",
    history = [],
    promptStyle,
    batchStrategy,
    conflictRule,
    workspaceSummary,
  } = req;

  const rawOriginals = Array.isArray(originalImageDataUrls)
    ? originalImageDataUrls
        .map((u) => (typeof u === "string" ? u.trim() : ""))
        .filter(Boolean)
    : [];
  const rawRefs = Array.isArray(referenceImageDataUrls)
    ? referenceImageDataUrls
        .map((u) => (typeof u === "string" ? u.trim() : ""))
        .filter(Boolean)
    : [];

  const isBatchRefAnalyze =
    (mode === "batch-ref-analyze" || mode === "ref-analyze") && rawRefs.length > 0;

  const origQuota = isBatchRefAnalyze
    ? 0
    : rawRefs.length > 0
      ? Math.max(1, MAX_AGENT_IMAGES_PER_TURN - Math.min(rawRefs.length, 3))
      : MAX_AGENT_IMAGES_PER_TURN;

  const attachedOriginals = rawOriginals.slice(0, origQuota);
  const remainingSlots = Math.max(
    0,
    MAX_AGENT_IMAGES_PER_TURN - attachedOriginals.length
  );
  const attachedRefs = rawRefs.slice(0, remainingSlots);

  const sanitizedHistory: AgentHistoryMessage[] = Array.isArray(history)
    ? history
        .filter(
          (h): h is AgentHistoryMessage =>
            Boolean(h) &&
            (h.role === "user" || h.role === "assistant") &&
            typeof h.text === "string" &&
            Boolean(h.text.trim() || h.optimizedPrompt?.trim())
        )
        .slice(-MAX_AGENT_HISTORY_MESSAGES)
    : [];

  const effectivePromptStyle: AgentPromptStyle =
    promptStyle === "multi-image" ||
    promptStyle === "instruction" ||
    promptStyle === "description"
      ? promptStyle
      : attachedRefs.length > 0
        ? "multi-image"
        : "instruction";

  const systemPrompt = buildAgentSystemPrompt({
    isBatchRefAnalyze,
    promptStyle: effectivePromptStyle,
    batchStrategy,
    conflictRule,
    workspaceSummary,
    origCount: attachedOriginals.length,
    refCount: attachedRefs.length,
  });

  const messages: ChatCompletionMessage[] = [
    { role: "system", content: systemPrompt },
  ];

  if (!isBatchRefAnalyze) {
    for (const item of sanitizedHistory) {
      if (item.role === "user") {
        messages.push({
          role: "user",
          content: item.text.trim(),
        });
      } else {
        const assistantText = item.optimizedPrompt?.trim()
          ? JSON.stringify({
              response: item.text.trim(),
              optimizedPrompt: item.optimizedPrompt.trim(),
            })
          : item.text.trim();
        messages.push({
          role: "assistant",
          content: assistantText,
        });
      }
    }
  }

  const trimmedCurrent = currentPrompt.trim();
  const trimmedMsg = message.trim();

  const userTurnText = isBatchRefAnalyze
    ? [
        trimmedCurrent ? `当前已有提示词参考：「${trimmedCurrent}」` : "",
        trimmedMsg ||
          "请分析附带参考图的视觉风格、布光方向、影调色彩与环境氛围，生成可直接用于「保留原图人物主体、复刻该参考图风格」的独立中文提示词。",
      ]
        .filter(Boolean)
        .join("\n")
    : [
        trimmedCurrent
          ? `当前工作区提示词：「${trimmedCurrent}」`
          : "当前工作区提示词：（空）",
        `用户本轮需求：「${trimmedMsg || "请结合上下文与附带图片生成或优化生图提示词"}」`,
      ].join("\n");

  const contentParts: ChatContentPart[] = [{ type: "text", text: userTurnText }];
  for (const u of [...attachedOriginals, ...attachedRefs]) {
    contentParts.push({ type: "image_url", image_url: { url: u } });
  }

  messages.push({
    role: "user",
    content: contentParts.length === 1 ? userTurnText : contentParts,
  });

  return {
    messages,
    isBatchRefAnalyze,
    effectivePromptStyle,
    sanitizedHistory,
    attachedOriginals,
    attachedRefs,
  };
}

/**
 * 本地高质量结构化回退编译器：当离线、无 Key 或上游视觉模型 502 时，确保保留 `currentPrompt` 并不报错。
 */
export function buildAgentLocalFallback(
  req: CompileAgentRequest
): { response: string; optimizedPrompt: string } {
  const compiled = compileAgentMessages(req);
  const {
    isBatchRefAnalyze,
    effectivePromptStyle,
    sanitizedHistory,
    attachedOriginals,
    attachedRefs,
  } = compiled;

  const origCount = attachedOriginals.length;
  const refCount = attachedRefs.length;
  const trimmedMsg = (req.message || "").trim();
  const trimmedCurrent = (req.currentPrompt || "").trim();
  const lastAssistantPrompt =
    [...sanitizedHistory]
      .reverse()
      .find((h) => h.role === "assistant" && h.optimizedPrompt?.trim())
      ?.optimizedPrompt?.trim() || "";

  // 严格优先保留用户当前编辑框内的 currentPrompt，其次回退历史 assistant 提示词
  const anchorPrompt = trimmedCurrent || lastAssistantPrompt;

  if (isBatchRefAnalyze) {
    const styleParts = [
      "保留原图人物面部骨相特征、五官比例与主体动作姿态不变",
      refCount > 1
        ? `综合提取 ${refCount} 张参考图的商业摄影布光方向、冷暖光比与空间氛围`
        : "精准复刻参考图的主光方向、轮廓逆光层次、影调冷暖倾向与环境氛围",
      trimmedCurrent || "",
      trimmedMsg || "",
      "去除参考图中的原有人物与文字水印，实现自然的光影融合与真实通透的肤质色彩层次",
    ].filter(Boolean);

    return {
      response: `已对 ${refCount} 张参考图执行本地结构化风格与光影提炼${
        trimmedCurrent ? "（已保留当前提示词）" : ""
      }。`,
      optimizedPrompt: styleParts.join("，"),
    };
  }

  const hasOrig = origCount > 0;
  const hasRef = refCount > 0;
  const combinedBasis =
    anchorPrompt && trimmedMsg && trimmedMsg !== anchorPrompt
      ? `${anchorPrompt}，并按本轮要求调整：${trimmedMsg}`
      : anchorPrompt ||
        trimmedMsg ||
        "商业摄影精修风格，主体突出，光影层次丰富";

  let optimizedPrompt = "";
  if (effectivePromptStyle === "multi-image") {
    const parts: string[] = [];
    if (hasOrig && !combinedBasis.includes("@原图")) {
      parts.push(
        origCount > 1
          ? "以@原图1 为主锁定人物五官特征、神态与核心构图，参考@原图2 补全细节"
          : "以@原图 为核心主体基准，严格保留人物面部五官特征、神态与服装轮廓"
      );
    }
    if (hasRef && !combinedBasis.includes("@参考图")) {
      parts.push(
        refCount > 1
          ? `提取@参考图1 至@参考图${refCount} 的布光方向、色彩影调与环境氛围，排除参考图原有人物与文字水印`
          : "提取@参考图1 的光线方向、明暗光比、影调色彩与环境氛围，排除参考图原有人物与文字水印"
      );
    }
    parts.push(combinedBasis);
    parts.push("真实肤质肌理与自然发丝边缘，电影级光影融合，无抠图感与塑料感");
    optimizedPrompt = parts.filter(Boolean).join("，");
  } else if (effectivePromptStyle === "instruction") {
    const lockClause = hasOrig
      ? "锁定不变：保留主体人物五官骨相、表情神态、发型轮廓与核心姿势结构"
      : "锁定不变：确保画面主体结构清晰、透视比例自然稳定";
    const editClause = hasRef
      ? `修改方向：结合参考画面的布光质感、冷暖色温与环境层次，${combinedBasis}`
      : `修改方向：${combinedBasis}`;
    const finishClause = "输出要求：自然过渡光影与边缘细节，质感真实锐利";
    optimizedPrompt = `${lockClause}；${editClause}；${finishClause}`;
  } else {
    const cleanedBasis = combinedBasis
      .replace(/保持原图[^，。,；;]*[，。,；;]?/g, "")
      .replace(/@原图\d*|@参考图\d+/g, "")
      .trim();
    optimizedPrompt = [
      cleanedBasis || "高定商业人像摄影画面，主体神态自然舒展",
      "柔和定向主光勾勒面部立体轮廓与清澈眼神光，背景呈现自然空间景深与细腻空气感",
      "真实皮肤毛孔肌理与织物细节，高级电影感色彩层次，构图平衡克制",
    ]
      .filter(Boolean)
      .join("，");
  }

  const contextHint =
    origCount > 0 && refCount > 0
      ? `已结合本轮附带的 ${origCount} 张原图与 ${refCount} 张参考图`
      : origCount > 0
        ? `已结合本轮附带的 ${origCount} 张原图`
        : refCount > 0
          ? `已结合本轮附带的 ${refCount} 张参考图`
          : `已结合当前提示词与文字需求${sanitizedHistory.length > 0 ? "及历史上下文" : ""}`;
  const toolHint = req.workspaceSummary?.activeTool
    ? `（${req.workspaceSummary.activeTool}）`
    : "";

  return {
    response: `${contextHint}${toolHint}生成结构化「${
      effectivePromptStyle === "multi-image"
        ? "多图编号分工"
        : effectivePromptStyle === "instruction"
          ? "自然语言指令"
          : "纯画面描述"
    }」提示词。`,
    optimizedPrompt,
  };
}

/**
 * 兼容多种 OpenAI 兼容网关返回结构的图像提取器（Markdown 图、内联 Base64、多模态数组、message.images、data[].url/b64_json）。
 */
export function extractImageFromContent(content: unknown): string {
  if (typeof content === "string") {
    const mdMatch = content.match(
      /!\[[^\]]*\]\((data:image\/[^)]+|https?:\/\/[^)\s]+)\)/i
    );
    if (mdMatch?.[1]) return mdMatch[1].trim();

    const dataMatch = content.match(
      /(data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=\r\n]+)/
    );
    if (dataMatch?.[1]) {
      return dataMatch[1].replace(/[\r\n\s]+/g, "").trim();
    }

    const urlMatch = content.match(
      /(https?:\/\/[^\s"'<>()]+?\.(?:png|jpe?g|webp|gif)(?:\?[^\s"'<>()]*)?)/i
    );
    if (urlMatch?.[1]) return urlMatch[1].trim();
  }

  if (Array.isArray(content)) {
    for (const part of content) {
      if (part && typeof part === "object") {
        const p = part as Record<string, unknown>;
        if (p.type === "image_url") {
          if (typeof p.image_url === "string" && p.image_url) {
            return p.image_url;
          }
          if (p.image_url && typeof p.image_url === "object") {
            const url = (p.image_url as Record<string, unknown>).url;
            if (typeof url === "string" && url) return url;
          }
        }
        if (typeof p.url === "string" && p.url) {
          return p.url;
        }
        if (p.inline_data && typeof p.inline_data === "object") {
          const inline = p.inline_data as Record<string, unknown>;
          if (typeof inline.data === "string" && inline.data) {
            const mime =
              typeof inline.mime_type === "string" && inline.mime_type
                ? inline.mime_type
                : "image/png";
            return `data:${mime};base64,${inline.data.replace(/[\r\n\s]+/g, "")}`;
          }
        }
        if (typeof p.b64_json === "string" && p.b64_json) {
          return `data:image/png;base64,${p.b64_json.replace(/[\r\n\s]+/g, "")}`;
        }
        if (typeof p.text === "string") {
          const found = extractImageFromContent(p.text);
          if (found) return found;
        }
      }
    }
  }

  return "";
}

export function extractGeminiNativeImageResult(data: unknown): {
  image: string;
  blockReason?: string;
  finishReason?: string;
  detail?: string;
} {
  if (!data || typeof data !== "object") {
    return { image: "" };
  }
  const root = data as Record<string, unknown>;
  const promptFeedback =
    root.promptFeedback && typeof root.promptFeedback === "object"
      ? (root.promptFeedback as Record<string, unknown>)
      : undefined;
  const blockReason =
    typeof promptFeedback?.blockReason === "string" && promptFeedback.blockReason.trim()
      ? promptFeedback.blockReason.trim()
      : undefined;
  const blockMessage =
    typeof promptFeedback?.blockReasonMessage === "string" && promptFeedback.blockReasonMessage.trim()
      ? promptFeedback.blockReasonMessage.trim()
      : undefined;

  const candidates = Array.isArray(root.candidates) ? root.candidates : [];
  const firstCandidate =
    candidates[0] && typeof candidates[0] === "object"
      ? (candidates[0] as Record<string, unknown>)
      : undefined;
  const finishReason =
    typeof firstCandidate?.finishReason === "string" && firstCandidate.finishReason.trim()
      ? firstCandidate.finishReason.trim()
      : undefined;
  const finishMessage =
    typeof firstCandidate?.finishMessage === "string" && firstCandidate.finishMessage.trim()
      ? firstCandidate.finishMessage.trim()
      : undefined;

  const content =
    firstCandidate?.content && typeof firstCandidate.content === "object"
      ? (firstCandidate.content as Record<string, unknown>)
      : undefined;
  const parts = Array.isArray(content?.parts) ? content.parts : [];

  const textFallback: string[] = [];
  for (const rawPart of parts) {
    if (!rawPart || typeof rawPart !== "object") continue;
    const part = rawPart as Record<string, unknown>;
    const inline = (part.inlineData ?? part.inline_data) as Record<string, unknown> | undefined;
    if (inline && typeof inline === "object" && typeof inline.data === "string" && inline.data.trim()) {
      const mime =
        typeof inline.mimeType === "string" && inline.mimeType.startsWith("image/")
          ? inline.mimeType
          : typeof inline.mime_type === "string" && inline.mime_type.startsWith("image/")
            ? inline.mime_type
            : "image/png";
      return {
        image: `data:${mime};base64,${inline.data.replace(/[\r\n\s]+/g, "")}`,
        blockReason,
        finishReason,
      };
    }
    if (part.thought !== true && typeof part.text === "string" && part.text.trim()) {
      const embedded = extractImageFromContent(part.text);
      if (embedded) {
        return { image: embedded, blockReason, finishReason };
      }
      textFallback.push(part.text.trim());
    }
  }

  const detail = [
    blockReason ? `blockReason=${blockReason}` : "",
    blockMessage || "",
    finishReason && finishReason !== "STOP" ? `finishReason=${finishReason}` : "",
    finishMessage || "",
    textFallback.join(" ").slice(0, 200),
  ]
    .filter(Boolean)
    .join(" · ");

  return { image: "", blockReason, finishReason, detail: detail || undefined };
}

export function extractImageFromCompletion(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const root = data as Record<string, unknown>;

  if (Array.isArray(root.candidates)) {
    const gemini = extractGeminiNativeImageResult(root);
    if (gemini.image) return gemini.image;
  }

  const choices = Array.isArray(root.choices) ? root.choices : [];
  const firstChoice =
    choices[0] && typeof choices[0] === "object"
      ? (choices[0] as Record<string, unknown>)
      : undefined;
  const message =
    firstChoice?.message && typeof firstChoice.message === "object"
      ? (firstChoice.message as Record<string, unknown>)
      : undefined;

  const fromContent = extractImageFromContent(message?.content);
  if (fromContent) return fromContent;

  if (Array.isArray(message?.images)) {
    for (const imgItem of message.images) {
      if (typeof imgItem === "string" && imgItem) return imgItem;
      if (imgItem && typeof imgItem === "object") {
        const rec = imgItem as Record<string, unknown>;
        if (rec.image_url && typeof rec.image_url === "object") {
          const u = (rec.image_url as Record<string, unknown>).url;
          if (typeof u === "string" && u) return u;
        }
        if (typeof rec.url === "string" && rec.url) return rec.url;
        if (typeof rec.b64_json === "string" && rec.b64_json) {
          return `data:image/png;base64,${rec.b64_json}`;
        }
      }
    }
  }

  if (Array.isArray(root.data)) {
    for (const row of root.data) {
      if (row && typeof row === "object") {
        const rec = row as Record<string, unknown>;
        if (typeof rec.b64_json === "string" && rec.b64_json.trim()) {
          const mime =
            typeof rec.mime_type === "string" && rec.mime_type.startsWith("image/")
              ? rec.mime_type
              : "image/png";
          return `data:${mime};base64,${rec.b64_json.replace(/[\r\n\s]+/g, "")}`;
        }
        if (typeof rec.url === "string" && rec.url.trim()) {
          return rec.url.trim();
        }
      }
    }
  }

  return "";
}

export function extractImageFromOpenAiImagesResponse(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const root = data as Record<string, unknown>;
  if (Array.isArray(root.data) && root.data.length > 0) {
    const d0 = root.data[0];
    if (d0 && typeof d0 === "object") {
      const rec = d0 as Record<string, unknown>;
      if (typeof rec.b64_json === "string" && rec.b64_json.trim()) {
        const mime =
          typeof rec.mime_type === "string" && rec.mime_type.startsWith("image/")
            ? rec.mime_type
            : "image/png";
        return `data:${mime};base64,${rec.b64_json.replace(/[\r\n\s]+/g, "")}`;
      }
      if (typeof rec.url === "string" && rec.url.trim()) {
        return rec.url.trim();
      }
    }
  }
  return extractImageFromCompletion(data);
}

export function extractUpstreamErrorMessage(
  rawText: string,
  status: number
): string {
  const trimmed = (rawText || "").trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: unknown } | string;
        message?: unknown;
        detail?: unknown;
      };
      if (
        parsed.error &&
        typeof parsed.error === "object" &&
        typeof parsed.error.message === "string" &&
        parsed.error.message.trim()
      ) {
        return parsed.error.message.trim();
      }
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        return parsed.message.trim();
      }
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        return parsed.detail.trim();
      }
    } catch {
      // Non-JSON upstream error (e.g. gateway HTML / text)
    }
    const stripped = trimmed
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (stripped) {
      return stripped.slice(0, 240);
    }
  }
  return `上游网关返回错误 (HTTP ${status})`;
}

export function extractAvailableModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const root = payload as { data?: unknown };
  if (!Array.isArray(root.data)) return [];
  const ids: string[] = [];
  for (const item of root.data) {
    if (item && typeof item === "object") {
      const id = (item as { id?: unknown }).id;
      if (typeof id === "string" && id.trim()) {
        ids.push(id.trim());
      }
    }
  }
  return Array.from(new Set(ids));
}

export function extractTextFromChoiceContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (
          part &&
          typeof part === "object" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function parseAgentJsonResponse(
  rawText: string
): { response: string; optimizedPrompt: string } | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      response?: unknown;
      optimizedPrompt?: unknown;
    };
    const response =
      typeof parsed.response === "string" ? parsed.response.trim() : "";
    const optimizedPrompt =
      typeof parsed.optimizedPrompt === "string"
        ? parsed.optimizedPrompt.trim()
        : "";
    if (!response && !optimizedPrompt) return null;
    return {
      response: response || "已生成优化后的提示词。",
      optimizedPrompt,
    };
  } catch {
    return null;
  }
}
