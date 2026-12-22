export type LayoutTransferKind =
  | "clothing"
  | "styling"
  | "lighting"
  | "background";

export type CreativeTransferKind =
  | "makeup"
  | "hair"
  | "clothing"
  | "background"
  | "lighting"
  | "palette"
  | "style"
  | "pose"
  | "blend";

export type LayoutPoseDensity = "6-8" | "4-6";

export interface TransferOptionItem<T extends string> {
  id: T;
  label: string;
  hint: string;
  clause: string;
}

export const LAYOUT_TRANSFER_OPTIONS: TransferOptionItem<LayoutTransferKind>[] = [
  {
    id: "clothing",
    label: "服装",
    hint: "款式 · 面料 · 配色",
    clause:
      "服装迁移：只迁移迁移参考图服装的款式、版型、面料、颜色与层次；对版面中的同一位主角保持服装统一，不照搬参考图人物。",
  },
  {
    id: "styling",
    label: "造型",
    hint: "发型 · 发饰 · 配件",
    clause:
      "造型迁移：参考迁移图中的发型、发饰和协调配件，并在各个姿态中保持连贯；保持原片人物自然比例、脸型轮廓与五官特征一致，配件不遮挡面部。",
  },
  {
    id: "lighting",
    label: "光影",
    hint: "方向 · 色温 · 明暗",
    clause:
      "光影迁移：参考迁移图的主光方向、光线软硬、色温和明暗层次；保持整张特色版人物与背景光线统一。",
  },
  {
    id: "background",
    label: "背景",
    hint: "场景 · 布景 · 景深",
    clause:
      "背景迁移：参考迁移图的场景、布景、色彩和景深氛围；整版结构、留白和人物层级仍按版面参考图安排。",
  },
];

export const CREATIVE_TRANSFER_OPTIONS: TransferOptionItem<CreativeTransferKind>[] =
  [
    {
      id: "makeup",
      label: "妆容迁移",
      hint: "适龄妆面与质感",
      clause:
        "妆容迁移：借鉴参考图的清新自然妆面、色彩与质感，保持原图人物五官特征与身份一致。",
    },
    {
      id: "hair",
      label: "发型迁移",
      hint: "发型、发饰与发丝",
      clause: "发型迁移：借鉴参考图的发型、发饰与发丝质感，保持原图人物身份。",
    },
    {
      id: "clothing",
      label: "服装迁移",
      hint: "款式、面料与层次",
      clause: "服装迁移：借鉴参考图服装的款式、面料、层次与细节，不复制原模特。",
    },
    {
      id: "background",
      label: "背景迁移",
      hint: "场景、布景与景深",
      clause: "背景迁移：借鉴参考图的场景、布景和景深，保持人物自然融入三维空间。",
    },
    {
      id: "lighting",
      label: "光影迁移",
      hint: "主光方向与色温",
      clause: "光影迁移：借鉴参考图的主光方向、光线软硬、色温和明暗层次。",
    },
    {
      id: "palette",
      label: "配色迁移",
      hint: "主辅色与色彩关系",
      clause: "配色迁移：借鉴参考图的主辅色与色彩关系，不复制文字或品牌水印。",
    },
    {
      id: "style",
      label: "风格迁移",
      hint: "摄影与后期质感",
      clause: "风格迁移：借鉴参考图的摄影和后期风格，保持真实商业摄影肤质质感。",
    },
    {
      id: "pose",
      label: "动作迁移",
      hint: "姿态与肢体语言",
      clause:
        "动作迁移：借鉴参考图中的姿态与动作，保留原图人物真实身份与自然比例。",
    },
    {
      id: "blend",
      label: "溶图预设",
      hint: "边缘与光影衔接",
      clause:
        "溶图预设：借鉴参考图的主体与场景融合方式、边缘处理和光影衔接；输出仍是一张完整照片，不做拼贴排版。",
    },
  ];

export interface LayoutPaletteSwatch {
  name: string;
  color: string;
}

export const LAYOUT_PALETTE_SWATCHES: LayoutPaletteSwatch[] = [
  { name: "奶油米", color: "#F2E9D9" },
  { name: "雾霾蓝", color: "#DEE8F0" },
  { name: "杏粉", color: "#F4DDD4" },
  { name: "鼠尾草绿", color: "#DDE7DC" },
  { name: "淡紫灰", color: "#E8E3EE" },
  { name: "柔白", color: "#F7F6F1" },
  { name: "柔香槟金", color: "#EBD8B7" },
  { name: "高级暖灰", color: "#C8C3BC" },
  { name: "焦糖暖棕", color: "#B88B67" },
  { name: "复古酒红", color: "#6E2F35" },
  { name: "墨绿丝绒", color: "#274036" },
  { name: "午夜藏青", color: "#233246" },
];

export const LAYOUT_PALETTE_MOODS: string[] = [
  "奶油柔和",
  "清新通透",
  "暖调复古",
  "低饱和电影感",
  "明亮童趣",
];

const LAYOUT_TRANSFER_MAP = new Map<LayoutTransferKind, string>(
  LAYOUT_TRANSFER_OPTIONS.map((item) => [item.id, item.clause])
);

const CREATIVE_TRANSFER_MAP = new Map<CreativeTransferKind, string>(
  CREATIVE_TRANSFER_OPTIONS.map((item) => [item.id, item.clause])
);

export interface BuildSpecialLayoutPromptInput {
  childCount: number;
  hasTransfer?: boolean;
  transferKinds?: LayoutTransferKind[];
  poseDensity?: LayoutPoseDensity;
  headline?: string;
  subline?: string;
  extraNotes?: string;
}

/**
 * 构建儿童摄影 2:1 特色版跨页生成提示词。
 * 输入顺序与 KADA `sample-replication` 保持一致：
 * - 第 1 张：版面参考款式图（让 `auto` 画幅默认按跨页版式比例匹配）
 * - 第 2..(1+childCount) 张：同一个孩子的真实身份参考照（1–5 张）
 * - 最后 1 张（可选）：迁移参考图（服装/造型/光影/背景）
 */
export function buildSpecialLayoutPrompt(
  input: BuildSpecialLayoutPromptInput
): string {
  const childCount = Math.max(1, Math.min(5, Math.floor(input.childCount || 1)));
  const childRange =
    childCount === 1 ? "第2张图" : `第2–${1 + childCount}张图`;
  const activeTransfers = Array.from(
    new Set((input.transferKinds ?? []).filter((k) => LAYOUT_TRANSFER_MAP.has(k)))
  );
  const useTransfer = Boolean(input.hasTransfer && activeTransfers.length > 0);
  const transferIndex = 2 + childCount;
  const poseText = input.poseDensity === "4-6" ? "4–6" : "6–8";
  const headline = (input.headline ?? "").trim();
  const subline = (input.subline ?? "").trim();
  const extraNotes = (input.extraNotes ?? "").trim();

  const lines: string[] = [
    "【输入图片角色锁定】",
    "- 第1张图【版面风格参考】：仅作为主题配色、大小主次、抠像组合、留白节奏、视觉装饰与氛围的原创排版方向参考；严禁保留或混入其中的人物面孔、品牌商标、卡通 IP、水印，也不要照抄原图文字。",
    `- ${childRange}【主角真实身份参考】（共 ${childCount} 张）：唯一真实身份依据。综合各角度照片辨认同一位主角的稳定特征，保持原有脸型轮廓、眉眼特征、五官比例、肤色与自然神态一致。`,
  ];

  if (useTransfer) {
    lines.push(
      `- 第${transferIndex}张图【独立迁移参考图】：仅用于下方勾选的迁移项目，严禁用于人物身份。`
    );
  }

  lines.push(
    "【核心生成要求】",
    "1. 请生成一张完整的约 2:1 横向相册跨页特色版成品。以身份保真为最高优先级：原位保留参考照人物的面部特征与自然神态，不做过度美颜或五官改写；多张照片保持同一位主角的辨识度与一致比例。",
    `2. 整张设计包含同一位主角 ${poseText} 个不同的自然美姿，结合站、坐、侧身、转头、手势和神态变化，安排 1–2 个较大的主画面与其余小画面错落组合；姿态自然舒展，避免通过重复裁切或镜像冒充不同动作。`
  );

  if (headline || subline) {
    const specified: string[] = [];
    if (headline) specified.push(`主标题必须逐字排入「${headline}」`);
    if (subline) specified.push(`副标题/落款必须逐字排入「${subline}」`);
    lines.push(
      `3. 中文文案排版：在留白处排入清晰可读、主次分明的中文设计文案，${specified.join("，")}；未指定的文字可按画面氛围补充一句简洁温暖的短句（或不额外堆砌）。中文必须字形准确无错字，不遮挡人物脸部和身体，不添加无关营销信息。`
    );
  } else {
    lines.push(
      "3. AI 自动中文文案排版：根据参考款式的配色、场景、服装与画面氛围，在本次生图中同步创作并排入适合这张特色版的中文文案——一个简洁自然的中文主标题（4–12 字）和一句温暖有画面感的短副标题（12–25 字）。面向家长、真实亲切，不堆砌口号，不推测具体姓名、年龄数字或日期；字体清晰可读、主次分明，安排在留白处，不遮挡人物脸部和身体，不添加无关营销信息。"
    );
  }

  lines.push(
    "4. 质感与细节：真实商业影楼精修质感，肤质自然、光影统一，抠像边缘与发丝干净自然，整体比例协调。若第1张版面参考为构图线框/色块样板，请将其转化为细腻的相册跨页背景与柔和光影，不保留线框标注文字或占位框。"
  );

  if (useTransfer) {
    lines.push(
      "【迁移参考图约束（仅执行以下勾选项目）】",
      ...activeTransfers.map((k) => `- ${LAYOUT_TRANSFER_MAP.get(k)!}`),
      "未勾选项目仍遵循主角原图与第1张版面参考；始终保持原片人物真实身份与自然比例。"
    );
  }

  if (extraNotes) {
    lines.push(`【门店补充要求】${extraNotes}`);
  }

  lines.push("直接输出一张完整成品图片，不要附加文字说明。");
  return lines.join("\n");
}

export interface BuildLayoutCopyEditInput {
  headline?: string;
  subline?: string;
  notes?: string;
  identityCount?: number;
}

export function buildLayoutCopyEditPrompt(
  input: BuildLayoutCopyEditInput
): string {
  const headline = (input.headline ?? "").trim();
  const subline = (input.subline ?? "").trim();
  const notes = (input.notes ?? "").trim();
  const identityCount = Math.max(0, Math.floor(input.identityCount ?? 0));

  const changes: string[] = [];
  if (headline) changes.push(`主标题逐字替换为「${headline}」。`);
  if (subline) changes.push(`副标题或落款逐字替换为「${subline}」。`);
  if (notes) changes.push(`其他文案要求：${notes}`);

  const lines = [
    identityCount > 0
      ? `第1张图为当前待修成品图，第2–${1 + identityCount}张图为主角真实身份参考照（用于保持五官与神态一致）。`
      : "第1张图为当前待修成品图。",
    "仅修改第1张成品图中的设计文案。保持人物面部身份、姿态、服装、背景、版式结构与整体配色不变。",
    changes.join(" "),
    "用户提供的中文必须原样逐字呈现，字形清晰准确，不要增删字、改写、补充日期或添加其他文字。未填写的主标题或副标题尽量保留原样。",
    "直接输出完整修改后的图片，不要附加文字说明。",
  ];
  return lines.filter(Boolean).join("\n");
}

export interface BuildLayoutPaletteEditInput {
  color: string;
  colorName?: string;
  mood?: string;
  notes?: string;
  identityCount?: number;
}

export function buildLayoutPaletteEditPrompt(
  input: BuildLayoutPaletteEditInput
): string {
  const color = (input.color || "#F2E9D9").trim().toUpperCase();
  const colorName = (input.colorName || "自定义底色").trim();
  const mood = (input.mood || "奶油柔和").trim();
  const notes = (input.notes ?? "").trim();
  const identityCount = Math.max(0, Math.floor(input.identityCount ?? 0));

  const lines = [
    identityCount > 0
      ? `第1张图为当前待修成品图，第2–${1 + identityCount}张图为主角真实身份参考照（用于锁定五官与自然肤色）。`
      : "第1张图为当前待修成品图。",
    `只调整第1张成品图的背景底色与协调配色。背景底色指定为${colorName}（${color}），整体配色氛围为${mood}。`,
    "可以协调背景中的装饰色、边框色与文字装饰色，使画面统一、柔和、有层次；保持人物面部身份、自然肤色、服装、姿态、画面比例、文字内容与版式结构不变，发丝边缘与背景光线协调。",
    notes ? `补充要求：${notes}` : "",
    "直接输出完整修改后的图片，不要附加文字说明。",
  ];
  return lines.filter(Boolean).join("\n");
}

export function buildCreativeTransferClause(
  kinds: CreativeTransferKind[]
): string {
  const unique = Array.from(
    new Set(kinds.filter((k) => CREATIVE_TRANSFER_MAP.has(k)))
  );
  if (unique.length === 0) return "";
  return [
    "【指定参考图迁移项目（仅迁移以下选中维度）】",
    ...unique.map((k) => `- ${CREATIVE_TRANSFER_MAP.get(k)!}`),
    "未选中的维度以原图和用户文字要求为准；严禁复制参考图人物身份、文字、品牌或水印。",
  ].join("\n");
}
