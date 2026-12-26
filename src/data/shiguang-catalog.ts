import type { ShiguangCopyTextOverride } from "@/data/shiguang-copy-text";
import type { ShiguangAutoPlan } from "@/lib/shiguang-auto-plan";

export type ShiguangWallGroup =
  | "上门新生儿"
  | "舞台光影"
  | "青绿自然"
  | "粉紫柔光"
  | "蓝调清透"
  | "暖棕金调"
  | "灰调简约"
  | "门店自建";

export const SHIGUANG_WALL_GROUPS: readonly ShiguangWallGroup[] = [
  "上门新生儿",
  "舞台光影",
  "青绿自然",
  "粉紫柔光",
  "蓝调清透",
  "暖棕金调",
  "灰调简约",
  "门店自建",
] as const;

export type ShiguangEditionId = "standard" | "newborn-maternity" | "newborn-wedding";
export type ShiguangStandingZone = "single" | "couple";

export interface ShiguangNewbornEditionPreset {
  readonly id: Exclude<ShiguangEditionId, "standard">;
  readonly label: string;
  readonly badge: string;
  readonly subtitle: string;
  readonly frameRoleLabel: string;
  readonly outsideRoleLabel: string;
  readonly shootGuide: string;
  readonly figureTip: string;
  readonly defaultStyleId: string;
  readonly recommendedStyleIds: readonly string[];
  readonly defaultCopyNo: string;
  readonly defaultFramePresetId: string;
  readonly defaultPeopleKind: ShiguangPeopleKind;
  readonly defaultFigureSource: ShiguangOutsideFigureSource;
  readonly defaultStandingZone: ShiguangStandingZone;
  readonly defaultHeightPct: number;
  readonly defaultGapPct: number;
  readonly previewUrl: string;
  readonly previewThumbUrl: string;
}

export const SHIGUANG_NEWBORN_EDITIONS: readonly ShiguangNewbornEditionPreset[] = [
  {
    id: "newborn-maternity",
    label: "上门新生儿 · 孕妈版",
    badge: "孕妈版",
    subtitle: "框内孕妈照 · 墙外妈妈抱宝宝",
    frameRoleLabel: "放入顾客孕妈照",
    outsideRoleLabel: "妈妈抱新生儿站姿照",
    shootGuide: "上门补拍提示：请现场找浅色净墙顺光补拍 1 张妈妈抱宝宝的完整全身站姿照（微侧身、自然露脚或穿浅色居家鞋，避免衣摆被遮挡），与框内孕妈照形成跨时空对望。",
    figureTip: "建议上传本次上门补拍的妈妈抱宝宝站姿照；双人宽站位已开启，可微调左右位置与人物高度贴合地面。",
    defaultStyleId: "22",
    recommendedStyleIds: ["22", "23", "21", "09"],
    defaultCopyNo: "16",
    defaultFramePresetId: "warm_oak",
    defaultPeopleKind: "single",
    defaultFigureSource: "ai-matting",
    defaultStandingZone: "couple",
    defaultHeightPct: 54,
    defaultGapPct: 2,
    previewUrl: "/shiguang/samples/22.webp",
    previewThumbUrl: "/shiguang/samples-thumb/22.webp",
  },
  {
    id: "newborn-wedding",
    label: "上门新生儿 · 婚纱版",
    badge: "婚纱版",
    subtitle: "框内宝宝特写 · 墙外夫妻婚纱全身",
    frameRoleLabel: "放入本次新生儿特写",
    outsideRoleLabel: "夫妻婚纱全身照",
    shootGuide: "版式落位：框内放本次上门拍的新生儿特写，墙外放顾客夫妻婚纱全身照；已默认开启「双人宽站位」并配 5 首婚纱专属文案。",
    figureTip: "建议优先使用「AI 锁姿抠图」保留婚纱拖尾与双人原姿；如裙摆偏宽，可微调下方「左右位置」或展开「边缘细修」去白边与羽化。",
    defaultStyleId: "24",
    recommendedStyleIds: ["24", "25", "09", "16"],
    defaultCopyNo: "21",
    defaultFramePresetId: "champagne_brush",
    defaultPeopleKind: "group",
    defaultFigureSource: "ai-matting",
    defaultStandingZone: "couple",
    defaultHeightPct: 50,
    defaultGapPct: 1,
    previewUrl: "/shiguang/samples/24.webp",
    previewThumbUrl: "/shiguang/samples-thumb/24.webp",
  },
] as const;

export function getShiguangNewbornEdition(
  edition?: ShiguangEditionId,
): ShiguangNewbornEditionPreset | null {
  if (!edition || edition === "standard") return null;
  return SHIGUANG_NEWBORN_EDITIONS.find((e) => e.id === edition) ?? null;
}

export type ShiguangWizardStepId =
  | "result"
  | "photo"
  | "wall-copy"
  | "figure"
  | "gaze-shadow"
  | "signature-mount"
  | "export";

export interface ShiguangWizardStepMeta {
  readonly id: ShiguangWizardStepId;
  readonly index: number;
  readonly shortLabel: string;
  readonly panelTitle: string;
  readonly footerGuide: string;
}

export const SHIGUANG_WIZARD_STEPS: readonly ShiguangWizardStepMeta[] = [
  {
    id: "photo",
    index: 1,
    shortLabel: "框内照片",
    panelTitle: "框内照片与入框构图",
    footerGuide: "导入客片后可在画布画框内直接拖拽构图，确认人数与是否镜像对望",
  },
  {
    id: "wall-copy",
    index: 2,
    shortLabel: "墙与文案",
    panelTitle: "原色光影墙、文案与画框",
    footerGuide: "核对原色墙面、左墙无错字高清文案与画框材质色卡",
  },
  {
    id: "figure",
    index: 3,
    shortLabel: "全身照",
    panelTitle: "全身照与边缘精修",
    footerGuide: "默认「AI 全身对望」，可直接上传全身照或从客单选图，也支持切换精抠与透明图",
  },
  {
    id: "gaze-shadow",
    index: 4,
    shortLabel: "视线与投影",
    panelTitle: "对望视线微调与三层投影",
    footerGuide: "画布直接拖拽人物位置与眼位锚点，微调落地实影、斜影与环境融光",
  },
  {
    id: "signature-mount",
    index: 5,
    shortLabel: "签名与排版",
    panelTitle: "艺术签名与左墙弧度透视贴合",
    footerGuide: "左墙文案已随墙面自动贴合，也可在画布直接拖拽弧度、透视与旋转手柄微调",
  },
  {
    id: "export",
    index: 6,
    shortLabel: "导出",
    panelTitle: "风险质检与双图直出",
    footerGuide: "无高风险项可直接一键导出 20×25 摆台与 60×30 相册跨页印刷双图",
  },
] as const;

/** 自动出片的单子不分步骤：先看成片，想改哪里点哪里，随时可去导出。 */
export const SHIGUANG_AUTO_TABS: readonly Pick<ShiguangWizardStepMeta, "id" | "shortLabel">[] = [
  { id: "result", shortLabel: "成片" },
  { id: "photo", shortLabel: "框内照片" },
  { id: "wall-copy", shortLabel: "墙与文案" },
  { id: "figure", shortLabel: "人物" },
  { id: "gaze-shadow", shortLabel: "视线与投影" },
  { id: "signature-mount", shortLabel: "签名" },
  { id: "export", shortLabel: "导出" },
];

export type ShiguangStageViewMode = "crosspage" | "dual" | "vertical" | "mockup";
export type ShiguangFrameFitMode = "cover" | "contain";
export type ShiguangFrameLayout = "single" | "dual";
export type ShiguangFrameShape = "rect" | "circle" | "arch";
export type ShiguangFrameSlot = "primary" | "secondary";
export type ShiguangCopyPlacement = "left-wall" | "bottom-left" | "vertical";
export type ShiguangCutoutPreviewBg = "wall" | "black" | "white";
export type ShiguangCopyAudienceKind = "general" | "child" | "adult_woman" | "family" | "maternity" | "wedding";

export interface ShiguangWallStyle {
  readonly id: string;
  readonly label: string;
  readonly group: ShiguangWallGroup;
  readonly edition?: ShiguangEditionId;
  readonly title: string;
  readonly recommendedCopyNo: string;
  readonly angle: number;
  readonly curve?: number;
  readonly perspective?: number;
  readonly shiftX?: number;
  readonly shiftY?: number;
  readonly ink: string;
  readonly foot: number;
  readonly horizon: number;
  readonly lightSide: "left" | "right";
  readonly wallToneRgb: readonly [number, number, number];
  readonly hint: string;
  readonly desc: string;
  readonly wallUrl: string;
  readonly thumbUrl: string;
  readonly sampleUrl: string;
  readonly sampleThumbUrl?: string;
}

function makeStyle(
  item: Omit<ShiguangWallStyle, "wallUrl" | "thumbUrl" | "sampleUrl" | "sampleThumbUrl">,
): ShiguangWallStyle {
  return {
    ...item,
    wallUrl: `/shiguang/walls/${item.id}.webp`,
    thumbUrl: `/shiguang/walls-thumb/${item.id}.webp`,
    sampleUrl: `/shiguang/samples/${item.id}.webp`,
    sampleThumbUrl: `/shiguang/samples-thumb/${item.id}.webp`,
  };
}

export const SHIGUANG_WALL_STYLES: readonly ShiguangWallStyle[] = [
  makeStyle({ id: "01", label: "珊瑚皇冠", group: "舞台光影", title: "镜遇", recommendedCopyNo: "05", angle: 0, curve: 0, perspective: 3.0, shiftX: 1.6, shiftY: 1.2, ink: "#391A19", foot: 0.936, horizon: 0.831, lightSide: "right", wallToneRgb: [225, 135, 113], hint: "红色礼服、皇冠与节庆人像", desc: "微砂折角墙，左上点光连成冠形，斜光掠过右墙，地面映出薄薄光带" }),
  makeStyle({ id: "02", label: "黑金追光", group: "舞台光影", title: "第三帧的我", recommendedCopyNo: "14", angle: 0, curve: 0, perspective: 3.0, shiftX: 1.5, shiftY: 1.0, ink: "#FBE7C3", foot: 0.95, horizon: 0.894, lightSide: "right", wallToneRgb: [56, 44, 34], hint: "黑色礼服、金属配饰与舞台造型", desc: "哑光折角墙，左上细线勾出冠形，右墙一束顶光，地面仅留窄反光" }),
  makeStyle({ id: "03", label: "青柠蝶影", group: "青绿自然", title: "遇见另一个我", recommendedCopyNo: "06", angle: 0, curve: 0, perspective: 1.4, shiftX: 2.4, shiftY: -0.6, ink: "#232613", foot: 0.948, horizon: 0.913, lightSide: "right", wallToneRgb: [218, 220, 184], hint: "浅色纱裙、花仙子与蝶翼写真", desc: "细腻折角墙，左墙投出一对朦胧蝶翼，右墙平行斜光轻落至地面" }),
  makeStyle({ id: "04", label: "橄榄晨光", group: "青绿自然", title: "时光对望", recommendedCopyNo: "01", angle: 0, curve: 0, perspective: 0, ink: "#2C210D", foot: 0.921, horizon: 0.872, lightSide: "left", wallToneRgb: [163, 155, 91], hint: "向日葵、棉麻白裙与自然光写真", desc: "细砂折角墙，左侧宽幅斜光与右侧柔和光晕呼应，墙脚有漫反射" }),
  makeStyle({ id: "05", label: "杏色追光", group: "暖棕金调", title: "仰望我的光", recommendedCopyNo: "12", angle: 0, curve: 0, perspective: 3.0, ink: "#3B2118", foot: 0.958, horizon: 0.856, lightSide: "right", wallToneRgb: [199, 155, 134], hint: "暖白芭蕾裙与杏色、裸粉舞蹈写真", desc: "浅纹折角墙，左墙圆形追光渐隐，右上斜光穿过，地面散落柔光" }),
  makeStyle({ id: "06", label: "石青远山", group: "蓝调清透", title: "仰望我的光", recommendedCopyNo: "12", angle: 0, curve: 1.5, perspective: 2.5, ink: "#E7F2F4", foot: 0.936, horizon: 0.9, lightSide: "right", wallToneRgb: [48, 83, 110], hint: "蓝白长裙、水墨与新中式人像", desc: "圆角弧墙，左下隐约可见远山轮廓，墙脚与地面交接处映出细碎水光" }),
  makeStyle({ id: "07", label: "青瓷弧墙", group: "青绿自然", title: "与己赴约", recommendedCopyNo: "13", angle: 0, curve: 2.2, perspective: 3.6, ink: "#243122", foot: 0.922, horizon: 0.834, lightSide: "right", wallToneRgb: [166, 168, 135], hint: "青绿礼服、花艺与油画风写真", desc: "细釉质感弧墙，左侧漫射柔光，右上斜光顺着弧度落在磨石地面" }),
  makeStyle({ id: "08", label: "雾紫半拱", group: "粉紫柔光", title: "遇见另一个我", recommendedCopyNo: "06", angle: 0, curve: 1.0, perspective: 0, shiftX: -1.0, ink: "#30152B", foot: 0.934, horizon: 0.898, lightSide: "right", wallToneRgb: [185, 142, 150], hint: "紫粉白纱裙、梦幻礼服与花朵造型", desc: "左侧半拱墙沿弧线收边，两侧斜光相接，地面带有细长的拱边倒影" }),
  makeStyle({ id: "09", label: "香槟暖光", group: "暖棕金调", title: "悦己", recommendedCopyNo: "15", angle: 0, curve: 1.8, perspective: 3.5, ink: "#341E12", foot: 0.943, horizon: 0.878, lightSide: "right", wallToneRgb: [191, 149, 112], hint: "白纱、香槟礼服与暖调人像", desc: "柔砂弧墙，转弯处勾出一道弧形亮边，右上斜光与左侧地面柔光呼应" }),
  makeStyle({ id: "10", label: "玫瑰茶棕", group: "暖棕金调", title: "阅己", recommendedCopyNo: "03", angle: 0, curve: 2.4, perspective: 4.0, ink: "#311B16", foot: 0.926, horizon: 0.852, lightSide: "left", wallToneRgb: [141, 104, 82], hint: "藕粉绸缎、复古长裙与花束写真", desc: "细腻哑光弧墙，左侧一道竖向柔光衬出弧度，右墙留静，地面微微反光" }),
  makeStyle({ id: "11", label: "岩灰侧光", group: "灰调简约", title: "镜遇", recommendedCopyNo: "10", angle: 0, curve: 1.4, perspective: 2.2, ink: "#2D1F19", foot: 0.935, horizon: 0.854, lightSide: "left", wallToneRgb: [147, 130, 111], hint: "黑白西装与干练职业肖像", desc: "矿物质感弧墙，左侧大面积漫射光，右上方窄斜光，地面倒影柔和" }),
  makeStyle({ id: "12", label: "蝶翼投光", group: "舞台光影", title: "阅己", recommendedCopyNo: "03", angle: 0, curve: 0, perspective: 2.6, shiftX: -0.6, ink: "#FFEBCB", foot: 0.922, horizon: 0.865, lightSide: "right", wallToneRgb: [109, 84, 66], hint: "蝴蝶头饰、纱裙与金色细节肖像", desc: "细纹折角墙，左侧细线勾勒蝶翼轮廓，右侧双束顶光与斜影交叠" }),
  makeStyle({ id: "13", label: "青瓷油画", group: "青绿自然", title: "与己赴约", recommendedCopyNo: "13", angle: 0, curve: 2.2, perspective: 3.8, ink: "#142521", foot: 0.926, horizon: 0.863, lightSide: "left", wallToneRgb: [140, 141, 130], hint: "薄荷绿纱裙、花艺与复古肖像", desc: "带油画笔触的弧墙，左侧晨光斜入，转角阴影柔和，地面呈朦胧倒影" }),
  makeStyle({ id: "14", label: "蜜桃细砂", group: "粉紫柔光", title: "恰好十岁", recommendedCopyNo: "08", angle: 0, curve: 1.6, perspective: 2.8, ink: "#361C15", foot: 0.933, horizon: 0.869, lightSide: "right", wallToneRgb: [189, 141, 118], hint: "十岁成长礼、生日纪念与暖粉礼服", desc: "细砂弧墙，左墙柔光渐隐，右上纱影透光，地面有一片开阔的光晕" }),
  makeStyle({ id: "15", label: "蔷薇柔光", group: "粉紫柔光", title: "仰望我的光", recommendedCopyNo: "12", angle: 0, curve: 1.4, perspective: 2.4, ink: "#341323", foot: 0.928, horizon: 0.863, lightSide: "left", wallToneRgb: [190, 125, 124], hint: "芭蕾、舞台与浅粉色雪纺礼服", desc: "油画肌理弧墙，左侧柔光铺开，右墙连片斜影起伏，漫反射沿墙脚延伸" }),
  makeStyle({ id: "16", label: "暖棕弧墙", group: "暖棕金调", title: "家的样子", recommendedCopyNo: "09", angle: 0, curve: 1.6, perspective: 2.6, ink: "#FCE7C5", foot: 0.929, horizon: 0.859, lightSide: "right", wallToneRgb: [78, 54, 37], hint: "全家福、亲子照与黑金温暖团聚感", desc: "哑光抹灰弧墙，右侧宽幅窗光斜入，左下留淡影，地面有柔和的反光" }),
  makeStyle({ id: "17", label: "暖灰窗影", group: "灰调简约", title: "回声", recommendedCopyNo: "07", angle: 0, curve: 1.5, perspective: 2.5, ink: "#30211D", foot: 0.923, horizon: 0.882, lightSide: "right", wallToneRgb: [168, 150, 141], hint: "红黑穿搭与简洁少年纪实肖像", desc: "细砂弧墙，右上窗影疏落，左面均匀受光，地面保留少量柔和光斑" }),
  makeStyle({ id: "18", label: "冰蓝折光", group: "蓝调清透", title: "自叙", recommendedCopyNo: "11", angle: 0, curve: 1.6, perspective: 2.8, ink: "#11283D", foot: 0.925, horizon: 0.869, lightSide: "right", wallToneRgb: [150, 172, 215], hint: "白西装、蓝调与清透感个人写真", desc: "细纹弧墙，右上折射光如棱镜般散开，左墙柔光过渡，地面映出水纹" }),
  makeStyle({ id: "19", label: "杏金拱廊", group: "暖棕金调", title: "观己", recommendedCopyNo: "02", angle: 0, curve: 1.2, perspective: 2.6, shiftX: -0.8, shiftY: 2.2, ink: "#381D0F", foot: 0.918, horizon: 0.852, lightSide: "right", wallToneRgb: [202, 147, 93], hint: "银杏、针织白裙与秋日暖光人像", desc: "左侧内凹拱廊，弧顶和侧壁形成深浅层次，斜光扫过右墙，地面微亮" }),
  makeStyle({ id: "20", label: "琥珀斜阳", group: "舞台光影", title: "仰望我的光", recommendedCopyNo: "04", angle: 0, curve: 0, perspective: 0, shiftX: -0.5, ink: "#FFF1D7", foot: 0.925, horizon: 0.87, lightSide: "right", wallToneRgb: [129, 90, 52], hint: "工装夹克、运动与少年成长主题", desc: "两片错层哑光墙以窄立柱相接，斜阳掠过右墙，在地面留下细长光带" }),
  makeStyle({ id: "21", label: "暖砂映光", group: "暖棕金调", title: "阅己", recommendedCopyNo: "03", angle: 0, curve: 1.6, perspective: 1.8, ink: "#3C2419", foot: 0.922, horizon: 0.855, lightSide: "left", wallToneRgb: [179, 154, 133], hint: "亚麻白裙、干花与温柔浅色人像", desc: "矿物灰泥墙，左侧弧光顺墙面展开，右侧两束纱帘般的斜光延伸至地面" }),
  makeStyle({ id: "22", label: "奶油月光", group: "上门新生儿", edition: "newborn-maternity", title: "等你", recommendedCopyNo: "16", angle: 0, curve: 1.4, perspective: 2.2, ink: "#473223", foot: 0.926, horizon: 0.862, lightSide: "right", wallToneRgb: [198, 181, 162], hint: "孕妈版专属 · 奶油弧墙月亮星光光影", desc: "温柔奶油弧墙，左墙隐约弯月与细碎星光，右上暖斜光落向地面" }),
  makeStyle({ id: "23", label: "干花法式", group: "上门新生儿", edition: "newborn-maternity", title: "十月", recommendedCopyNo: "17", angle: 0, curve: 0, perspective: 0, ink: "#3A2A1E", foot: 0.946, horizon: 0.925, lightSide: "right", wallToneRgb: [217, 203, 183], hint: "孕妈版专属 · 法式石膏线条与干花实景", desc: "法式石膏线条奶白墙面，左下轻置暖调干花，右上斜阳树影柔和漫开" }),
  makeStyle({ id: "24", label: "教堂拱窗", group: "上门新生儿", edition: "newborn-wedding", title: "谢谢你来", recommendedCopyNo: "21", angle: 0, curve: 1.5, perspective: 2.4, ink: "#3B281B", foot: 0.928, horizon: 0.868, lightSide: "right", wallToneRgb: [184, 161, 134], hint: "婚纱版专属 · 拱形窗光斜射仪式感", desc: "米咖色弧墙，左墙投下圣洁哥特拱窗光影，大理石地面映出暖色倒影" }),
  makeStyle({ id: "25", label: "墨绿丝绒", group: "上门新生儿", edition: "newborn-wedding", title: "我们仨", recommendedCopyNo: "23", angle: 0, curve: 0, perspective: 0, ink: "#F5E8C8", foot: 0.925, horizon: 0.862, lightSide: "right", wallToneRgb: [19, 48, 34], hint: "婚纱版专属 · 丝绒墙水晶吊灯光斑", desc: "深邃复古墨绿丝绒幕墙，左下柔和光晕，右上折射水晶吊灯星芒光斑" }),
] as const;

export interface ShiguangCopyTemplate {
  readonly no: string;
  readonly label: string;
  readonly filename: string;
  readonly cropLeft: number;
  readonly cropTop: number;
  readonly cropW: number;
  readonly cropH: number;
  readonly maskUrl: string;
  readonly audienceNote: string;
  readonly audienceKind: ShiguangCopyAudienceKind;
}

function makeCopy(
  no: string,
  label: string,
  filename: string,
  cropLeft: number,
  cropTop: number,
  cropW: number,
  cropH: number,
  audienceNote: string,
  audienceKind: ShiguangCopyAudienceKind,
): ShiguangCopyTemplate {
  return {
    no,
    label,
    filename,
    cropLeft,
    cropTop,
    cropW,
    cropH,
    maskUrl: `/shiguang/copies/${no}.webp`,
    audienceNote,
    audienceKind,
  };
}

export const SHIGUANG_COPY_MASTER_WIDTH = 10000;
export const SHIGUANG_COPY_ANCHOR_X = 2450;
export const SHIGUANG_COPY_ANCHOR_Y = 2100;

export const SHIGUANG_COPY_TEMPLATES: readonly ShiguangCopyTemplate[] = [
  makeCopy("01", "时光对望", "01.webp", 2049, 1104, 800, 1582, "经典通用", "general"),
  makeCopy("02", "观己", "02.webp", 1916, 1148, 904, 1478, "肖像通用", "general"),
  makeCopy("03", "阅己", "03.webp", 1916, 1139, 803, 1487, "人像通用", "general"),
  makeCopy("04", "仰望我的光（孩子版）", "04.webp", 1854, 1110, 1142, 1252, "儿童成长", "child"),
  makeCopy("05", "镜遇（孩子版）", "05.webp", 1917, 1144, 1000, 1482, "儿童写真", "child"),
  makeCopy("06", "遇见另一个我", "06.webp", 1894, 1147, 906, 1347, "奇幻/少女", "general"),
  makeCopy("07", "回声", "07.webp", 1916, 1150, 846, 1483, "少年/纪实", "general"),
  makeCopy("08", "恰好十岁", "08.webp", 1886, 1159, 1047, 1377, "十岁成长礼", "child"),
  makeCopy("09", "家的样子", "09.webp", 1900, 1162, 904, 1415, "全家福/亲子", "family"),
  makeCopy("10", "镜遇（女性版）", "10.webp", 1916, 1144, 971, 1482, "女性肖像", "adult_woman"),
  makeCopy("11", "自叙", "11.webp", 1916, 1142, 812, 1418, "清透个人志", "general"),
  makeCopy("12", "仰望我的光（女性版）", "12.webp", 1854, 1110, 1132, 1252, "女性/舞蹈", "adult_woman"),
  makeCopy("13", "与己赴约", "13.webp", 2082, 1101, 736, 1585, "花艺/复古", "general"),
  makeCopy("14", "第三帧的我", "14.webp", 1896, 1187, 849, 1263, "舞台/个性", "general"),
  makeCopy("15", "悦己（09号配套）", "15.webp", 1915, 1140, 981, 1425, "09香槟暖光配套", "adult_woman"),
  makeCopy("16", "等你", "16.webp", 2082, 1414, 737, 971, "孕妈版 · 期待到相见", "maternity"),
  makeCopy("17", "十月", "17.webp", 2036, 1418, 828, 964, "孕妈版 · 十月怀胎", "maternity"),
  makeCopy("18", "第一眼", "18.webp", 2038, 1423, 823, 954, "孕妈版 · 初见感动", "maternity"),
  makeCopy("19", "妈妈说", "19.webp", 2125, 1424, 650, 952, "孕妈版 · 妈妈的话", "maternity"),
  makeCopy("20", "相拥", "20.webp", 2126, 1417, 647, 966, "孕妈版 · 合体到相拥", "maternity"),
  makeCopy("21", "谢谢你来", "21.webp", 2073, 1432, 754, 937, "婚纱版 · 感谢降临", "wedding"),
  makeCopy("22", "愿你长大", "22.webp", 2037, 1430, 826, 940, "婚纱版 · 未来祝福", "wedding"),
  makeCopy("23", "我们仨", "23.webp", 2080, 1424, 739, 953, "婚纱版 · 两人到三人", "wedding"),
  makeCopy("24", "家", "24.webp", 2037, 1416, 826, 968, "婚纱版 · 家更完整", "wedding"),
  makeCopy("25", "初见", "25.webp", 2081, 1414, 738, 972, "婚纱版 · 初见幸福", "wedding"),
] as const;

export interface ShiguangFramePreset {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly desc: string;
  readonly frontHex: string;
  readonly sideHex: string;
  readonly matHex: string;
  readonly rimScale: number;
}

export const SHIGUANG_FRAME_PRESETS: readonly ShiguangFramePreset[] = [
  { id: "matte_black", name: "极简哑黑金属（标准）", shortName: "哑黑金属", desc: "标准细哑黑金属框，端正利落", frontHex: "#181716", sideHex: "#272524", matHex: "#302A26", rimScale: 1 },
  { id: "champagne_brush", name: "柔香槟金拉丝", shortName: "香槟拉丝", desc: "适合礼服、暖光与轻奢肖像", frontHex: "#C9B496", sideHex: "#9F8A6D", matHex: "#F2ECE3", rimScale: 1.15 },
  { id: "ivory_matte", name: "柔雾象牙白", shortName: "柔雾象牙", desc: "适合浅色纱裙、花艺与清新写真", frontHex: "#EAE4DA", sideHex: "#C5BDB1", matHex: "#FAF7F2", rimScale: 1.2 },
  { id: "warm_oak", name: "浅暖白橡木", shortName: "暖白橡木", desc: "适合棉麻自然光、亲子与全家福", frontHex: "#C5A884", sideHex: "#9B7E5C", matHex: "#F3EDE4", rimScale: 1.35 },
  { id: "art_plaster", name: "艺术石膏浅灰", shortName: "艺术石膏", desc: "适合极简灰调与美术馆肖像", frontHex: "#C9C5BE", sideHex: "#9E9A93", matHex: "#F2F0EC", rimScale: 1.25 },
  { id: "walnut_grain", name: "胡桃木深纹", shortName: "深胡桃木", desc: "适合复古油画与暖棕色调", frontHex: "#583D2E", sideHex: "#3D291E", matHex: "#EBE2D7", rimScale: 1.4 },
] as const;

export interface ShiguangColorSwatch {
  readonly label: string;
  readonly hex: string;
}

export const SHIGUANG_WALL_TINT_SWATCHES: readonly ShiguangColorSwatch[] = [
  { label: "暖棕金", hex: "#C8986B" },
  { label: "奶油米", hex: "#DDD0BE" },
  { label: "青瓷绿", hex: "#8FA08A" },
  { label: "石青蓝", hex: "#5A7D96" },
  { label: "雾紫粉", hex: "#B8959E" },
  { label: "暖岩灰", hex: "#9E958C" },
  { label: "深咖棕", hex: "#594032" },
  { label: "墨松绿", hex: "#314B3F" },
] as const;

export const SHIGUANG_FRAME_COLOR_SWATCHES: readonly ShiguangColorSwatch[] = [
  { label: "炭黑", hex: "#1C1B1A" },
  { label: "深胡桃", hex: "#583D2E" },
  { label: "复古红棕", hex: "#733A2D" },
  { label: "古铜金", hex: "#A8885C" },
  { label: "香槟金", hex: "#C9B496" },
  { label: "浅橡木", hex: "#C5A884" },
  { label: "雾灰", hex: "#9C9891" },
  { label: "象牙白", hex: "#EAE4DA" },
] as const;

export type ShiguangSignatureFontId =
  | "zhimangxing"
  | "liujianmaocao"
  | "longcang"
  | "mashanzheng";

export interface ShiguangSignatureFontMeta {
  readonly id: ShiguangSignatureFontId;
  readonly name: string;
  readonly family: string;
  readonly url: string;
  readonly desc: string;
}

export const SHIGUANG_SIGNATURE_FONTS: readonly ShiguangSignatureFontMeta[] = [
  { id: "zhimangxing", name: "志莽行书", family: "ShiguangZhiMangXing", url: "/shiguang/fonts/zhimangxing.woff2", desc: "行书牵丝 · 自然流畅（推荐）" },
  { id: "liujianmaocao", name: "刘建毛草", family: "ShiguangLiuJianMaoCao", url: "/shiguang/fonts/liujianmaocao.woff2", desc: "洒脱狂草 · 艺术张力强" },
  { id: "longcang", name: "龙藏手写", family: "ShiguangLongCang", url: "/shiguang/fonts/longcang.woff2", desc: "随性清隽 · 少年与文艺风" },
  { id: "mashanzheng", name: "马善政楷书", family: "ShiguangMaShanZheng", url: "/shiguang/fonts/mashanzheng.woff2", desc: "端稳毛笔 · 家庭与庄重风" },
] as const;

export type ShiguangSignaturePresetId = "A01" | "A02" | "A03" | "A04";

export interface ShiguangSignaturePreset {
  readonly id: ShiguangSignaturePresetId;
  readonly label: string;
  readonly styleTitle: string;
  readonly slantDeg: number;
  readonly letterSpacingEm: number;
  readonly scaleBoost: number;
}

export const SHIGUANG_SIGNATURE_PRESETS: readonly ShiguangSignaturePreset[] = [
  { id: "A01", label: "清雅平签", styleTitle: "平正端雅", slantDeg: -0.8, letterSpacingEm: 0.06, scaleBoost: 0.92 },
  { id: "A02", label: "昂扬飞签", styleTitle: "右上飞白", slantDeg: -8.5, letterSpacingEm: 0.02, scaleBoost: 1.04 },
  { id: "A03", label: "舒展阔签", styleTitle: "疏朗留白", slantDeg: -3.2, letterSpacingEm: 0.18, scaleBoost: 1.12 },
  { id: "A04", label: "紧凑一笔签", styleTitle: "连绵收束", slantDeg: -5.2, letterSpacingEm: -0.08, scaleBoost: 0.95 },
] as const;

export function formatSignatureCardCode(fontIdx: number, presetIdx: number): string {
  const num = fontIdx * SHIGUANG_SIGNATURE_PRESETS.length + presetIdx + 1;
  return `S${String(num).padStart(2, "0")}`;
}

export interface ShiguangInkSwatch {
  readonly value: string;
  readonly label: string;
}

export const SHIGUANG_INK_SWATCHES: readonly ShiguangInkSwatch[] = [
  // 深色浓墨（适配浅墙 / 奶油 / 暖杏 / 浅灰）
  { value: "#1A1817", label: "炭黑浓墨" },
  { value: "#342118", label: "深棕浓墨" },
  { value: "#4F3829", label: "焦糖深咖" },
  { value: "#132535", label: "松烟墨蓝" },
  { value: "#24382E", label: "黛绿松墨" },
  { value: "#6B2C28", label: "朱砂暗红" },
  // 浅色亮墨与低饱和点缀（适配深墙 / 复古 / 丝绒 / 拱窗）
  { value: "#FAF7F2", label: "宣纸纯白" },
  { value: "#FFF1D7", label: "暖象牙金" },
  { value: "#F1D499", label: "柔香槟金" },
  { value: "#C6A068", label: "鎏金古铜" },
  { value: "#8A7E74", label: "莫兰迪灰" },
  { value: "#7D4E52", label: "干枯玫瑰" },
] as const;

export const SHIGUANG_INK_OPTIONS = [
  { value: "preset", label: "样片官配墨色（推荐）" },
  { value: "auto", label: "随墙面冷暖自动融合" },
  ...SHIGUANG_INK_SWATCHES,
] as const;

export const SHIGUANG_POSE_OPTIONS = [
  "侧身站立，凝望画中本人的眼睛",
  "微微俯身，注视画中本人的眼睛",
  "含笑停步，看着画中本人的眼睛",
  "手指轻触框缘，目光仍停在画中本人的眼睛",
  "双手自然轻握身前，柔和凝望画中本人的眼睛",
] as const;

export const SHIGUANG_DEFAULT_GAP_PCT = 1.5;
export const SHIGUANG_FRAME_TOUCH_GAP_PCT = -0.8;

export function isShiguangFrameTouchPose(pose: string): boolean {
  return /(?:触|扶|搭|摸|碰)(?:画|相)?框/.test(pose);
}

export type ShiguangPeopleKind = "single" | "group";
export type ShiguangFaceDirection = "" | "left" | "right" | "front";
export type ShiguangOutsideFigureSource = "ai" | "ai-matting" | "second" | "first" | "none";

/** 照片识别只会在两种 AI 方式之间推荐；用户选了「不放人物」或自带抠图时不能被改回 AI。 */
export function acceptsRecommendedFigureSource(source: ShiguangOutsideFigureSource): boolean {
  return source === "ai" || source === "ai-matting";
}

export function isShiguangPeopleKind(v: string): v is ShiguangPeopleKind {
  return v === "single" || v === "group";
}

export function isShiguangFaceDirection(v: string): v is ShiguangFaceDirection {
  return v === "" || v === "left" || v === "right" || v === "front";
}

export function isShiguangOutsideSource(v: string): v is ShiguangOutsideFigureSource {
  return (
    v === "ai" ||
    v === "ai-matting" ||
    v === "second" ||
    v === "first" ||
    v === "none"
  );
}

export function isShiguangSignatureFontId(v: string): v is ShiguangSignatureFontId {
  return SHIGUANG_SIGNATURE_FONTS.some((f) => f.id === v);
}

export function isShiguangSignaturePresetId(v: string): v is ShiguangSignaturePresetId {
  return SHIGUANG_SIGNATURE_PRESETS.some((p) => p.id === v);
}

export interface NormalizedPoint {
  readonly u: number;
  readonly v: number;
}

export interface NormalizedRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface ShiguangFrameCrop {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

export const SHIGUANG_FRAME_ZOOM_MIN = 1;
export const SHIGUANG_FRAME_ZOOM_MAX = 3;

export const DEFAULT_SHIGUANG_FRAME_CROP: ShiguangFrameCrop = {
  panX: 0,
  panY: -0.15,
  zoom: 1,
};

export interface ShiguangEdgeRefine {
  readonly shrinkPx: number;
  readonly featherPx: number;
}

export type ShiguangWallConfig =
  | { readonly kind: "builtin"; readonly styleId: string }
  | {
      readonly kind: "custom";
      readonly baseStyleId: string;
      readonly customWallUrl: string;
      readonly customWallName: string;
      readonly customMood: string;
      readonly detectedMount?: Partial<Pick<ShiguangLeftMountSettings, "angleDeg" | "curvePct" | "perspectivePct">>;
    };

export type ShiguangCopyConfig =
  | {
      readonly kind: "stock";
      readonly copyNo: string;
      /** 用户就地把个别字改过之后的文案，未改字时不存。 */
      readonly text?: ShiguangCopyTextOverride;
    }
  | { readonly kind: "custom"; readonly maskDataUrl: string; readonly sourceName: string; readonly width: number; readonly height: number }
  | { readonly kind: "none" };

export interface ShiguangOutsidePlacement {
  readonly heightPct: number;
  readonly gapPct: number;
  readonly footOffsetPct: number;
  readonly mirror: boolean;
  readonly standingZone?: ShiguangStandingZone;
}

export interface ShiguangShadowSettings {
  readonly contactStrength: number;
  readonly castStrength: number;
  readonly wallStrength: number;
  readonly ambientTintStrength: number;
}

export type ShiguangSignatureConfig =
  | { readonly kind: "none" }
  | {
      readonly kind: "font";
      readonly text: string;
      readonly fontId: ShiguangSignatureFontId;
      readonly presetId: ShiguangSignaturePresetId;
      readonly renderedDataUrl: string;
      readonly followCopyInk: boolean;
      readonly inkHex?: string;
    }
  | {
      readonly kind: "uploaded";
      readonly imageDataUrl: string;
      readonly sourceName: string;
      readonly followCopyInk: boolean;
      readonly inkHex?: string;
    };

export interface ShiguangLeftMountSettings {
  readonly inkChoice: string;
  readonly copyPlacement?: ShiguangCopyPlacement;
  readonly angleDeg: number;
  readonly curvePct?: number;
  readonly perspectivePct?: number;
  readonly shiftPct: number;
  readonly verticalShiftPct?: number;
  readonly scalePct: number;
  readonly sigOffsetXPct?: number;
  readonly sigOffsetYPct?: number;
  readonly sigScalePct?: number;
}

export const SHIGUANG_COPY_SCALE_MIN = 50;
export const SHIGUANG_COPY_SCALE_MAX = 350;
export const SHIGUANG_SIG_SCALE_MIN = 40;
export const SHIGUANG_SIG_SCALE_MAX = 180;
export const SHIGUANG_DEFAULT_SIG_SCALE_PCT = 80;

export function createDefaultLeftMount(
  styleOrAngle:
    | number
    | Pick<ShiguangWallStyle, "angle" | "curve" | "perspective" | "shiftX" | "shiftY">,
): ShiguangLeftMountSettings {
  if (typeof styleOrAngle === "number") {
    return {
      inkChoice: "preset",
      copyPlacement: "left-wall",
      angleDeg: styleOrAngle,
      curvePct: 0,
      perspectivePct: 0,
      shiftPct: 0,
      verticalShiftPct: 0,
      scalePct: 100,
      sigOffsetXPct: 0,
      sigOffsetYPct: 0,
      sigScalePct: SHIGUANG_DEFAULT_SIG_SCALE_PCT,
    };
  }
  return {
    inkChoice: "preset",
    copyPlacement: "left-wall",
    angleDeg: styleOrAngle.angle,
    curvePct: styleOrAngle.curve ?? 0,
    perspectivePct: styleOrAngle.perspective ?? 0,
    shiftPct: styleOrAngle.shiftX ?? 0,
    verticalShiftPct: styleOrAngle.shiftY ?? 0,
    scalePct: 100,
    sigOffsetXPct: 0,
    sigOffsetYPct: 0,
    sigScalePct: SHIGUANG_DEFAULT_SIG_SCALE_PCT,
  };
}

export interface ShiguangWallTone {
  readonly tintHex?: string;
  readonly shade: number;
}

export interface ShiguangFrameTone {
  readonly colorHex?: string;
  readonly shade: number;
}

export interface ShiguangShopRecipe {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly wallStyleId: string;
  readonly wallTone?: ShiguangWallTone;
  readonly framePresetId: string;
  readonly frameLayout?: ShiguangFrameLayout;
  readonly frameShape?: ShiguangFrameShape;
  readonly frameTone?: ShiguangFrameTone;
  readonly frameFit: ShiguangFrameFitMode;
  readonly copyNo: string;
  readonly figureSource: ShiguangOutsideFigureSource;
  readonly placement: ShiguangOutsidePlacement;
  readonly shadows: ShiguangShadowSettings;
  readonly signatureFontId: ShiguangSignatureFontId;
  readonly signaturePresetId: ShiguangSignaturePresetId;
  readonly mount: ShiguangLeftMountSettings;
}

export const SHIGUANG_ORDER_SCHEMA_VERSION = 2;

export type ShiguangCutoutVersionSource =
  | "legacy"
  | "auto-first"
  | "auto-qc-redo"
  | "ai-outside"
  | "ai-matting"
  | "ai-gaze-fix"
  | "ai-text-edit"
  | "direct-upload"
  | "manual-lasso"
  | "manual-mask";

export interface ShiguangCutoutVersion {
  readonly id: string;
  /** Immutable un-feathered source cutout. Empty string only for legacy orders whose raw un-feathered cutout was already lost. */
  readonly rawCutoutUrl: string;
  readonly displayCutoutUrl: string;
  readonly source: ShiguangCutoutVersionSource;
  readonly label: string;
  readonly createdAt: number;
  readonly parentVersionId?: string;
  readonly instruction?: string;
  readonly refPhotoUrl?: string;
  readonly figureSource: ShiguangOutsideFigureSource;
  readonly mirror: boolean;
  readonly defaultEyesOut: NormalizedPoint | null;
  readonly pendingRawImageUrl?: string;
  readonly qcStatus?: "passed" | "failed" | "unavailable";
  readonly qcIssues?: readonly string[];
}

export interface ShiguangOrderState {
  readonly schemaVersion?: number;
  readonly orderRevision?: number;
  readonly inputRevision?: number;
  readonly cutoutVersions?: readonly ShiguangCutoutVersion[];
  readonly activeCutoutVersionId?: string;
  readonly lastExportedRevision?: number;
  readonly lastExportedVersionId?: string;
  readonly missingAssetFields?: readonly string[];
  readonly projectId: string;
  readonly title: string;
  readonly edition?: ShiguangEditionId;
  /** 自动出片的单子才有。 */
  readonly auto?: ShiguangAutoPlan;
  readonly customerName: string;
  readonly orderNo: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly mainPhotoUrl: string;
  readonly mainPhotoName: string;
  readonly mainPhotoRawId?: string;
  readonly secondaryPhotoUrl?: string;
  readonly secondaryPhotoName?: string;
  readonly secondaryPhotoRawId?: string;
  readonly secondaryFaceDirection?: ShiguangFaceDirection;
  readonly secondaryFrameFit?: ShiguangFrameFitMode;
  readonly secondaryFrameCrop?: ShiguangFrameCrop;
  readonly peopleKind: ShiguangPeopleKind;
  readonly faceDirection: ShiguangFaceDirection;
  readonly groupProtagonistNote: string;
  readonly frameLayout?: ShiguangFrameLayout;
  readonly frameShape?: ShiguangFrameShape;
  readonly frameFit: ShiguangFrameFitMode;
  readonly frameCrop: ShiguangFrameCrop;
  readonly wall: ShiguangWallConfig;
  readonly wallTone?: ShiguangWallTone;
  readonly framePresetId: string;
  readonly frameTone?: ShiguangFrameTone;
  readonly copy: ShiguangCopyConfig;
  readonly figureSource: ShiguangOutsideFigureSource;
  readonly secondRefUrl: string;
  readonly secondRefName: string;
  readonly poseInstruction: string;
  readonly extraFigureNotes: string;
  readonly cutoutDataUrl: string;
  readonly cutoutSourceLabel: string;
  readonly edgeRefine: ShiguangEdgeRefine;
  readonly cutoutPreviewBg: ShiguangCutoutPreviewBg;
  readonly placement: ShiguangOutsidePlacement;
  readonly eyesIn: NormalizedPoint | null;
  readonly eyesOut: NormalizedPoint | null;
  readonly shadows: ShiguangShadowSettings;
  readonly signature: ShiguangSignatureConfig;
  readonly mount: ShiguangLeftMountSettings;
}

let wallCatalog: readonly ShiguangWallStyle[] = SHIGUANG_WALL_STYLES;

/** 浏览器读到共享墙模板库后调用；须包含已停用的墙，旧制作单才能照原样打开。 */
export function setShiguangWallCatalog(styles: readonly ShiguangWallStyle[]): void {
  wallCatalog = styles;
}

export function getShiguangStyleById(styleId: string): ShiguangWallStyle {
  return wallCatalog.find((s) => s.id === styleId) ?? SHIGUANG_WALL_STYLES[0];
}

export function getShiguangCopyByNo(copyNo: string): ShiguangCopyTemplate {
  return SHIGUANG_COPY_TEMPLATES.find((c) => c.no === copyNo) ?? SHIGUANG_COPY_TEMPLATES[0];
}

export function getShiguangFrameById(frameId: string): ShiguangFramePreset {
  return SHIGUANG_FRAME_PRESETS.find((f) => f.id === frameId) ?? SHIGUANG_FRAME_PRESETS[0];
}

export function createInitialShiguangOrder(styleId = "01", projectId = `sg_${Date.now().toString(36)}`): ShiguangOrderState {
  const style = getShiguangStyleById(styleId);
  if (style.edition && style.edition !== "standard") {
    return createInitialShiguangOrderForEdition(style.edition, style.id, projectId);
  }
  const now = Date.now();
  const isFamilyDefault = styleId === "16";
  return {
    schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
    orderRevision: 1,
    inputRevision: 1,
    cutoutVersions: [],
    activeCutoutVersionId: undefined,
    projectId,
    title: `${style.id} ${style.label}`,
    edition: "standard",
    customerName: "",
    orderNo: "",
    createdAt: now,
    updatedAt: now,
    mainPhotoUrl: "",
    mainPhotoName: "",
    peopleKind: isFamilyDefault ? "group" : "single",
    faceDirection: "right",
    groupProtagonistNote: "",
    frameFit: isFamilyDefault ? "contain" : "cover",
    frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
    wall: { kind: "builtin", styleId: style.id },
    framePresetId: "matte_black",
    copy: { kind: "stock", copyNo: style.recommendedCopyNo },
    figureSource: "ai",
    secondRefUrl: "",
    secondRefName: "",
    poseInstruction: SHIGUANG_POSE_OPTIONS[0],
    extraFigureNotes: "",
    cutoutDataUrl: "",
    cutoutSourceLabel: "",
    edgeRefine: { shrinkPx: 0, featherPx: 0 },
    cutoutPreviewBg: "wall",
    placement: { heightPct: 52, gapPct: SHIGUANG_DEFAULT_GAP_PCT, footOffsetPct: 0, mirror: false, standingZone: "single" },
    eyesIn: null,
    eyesOut: null,
    shadows: { contactStrength: 82, castStrength: 68, wallStrength: 55, ambientTintStrength: 7 },
    signature: {
      kind: "font",
      text: "",
      fontId: "zhimangxing",
      presetId: "A03",
      renderedDataUrl: "",
      followCopyInk: true,
    },
    mount: createDefaultLeftMount(style),
  };
}

export function createInitialShiguangOrderForEdition(
  edition: Exclude<ShiguangEditionId, "standard">,
  styleId?: string,
  projectId = `sg_${Date.now().toString(36)}`,
): ShiguangOrderState {
  const preset = getShiguangNewbornEdition(edition) ?? SHIGUANG_NEWBORN_EDITIONS[0];
  const style = getShiguangStyleById(styleId || preset.defaultStyleId);
  const now = Date.now();
  const copyNo =
    style.edition === edition ? style.recommendedCopyNo : preset.defaultCopyNo;
  return {
    schemaVersion: SHIGUANG_ORDER_SCHEMA_VERSION,
    orderRevision: 1,
    inputRevision: 1,
    cutoutVersions: [],
    activeCutoutVersionId: undefined,
    projectId,
    title: `${preset.badge} · ${style.id} ${style.label}`,
    edition: preset.id,
    customerName: "",
    orderNo: "",
    createdAt: now,
    updatedAt: now,
    mainPhotoUrl: "",
    mainPhotoName: "",
    peopleKind: preset.defaultPeopleKind,
    faceDirection: "right",
    groupProtagonistNote: preset.id === "newborn-wedding" ? "夫妻双人婚纱全身照" : "",
    frameFit: "cover",
    frameCrop: { ...DEFAULT_SHIGUANG_FRAME_CROP },
    wall: { kind: "builtin", styleId: style.id },
    framePresetId: preset.defaultFramePresetId,
    copy: { kind: "stock", copyNo },
    figureSource: preset.defaultFigureSource,
    secondRefUrl: "",
    secondRefName: "",
    poseInstruction: SHIGUANG_POSE_OPTIONS[0],
    extraFigureNotes: "",
    cutoutDataUrl: "",
    cutoutSourceLabel: "",
    edgeRefine: { shrinkPx: 0, featherPx: 0 },
    cutoutPreviewBg: "wall",
    placement: {
      heightPct: preset.defaultHeightPct,
      gapPct: preset.defaultGapPct,
      footOffsetPct: 0,
      mirror: false,
      standingZone: preset.defaultStandingZone,
    },
    eyesIn: null,
    eyesOut: null,
    shadows: { contactStrength: 82, castStrength: 68, wallStrength: 55, ambientTintStrength: 7 },
    signature: {
      kind: "font",
      text: "",
      fontId: "zhimangxing",
      presetId: "A03",
      renderedDataUrl: "",
      followCopyInk: true,
    },
    mount: createDefaultLeftMount(style),
  };
}

/**
 * 依据客片平均色温和明度推荐最契合的 3 款原色光影墙（离线兜底选款辅助，绝不重染样片墙面）。
 */
export function recommendWallStyleIdsForRgb(rgb: readonly [number, number, number]): string[] {
  const [r, g, b] = rgb;
  return [...SHIGUANG_WALL_STYLES]
    .map((style) => {
      const [wr, wg, wb] = style.wallToneRgb;
      const dr = r - wr;
      const dg = g - wg;
      const db = b - wb;
      const dist = Math.sqrt(dr * dr * 0.35 + dg * dg * 0.45 + db * db * 0.2);
      return { id: style.id, dist };
    })
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 3)
    .map((x) => x.id);
}
