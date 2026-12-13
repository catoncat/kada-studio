import type { AspectRatioOption } from "@/types/kada";

export interface T2IInspirationTemplate {
  id: string;
  title: string;
  badge: string;
  ratio: AspectRatioOption;
  prompt: string;
}

export interface TextEditQuickEffect {
  id: string;
  title: string;
  badge: string;
  prompt: string;
}

export const TEXT_EDIT_QUICK_EFFECTS: readonly TextEditQuickEffect[] = [
  {
    id: "starlight-fx",
    title: "星光特效",
    badge: "梦幻光效",
    prompt:
      "仅在人物面部以外的前后景空间自然叠加细腻梦幻的星光与微闪星芒光点特效，仅焦外光点柔和虚化，保持原图整体白平衡与冷暖色温基准不变，不遮挡、不重绘人物面部五官与唇部神态，人物主体与五官细节保持清晰锐利",
  },
  {
    id: "snow-fx",
    title: "雪景特效",
    badge: "冬日氛围",
    prompt:
      "仅在人物面部以外的环境与前后景空间叠加唯美冬日雪景特效，空气中飘落大小错落、焦外柔和虚化的轻柔雪花，保持原图白平衡、冷暖色温与人物肤色基准一致，不改变整体画面色调，雪花不遮挡面部、保持每位人物面部五官与原始唇部神态1:1原样不变",
  },
  {
    id: "golden-backlight",
    title: "暖阳逆光",
    badge: "商业追光",
    prompt:
      "在严格保持原图构图比例、每位人物五官骨相、表情妆容细节、肢体手脚比例与道具轮廓像素级不变的前提下，仅无损叠加日落黄金时刻暖金侧逆光、细腻发丝轮廓光与空气感丁达尔光束，柔和焦外光晕不遮挡面部、不重绘变形、不发虚",
  },
  {
    id: "falling-petals",
    title: "花瓣飘落",
    badge: "浪漫前景",
    prompt:
      "在前景与中景自然叠加随风轻扬的柔粉花瓣飘落特效，前景花瓣柔和虚化，保持原图整体白平衡、色温与肤色基准不变，不遮挡、不重绘人物面部五官与表情神态",
  },
  {
    id: "dreamy-bokeh",
    title: "柔光光斑",
    badge: "电影散景",
    prompt:
      "在前景与背景焦外局部叠加柔和散景圆斑光晕，提升画面空气感与商业杂志氛围，严格保持原图整体白平衡、冷暖色温与人物肤色不变，人物主体、五官眼神与衣物纹理清晰锐利、不遮挡不重绘人物面部",
  },
  {
    id: "soap-bubbles",
    title: "水光泡泡",
    badge: "童趣特效",
    prompt:
      "在画面周围自然叠加晶莹折射彩色肥皂泡泡特效，带有柔和前后景深虚化，保持原图整体白平衡与色温基准不变，不遮挡、不重绘人物五官，保持五官神态与原图一致",
  },
  {
    id: "clean-clutter",
    title: "消除杂物",
    badge: "画面净化",
    prompt:
      "智能清除画面背景中的杂物、路人、电线与穿帮瑕疵，自然无痕补齐干净简洁的背景环境，严格保持原图整体白平衡、冷暖色温、人物主体与五官神态完全不变",
  },
  {
    id: "blue-hour-film",
    title: "电影蓝调",
    badge: "影调氛围",
    prompt:
      "将画面整体氛围调整为静谧高级的蓝调时刻电影质感，暗部微蓝冷调、人物面部受光通透自然，严格锁定人物五官结构、表情与肤质清晰度不变不重绘",
  },
];

export const T2I_STUDIO_TEMPLATES: readonly T2IInspirationTemplate[] = [
  {
    id: "backdrop-plate",
    title: "商业空镜底板",
    badge: "置景底板",
    ratio: "3:4",
    prompt:
      "极简高级灰法式拱门商业影棚空镜底板，无人物，柔和侧窗漫射主光配合细腻空间景深层次，微水泥肌理墙面与温润木质地板过渡自然，供影楼商业人像溶图合成使用",
  },
  {
    id: "nine-grid-sheet",
    title: "九宫格分镜样片",
    badge: "3×3 分镜",
    ratio: "3:4",
    prompt:
      "3×3 九宫格商业摄影样片联系表（Contact Sheet），同一青年东方女性模特与米白羊绒穿搭在九个独立画格中呈现特写、半身、侧颜回眸、行走与全景等不同景别姿态，全片统一暖金胶片光影与色调",
  },
  {
    id: "bokeh-light-plate",
    title: "光斑背景板",
    badge: "光学气氛",
    ratio: "3:4",
    prompt:
      "商业摄影焦外光学背景底板，无人物，日落黄金时刻穿透木质百叶窗的丁达尔体积光束与柔和暖金散景圆斑，85mm f/1.4 奶油虚化层次，空气感通透细腻",
  },
  {
    id: "couture-bridal",
    title: "高定婚纱样片",
    badge: "样片研发",
    ratio: "2:3",
    prompt:
      "高定极简重工缎面婚纱商业杂志样片，东方新娘优雅侧身回眸，八角柔光箱主光勾勒细腻通透肌肤纹理，暖金发丝轮廓逆光立体剥离深灰暗房背景，85mm 人像镜头浅景深",
  },
  {
    id: "neo-chinese-set",
    title: "新中式美学空镜",
    badge: "东方置景",
    ratio: "4:3",
    prompt:
      "新中式东方美学影棚置景空镜，无人物，素雅宣纸屏风、疏影翠竹与青瓷茶席，柔和天光漫射投下斑驳竹影，克制低饱和青灰与胡桃木影调，空间透视端正",
  },
  {
    id: "kids-sunroom",
    title: "阳光房纪实置景",
    badge: "儿童置景",
    ratio: "3:4",
    prompt:
      "原木奶油风自然光影棚空镜底板，无人物，通透大落地格子窗洒入清晨暖白阳光，亚麻软垫、藤编座椅与绿植前景虚化，干净治愈商业儿童摄影置景",
  },
];

export function joinPromptClauses(
  parts: Array<string | undefined | null>
): string {
  const cleaned = parts
    .map((p) => (p ?? "").trim().replace(/[；;，,\s]+$/, ""))
    .filter(Boolean);
  return cleaned.join("；");
}

export function togglePromptSnippet(current: string, snippet: string): {
  next: string;
  added: boolean;
} {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return { next: current, added: false };
  if (current.includes(cleanSnippet)) {
    const next = current
      .replace(cleanSnippet, "")
      .replace(/[；;]\s*[；;]+/g, "；")
      .replace(/^[；;，,\s]+|[；;，,\s]+$/g, "");
    return { next, added: false };
  }
  return {
    next: joinPromptClauses([current, cleanSnippet]),
    added: true,
  };
}
