export type LayoutTemplateCategory =
  | "满月"
  | "百天"
  | "周岁"
  | "成长"
  | "古风"
  | "亲子"
  | "节日"
  | "门店自建";

export const LAYOUT_TEMPLATE_CATEGORIES: LayoutTemplateCategory[] = [
  "满月",
  "百天",
  "周岁",
  "成长",
  "古风",
  "亲子",
  "节日",
  "门店自建",
];

export type LayoutTemplateSource = "builtin-blueprint" | "server-ref" | "custom";

export interface LayoutTemplateItem {
  id: string;
  name: string;
  category: LayoutTemplateCategory;
  source: LayoutTemplateSource;
  imageUrl: string;
  width: number;
  height: number;
  subtitle?: string;
}

interface BlueprintFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  rx?: number;
  role: "hero" | "sub";
  tilt?: number;
}

interface BlueprintSpec {
  id: string;
  name: string;
  category: LayoutTemplateCategory;
  subtitle: string;
  bgFrom: string;
  bgTo: string;
  accent: string;
  ink: string;
  cardFill: string;
  titleBox: { x: number; y: number; align: "start" | "middle" | "end"; title: string; sub: string };
  frames: BlueprintFrame[];
}

const BLUEPRINT_SPECS: BlueprintSpec[] = [
  {
    id: "bp-cream-editorial",
    name: "奶油杂志 · 1主6辅",
    category: "满月",
    subtitle: "左大主图 + 右错落六连拍 + 顶部留白标题",
    bgFrom: "#F5EEE1",
    bgTo: "#EADEC9",
    accent: "#B89362",
    ink: "#4B3B28",
    cardFill: "#DFD0B7",
    titleBox: { x: 470, y: 78, align: "start", title: "奶油极简留白", sub: "1 主人物 + 6 自然小美姿" },
    frames: [
      { x: 44, y: 40, w: 360, h: 420, rx: 14, role: "hero" },
      { x: 470, y: 140, w: 150, h: 150, rx: 10, role: "sub" },
      { x: 636, y: 124, w: 140, h: 166, rx: 10, role: "sub" },
      { x: 792, y: 148, w: 164, h: 142, rx: 10, role: "sub" },
      { x: 470, y: 310, w: 168, h: 146, rx: 10, role: "sub" },
      { x: 654, y: 310, w: 138, h: 146, rx: 10, role: "sub" },
      { x: 808, y: 310, w: 148, h: 146, rx: 10, role: "sub" },
    ],
  },
  {
    id: "bp-mist-blue-story",
    name: "雾霾蓝叙事 · 双主5辅",
    category: "百天",
    subtitle: "左右双主人物呼应 + 中间五小美姿胶片带",
    bgFrom: "#E5EEF4",
    bgTo: "#CFDCE6",
    accent: "#5D7D95",
    ink: "#263B4C",
    cardFill: "#C1D1DE",
    titleBox: { x: 500, y: 84, align: "middle", title: "双主呼应跨页", sub: "左/右大主图 + 中央节奏组图" },
    frames: [
      { x: 38, y: 52, w: 230, h: 396, rx: 16, role: "hero" },
      { x: 732, y: 52, w: 230, h: 396, rx: 16, role: "hero" },
      { x: 300, y: 142, w: 124, h: 138, rx: 10, role: "sub" },
      { x: 438, y: 130, w: 124, h: 150, rx: 10, role: "sub" },
      { x: 576, y: 142, w: 124, h: 138, rx: 10, role: "sub" },
      { x: 332, y: 302, w: 154, h: 146, rx: 10, role: "sub" },
      { x: 514, y: 302, w: 154, h: 146, rx: 10, role: "sub" },
    ],
  },
  {
    id: "bp-apricot-birthday",
    name: "杏粉周岁 · 拱门环绕",
    category: "周岁",
    subtitle: "中央大拱门主像 + 两侧活泼六连动作",
    bgFrom: "#F8E9E2",
    bgTo: "#EED6CB",
    accent: "#B87A68",
    ink: "#51332B",
    cardFill: "#E4C5B8",
    titleBox: { x: 500, y: 452, align: "middle", title: "拱门仪式感", sub: "中心焦点主图 + 两侧俏皮小动作" },
    frames: [
      { x: 376, y: 34, w: 248, h: 356, rx: 124, role: "hero" },
      { x: 44, y: 52, w: 138, h: 156, rx: 12, role: "sub", tilt: -2 },
      { x: 202, y: 80, w: 140, h: 148, rx: 12, role: "sub", tilt: 1.5 },
      { x: 80, y: 248, w: 198, h: 148, rx: 12, role: "sub", tilt: -1 },
      { x: 658, y: 80, w: 140, h: 148, rx: 12, role: "sub", tilt: -1.5 },
      { x: 818, y: 52, w: 138, h: 156, rx: 12, role: "sub", tilt: 2 },
      { x: 722, y: 248, w: 198, h: 148, rx: 12, role: "sub", tilt: 1 },
    ],
  },
  {
    id: "bp-sage-growth",
    name: "鼠尾草森系 · 阶梯成长",
    category: "成长",
    subtitle: "右大主像 + 左下阶梯抠像排列 + 清新留白",
    bgFrom: "#E6EFE4",
    bgTo: "#D2E0CF",
    accent: "#648263",
    ink: "#2A3E2A",
    cardFill: "#C1D3BE",
    titleBox: { x: 54, y: 86, align: "start", title: "森系清新留白", sub: "大面积呼吸感 + 阶梯动作流" },
    frames: [
      { x: 618, y: 38, w: 338, h: 424, rx: 14, role: "hero" },
      { x: 48, y: 154, w: 158, h: 132, rx: 10, role: "sub" },
      { x: 224, y: 130, w: 162, h: 156, rx: 10, role: "sub" },
      { x: 404, y: 104, w: 174, h: 182, rx: 10, role: "sub" },
      { x: 48, y: 306, w: 162, h: 152, rx: 10, role: "sub" },
      { x: 228, y: 306, w: 162, h: 152, rx: 10, role: "sub" },
      { x: 408, y: 306, w: 170, h: 152, rx: 10, role: "sub" },
    ],
  },
  {
    id: "bp-guofeng-scroll",
    name: "素雅国风 · 长卷印章",
    category: "古风",
    subtitle: "宣纸底纹长卷 + 圆形团扇主像 + 五小姿",
    bgFrom: "#F2ECE0",
    bgTo: "#E2D7C3",
    accent: "#9F4D3D",
    ink: "#3C3024",
    cardFill: "#D5C6AE",
    titleBox: { x: 382, y: 86, align: "start", title: "国风长卷留白", sub: "团扇主图 + 错落小景与朱印点缀" },
    frames: [
      { x: 52, y: 66, w: 282, h: 368, rx: 141, role: "hero" },
      { x: 378, y: 156, w: 170, h: 136, rx: 8, role: "sub" },
      { x: 568, y: 156, w: 170, h: 136, rx: 8, role: "sub" },
      { x: 758, y: 66, w: 192, h: 226, rx: 8, role: "sub" },
      { x: 378, y: 312, w: 268, h: 126, rx: 8, role: "sub" },
      { x: 666, y: 312, w: 284, h: 126, rx: 8, role: "sub" },
    ],
  },
  {
    id: "bp-soft-white-family",
    name: "柔白画报 · 宽屏拼贴",
    category: "亲子",
    subtitle: "柔白画廊底色 + 一大主画 + 五景深抓拍",
    bgFrom: "#F8F7F2",
    bgTo: "#ECEAE1",
    accent: "#8A7A63",
    ink: "#332E27",
    cardFill: "#DCD7CB",
    titleBox: { x: 54, y: 422, align: "start", title: "画报感大留白", sub: "简洁格线 + 1 大主图与 5 抓拍" },
    frames: [
      { x: 50, y: 42, w: 416, h: 332, rx: 8, role: "hero" },
      { x: 492, y: 42, w: 220, h: 196, rx: 8, role: "sub" },
      { x: 730, y: 42, w: 220, h: 196, rx: 8, role: "sub" },
      { x: 492, y: 256, w: 140, h: 196, rx: 8, role: "sub" },
      { x: 650, y: 256, w: 140, h: 196, rx: 8, role: "sub" },
      { x: 808, y: 256, w: 142, h: 196, rx: 8, role: "sub" },
    ],
  },
];

function renderBlueprintSvgDataUrl(spec: BlueprintSpec): string {
  const framesSvg = spec.frames
    .map((f, idx) => {
      const cx = f.x + f.w / 2;
      const cy = f.y + f.h / 2;
      const transform = f.tilt ? ` transform="rotate(${f.tilt} ${cx} ${cy})"` : "";
      const headR = Math.round(Math.min(f.w, f.h) * (f.role === "hero" ? 0.14 : 0.16));
      const bodyW = Math.round(headR * 2.5);
      const bodyH = Math.round(Math.min(f.w, f.h) * 0.34);
      const stroke = f.role === "hero" ? spec.accent : `${spec.accent}88`;
      const strokeW = f.role === "hero" ? 2.5 : 1.5;
      return `<g${transform}>
        <rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" rx="${f.rx ?? 10}" fill="${spec.cardFill}" stroke="${stroke}" stroke-width="${strokeW}"/>
        <circle cx="${cx}" cy="${cy - headR * 0.9}" r="${headR}" fill="${spec.bgFrom}" opacity="0.62"/>
        <rect x="${cx - bodyW / 2}" y="${cy + headR * 0.35}" width="${bodyW}" height="${bodyH}" rx="${Math.round(bodyW / 2)}" fill="${spec.bgFrom}" opacity="0.52"/>
        <text x="${f.x + 12}" y="${f.y + 22}" font-size="11" font-family="sans-serif" fill="${spec.ink}" opacity="0.65">${f.role === "hero" ? "主" : `姿${idx}`}</text>
      </g>`;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500" viewBox="0 0 1000 500">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${spec.bgFrom}"/>
        <stop offset="100%" stop-color="${spec.bgTo}"/>
      </linearGradient>
    </defs>
    <rect width="1000" height="500" fill="url(#bg)"/>
    <line x1="500" y1="14" x2="500" y2="486" stroke="${spec.accent}" stroke-opacity="0.22" stroke-dasharray="5 6" stroke-width="1.5"/>
    <rect x="16" y="16" width="968" height="468" rx="14" fill="none" stroke="${spec.accent}" stroke-opacity="0.28" stroke-width="1.2"/>
    ${framesSvg}
    <text x="${spec.titleBox.x}" y="${spec.titleBox.y}" text-anchor="${spec.titleBox.align}" font-size="24" font-weight="600" font-family="'PingFang SC','Microsoft YaHei',sans-serif" fill="${spec.ink}" opacity="0.88">${spec.titleBox.title}</text>
    <text x="${spec.titleBox.x}" y="${spec.titleBox.y + 24}" text-anchor="${spec.titleBox.align}" font-size="12" font-family="'PingFang SC','Microsoft YaHei',sans-serif" fill="${spec.ink}" opacity="0.58">${spec.titleBox.sub}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const BUILTIN_LAYOUT_BLUEPRINTS: LayoutTemplateItem[] =
  BLUEPRINT_SPECS.map((spec) => ({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    source: "builtin-blueprint",
    imageUrl: renderBlueprintSvgDataUrl(spec),
    width: 1000,
    height: 500,
    subtitle: spec.subtitle,
  }));

/**
 * 将 SVG 构图样板转为 1600×800 JPEG DataURL，确保所有上游图像模型均可稳定读取 2:1 像素尺寸。
 */
export async function rasterizeTemplateForApi(
  template: LayoutTemplateItem
): Promise<string> {
  if (!template.imageUrl.startsWith("data:image/svg+xml")) {
    return template.imageUrl;
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = 1600;
      c.height = 800;
      const ctx = c.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 上下文不可用"));
        return;
      }
      ctx.fillStyle = "#F5EEE1";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL("image/jpeg", 0.92);
      c.width = 0;
      c.height = 0;
      resolve(out);
    };
    img.onerror = () => reject(new Error("内置构图样板渲染失败"));
    img.src = template.imageUrl;
  });
}
