import type { CreativeTransferKind } from "@/lib/layout-studio-prompts";

export type CreativeGuardrailId =
  | "lock-face"
  | "hd-sharpness"
  | "lock-subject"
  | "lock-scene"
  | "lock-lighting";

export interface CreativeGuardrailSpec {
  id: CreativeGuardrailId;
  label: string;
  shortLabel: string;
  description: string;
  promptClause: string;
  /** Multi-image transfer traits that conflict with locking this dimension */
  conflictsWithTraits: readonly CreativeTransferKind[];
  /** Text-edit quick effect IDs that intentionally alter this dimension */
  conflictsWithQuickEffects: readonly string[];
}

export const CREATIVE_GUARDRAILS: readonly CreativeGuardrailSpec[] = [
  {
    id: "lock-face",
    label: "锁定五官",
    shortLabel: "五官防变形",
    description:
      "基础默认开启：1:1 锁定人物骨相、眉眼眼神、鼻唇牙齿、表情与妆容贴饰（含远景/全身小脸防重绘变形）；仅在主动改表情或妆容时关闭",
    promptClause:
      "【锁定五官】以第1张原图为人物面部唯一像素基准，严格 1:1 锁定骨相脸型、眉眼形状与瞳孔眼神、鼻梁鼻翼、唇形牙齿、表情神态、面部妆容贴饰与发际线不变；尤其针对远景/中全景/全身照中小尺寸人脸，严禁重绘、美颜磨皮、五官微调、错位或糊化，特效不得遮挡面部",
    conflictsWithTraits: [],
    conflictsWithQuickEffects: [],
  },
  {
    id: "hd-sharpness",
    label: "防柔焦发虚",
    shortLabel: "高清锐度",
    description:
      "基础默认开启：继承自商业追光/高清重绘红线，保留真实皮肤肌理、根根分明发丝与织物纹理，杜绝全局柔焦与涂抹塑料感",
    promptClause:
      "【防柔焦发虚】完整保留原片商业摄影级光学锐度、真实皮肤毛孔肌理、根根分明发丝与织物细节，仅允许前景/背景焦外氛围元素自然虚化，严禁对人物主体施加全局柔焦、磨皮涂抹、塑料感或低清重采样发虚",
    conflictsWithTraits: [],
    conflictsWithQuickEffects: [],
  },
  {
    id: "lock-subject",
    label: "锁定穿搭姿态",
    shortLabel: "穿搭姿态",
    description:
      "锁定原图人物的发型轮廓、服饰款式面料、配饰、动作姿势与身体比例不变（与迁移「穿搭/姿态」互斥）",
    promptClause:
      "【锁定穿搭姿态】严格保持第1张原图人物的发型轮廓、服装款式与面料纹理、配饰细节、动作姿势及头身比例不变，不擅自换衣、改姿态或改变人物身材比例",
    conflictsWithTraits: ["clothing", "hair", "pose"],
    conflictsWithQuickEffects: [],
  },
  {
    id: "lock-scene",
    label: "锁定原景构图",
    shortLabel: "原景构图",
    description:
      "锁定原图景别、机位透视、背景墙面与既有环境结构不跑偏，适合叠加特效、调色或局部修图（与迁移「背景/构图」及光学镜头控制互斥）",
    promptClause:
      "【锁定原景构图】严格保持第1张原图的构图景别、机位透视与既有背景墙面/场景结构不变，不擅自拉远景别、裁切构图或替换未提及的环境结构",
    conflictsWithTraits: ["background", "blend"],
    conflictsWithQuickEffects: [],
  },
  {
    id: "lock-lighting",
    label: "锁定原光影",
    shortLabel: "原布光",
    description:
      "锁定原图主光方向、明暗光比与布光结构不变，适合纯调色、消除杂物等不改光线的场景（与「暖阳逆光」、迁移「光影」及光学布光控制互斥）",
    promptClause:
      "【锁定原光影】严格保持第1张原图的主光方向、明暗光比与受光结构不变，不擅自改变布光角度或制造冲突阴影",
    conflictsWithTraits: ["lighting"],
    conflictsWithQuickEffects: ["golden-backlight"],
  },
];

export const CREATIVE_GUARDRAIL_MAP: Readonly<
  Record<CreativeGuardrailId, CreativeGuardrailSpec>
> = Object.fromEntries(
  CREATIVE_GUARDRAILS.map((spec) => [spec.id, spec])
) as Record<CreativeGuardrailId, CreativeGuardrailSpec>;

export const DEFAULT_TEXT_EDIT_GUARDRAILS: readonly CreativeGuardrailId[] = [
  "lock-face",
  "hd-sharpness",
  "lock-subject",
];

export const DEFAULT_MULTI_IMAGE_GUARDRAILS: readonly CreativeGuardrailId[] = [
  "lock-face",
  "hd-sharpness",
];

const VALID_GUARDRAIL_IDS = new Set<string>(
  CREATIVE_GUARDRAILS.map((item) => item.id)
);

export function normalizeCreativeGuardrails(
  ids?: readonly string[]
): CreativeGuardrailId[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<CreativeGuardrailId>();
  const ordered: CreativeGuardrailId[] = [];
  for (const spec of CREATIVE_GUARDRAILS) {
    if (ids.includes(spec.id) && VALID_GUARDRAIL_IDS.has(spec.id) && !seen.has(spec.id)) {
      seen.add(spec.id);
      ordered.push(spec.id);
    }
  }
  return ordered;
}

export interface GuardrailToggleResult {
  nextGuardrails: CreativeGuardrailId[];
  removedTraits: CreativeTransferKind[];
  disableCameraOptical: boolean;
  disableLightingOptical: boolean;
}

/**
 * 切换保护锁定项时的冲突协调状态机：
 * 开启某项锁定时，自动释放与其语义冲突的迁移标签或光学覆盖控制器，避免提示词自相矛盾。
 */
export function toggleCreativeGuardrail(
  current: readonly CreativeGuardrailId[],
  targetId: CreativeGuardrailId,
  context?: {
    transferTraits?: readonly CreativeTransferKind[];
    cameraOpticalEnabled?: boolean;
    lightingOpticalEnabled?: boolean;
  }
): GuardrailToggleResult {
  const isActive = current.includes(targetId);
  if (isActive) {
    return {
      nextGuardrails: current.filter((id) => id !== targetId),
      removedTraits: [],
      disableCameraOptical: false,
      disableLightingOptical: false,
    };
  }

  const spec = CREATIVE_GUARDRAIL_MAP[targetId];
  const currentTraits = context?.transferTraits ?? [];
  const removedTraits = currentTraits.filter((trait) =>
    spec.conflictsWithTraits.includes(trait)
  );

  return {
    nextGuardrails: normalizeCreativeGuardrails([...current, targetId]),
    removedTraits,
    disableCameraOptical:
      targetId === "lock-scene" && Boolean(context?.cameraOpticalEnabled),
    disableLightingOptical:
      targetId === "lock-lighting" && Boolean(context?.lightingOpticalEnabled),
  };
}

/**
 * 当用户勾选迁移标签、叠加会改变光影的特效或开启光学控制器时，自动释放与之冲突的保护锁定项。
 */
export function releaseConflictingGuardrails(
  current: readonly CreativeGuardrailId[],
  trigger: {
    addedTrait?: CreativeTransferKind;
    addedQuickEffectId?: string;
    enablingCameraOptical?: boolean;
    enablingLightingOptical?: boolean;
  }
): {
  nextGuardrails: CreativeGuardrailId[];
  released: CreativeGuardrailId[];
} {
  const released: CreativeGuardrailId[] = [];
  const nextGuardrails = current.filter((id) => {
    const spec = CREATIVE_GUARDRAIL_MAP[id];
    const traitConflict =
      trigger.addedTrait !== undefined &&
      spec.conflictsWithTraits.includes(trigger.addedTrait);
    const effectConflict =
      trigger.addedQuickEffectId !== undefined &&
      spec.conflictsWithQuickEffects.includes(trigger.addedQuickEffectId);
    const cameraConflict =
      Boolean(trigger.enablingCameraOptical) && id === "lock-scene";
    const lightingConflict =
      Boolean(trigger.enablingLightingOptical) && id === "lock-lighting";

    if (traitConflict || effectConflict || cameraConflict || lightingConflict) {
      released.push(id);
      return false;
    }
    return true;
  });

  return { nextGuardrails, released };
}

/**
 * 将已启用的保护锁定项编译为结构化、无冗余的中文约束段落，供 prompt-compiler 注入。
 */
export function compileCreativeGuardrailBlock(
  guardrails: readonly CreativeGuardrailId[]
): string {
  const normalized = normalizeCreativeGuardrails(guardrails);
  if (normalized.length === 0) return "";
  const lines = normalized.map(
    (id) => `- ${CREATIVE_GUARDRAIL_MAP[id].promptClause}`
  );
  return ["【结构化保护锁定清单】", ...lines].join("\n");
}
