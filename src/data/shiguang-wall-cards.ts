import { SHIGUANG_WALL_STYLES, type ShiguangWallStyle } from "@/data/shiguang-catalog";

/**
 * 拍摄类型，按优先级从高到低：一张照片同时符合几类时取靠前的一类。
 * criteria 给 Jev 识别客片用，wallCriteria 给 Jev 判断一面空墙适合哪类客片用。
 */
export const SHIGUANG_SCENES = [
  { id: "wedding", label: "新人婚纱", criteria: "bride and groom, or a bride in a wedding gown", wallCriteria: "church window, chandelier, or ceremonial wedding mood" },
  { id: "newborn", label: "孕妇或新生儿", criteria: "pregnant woman, newborn baby, or a mother holding a newborn", wallCriteria: "very soft cream or homely light, moon, or dried flowers" },
  { id: "crown", label: "皇冠与公主王子", criteria: "wearing a crown or tiara, or royal princess/prince costume", wallCriteria: "crown-shaped light or royal stage lighting" },
  { id: "fairy", label: "花仙子与蝴蝶", criteria: "flower fairy, butterfly, or angel-wing costume", wallCriteria: "butterfly, wing, or fairy-like light pattern" },
  { id: "chinese", label: "汉服旗袍新中式", criteria: "hanfu, qipao, or new Chinese style clothing", wallCriteria: "mountains, ink wash, celadon, or oriental mood" },
  { id: "dance", label: "芭蕾与舞蹈", criteria: "ballet tutu, dancewear, or a dance pose", wallCriteria: "round spotlight or dance stage light" },
  { id: "suit", label: "西装与职业照", criteria: "suit, blazer, or business portrait", wallCriteria: "clean minimal wall with crisp side light" },
  { id: "jacket", label: "夹克运动与少年", criteria: "jacket, sportswear, sweater, or a casual boy or teenager", wallCriteria: "strong slanted sunlight or simple window shadows" },
  { id: "family", label: "全家福与亲子", criteria: "family, parent and child, or a group of two or more people", wallCriteria: "warm, cozy, earthy light for a gathering" },
  { id: "gown", label: "成人礼服长裙", criteria: "adult woman in an evening gown or elegant long dress", wallCriteria: "plain elegant curved wall with soft glow" },
  { id: "sweet", label: "儿童纱裙与生日", criteria: "young child in a tulle or party dress, or a birthday portrait", wallCriteria: "sweet, gentle, pastel or dreamy light" },
  { id: "daily", label: "其他日常照片", criteria: "everyday clothing or anything not described above", wallCriteria: "neutral versatile wall without a distinct theme" },
] as const;

export type ShiguangSceneId = (typeof SHIGUANG_SCENES)[number]["id"];
export type ShiguangTone = "dark" | "light";

export function isShiguangSceneId(value: unknown): value is ShiguangSceneId {
  return SHIGUANG_SCENES.some((scene) => scene.id === value);
}

/** 卡片上允许人改的项；改过的项 AI 不再覆盖。 */
export const SHIGUANG_WALL_CARD_FIELDS = ["label", "scenes", "tone", "horizon", "foot", "ink", "enabled"] as const;
export type ShiguangWallCardField = (typeof SHIGUANG_WALL_CARD_FIELDS)[number];

export interface ShiguangWallCardValues {
  readonly label: string;
  readonly scenes: readonly ShiguangSceneId[];
  readonly tone: ShiguangTone;
  readonly horizon: number;
  readonly foot: number;
  readonly ink: string;
  readonly enabled: boolean;
}

export interface ShiguangWallCard {
  readonly style: ShiguangWallStyle;
  readonly scenes: readonly ShiguangSceneId[];
  readonly tone: ShiguangTone;
  readonly enabled: boolean;
  readonly builtin: boolean;
  readonly editedFields: readonly ShiguangWallCardField[];
  readonly updatedBy: string;
  readonly updatedAt: number;
}

export type ShiguangSceneFirstPicks = Readonly<Partial<Record<ShiguangSceneId, string>>>;

export interface ShiguangWallLibrary {
  readonly cards: readonly ShiguangWallCard[];
  /** 每类照片的首选墙。 */
  readonly firstPicks: ShiguangSceneFirstPicks;
}

/** 内置墙适合的拍摄类型；16 号同时补上黑西装、黑礼服没有深墙可用的缺口。 */
const BUILTIN_SCENES: Readonly<Record<string, readonly ShiguangSceneId[]>> = {
  "01": ["crown"], "02": ["crown"], "03": ["fairy"], "04": ["daily"], "05": ["dance"],
  "06": ["chinese"], "07": ["chinese"], "08": ["sweet"], "09": ["gown"], "10": ["gown"],
  "11": ["suit"], "12": ["fairy"], "13": ["chinese"], "14": ["sweet"], "15": ["dance"],
  "16": ["family", "suit", "gown"], "17": ["jacket"], "18": ["suit"], "19": ["family"], "20": ["jacket"],
  "21": ["daily"], "22": ["newborn"], "23": ["newborn"], "24": ["wedding"], "25": ["wedding"],
};

export const DEFAULT_SHIGUANG_FIRST_PICKS: Readonly<Record<ShiguangSceneId, string>> = {
  wedding: "24", newborn: "22", crown: "01", fairy: "03", chinese: "06", dance: "05",
  suit: "11", jacket: "20", family: "16", gown: "09", sweet: "14", daily: "21",
};

/** 深墙调不成浅墙，浅墙也调不深，所以深浅要在选墙时就定下来。 */
export function toneOfRgb([r, g, b]: readonly [number, number, number]): ShiguangTone {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 100 ? "dark" : "light";
}

export const BUILTIN_SHIGUANG_WALL_CARDS: readonly ShiguangWallCard[] = SHIGUANG_WALL_STYLES.map((style) => ({
  style,
  scenes: BUILTIN_SCENES[style.id] ?? ["daily"],
  tone: toneOfRgb(style.wallToneRgb),
  enabled: true,
  builtin: true,
  editedFields: [],
  updatedBy: "",
  updatedAt: 0,
}));

export const BUILTIN_SHIGUANG_WALL_LIBRARY: ShiguangWallLibrary = {
  cards: BUILTIN_SHIGUANG_WALL_CARDS,
  firstPicks: DEFAULT_SHIGUANG_FIRST_PICKS,
};

/** 搭配表的一行：这类照片可用的墙，首选在前。停用的墙自动退出。 */
export function listWallsForScene(library: ShiguangWallLibrary, scene: ShiguangSceneId): readonly ShiguangWallCard[] {
  const first = library.firstPicks[scene];
  return library.cards
    .filter((card) => card.enabled && card.scenes.includes(scene))
    .sort((a, b) => Number(b.style.id === first) - Number(a.style.id === first));
}

/**
 * 为一单客片排出候选墙，第一面用于成片，其余作为备选版本。
 * 先按拍摄类型取墙，再让深浅与衣服一致的排前面；这一类没有墙可用时改用「其他日常」。
 */
export function rankWallsForPhoto(
  library: ShiguangWallLibrary,
  scene: ShiguangSceneId,
  clothingTone: ShiguangTone,
): readonly ShiguangWallCard[] {
  const matched = listWallsForScene(library, scene);
  const daily = matched.length > 0 ? matched : listWallsForScene(library, "daily");
  const usable = daily.length > 0 ? daily : library.cards.filter((card) => card.enabled);
  return [...usable].sort((a, b) => Number(b.tone === clothingTone) - Number(a.tone === clothingTone));
}
