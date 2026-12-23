import {
  getShiguangCopyByNo,
  getShiguangStyleById,
  isShiguangFrameTouchPose,
  SHIGUANG_POSE_OPTIONS,
  type ShiguangOrderState,
} from "@/data/shiguang-catalog";

export type ShiguangPromptKind =
  | "outside-fullbody"
  | "gaze-fix"
  | "main-dual"
  | "vertical-only"
  | "crosspage-only"
  | "custom-wall"
  | "qc-checklist";

export function isShiguangPromptKind(v: string): v is ShiguangPromptKind {
  return SHIGUANG_PROMPT_KIND_OPTIONS.some((o) => o.value === v);
}

export const SHIGUANG_PROMPT_KIND_OPTIONS: ReadonlyArray<{
  readonly value: ShiguangPromptKind;
  readonly label: string;
}> = [
  { value: "outside-fullbody", label: "框外完整人物提示词（补全身·配鞋·修眼神）" },
  { value: "gaze-fix", label: "只修框外视线纠偏提示词" },
  { value: "main-dual", label: "整单双图制作提示词（原片保护）" },
  { value: "vertical-only", label: "无字竖版摆台提示词（20×25cm）" },
  { value: "crosspage-only", label: "相册跨页提示词（60×30cm）" },
  { value: "custom-wall", label: "生成 2:1 自定义空墙提示词" },
  { value: "qc-checklist", label: "每单交付前质检提示词" },
] as const;

export interface GazeVectorSummary {
  readonly verticalTargetPct: { readonly left: string; readonly top: string };
  readonly crossTargetPct: { readonly left: string; readonly top: string };
  readonly pitchLabel: "向左上方看" | "向左近乎平视" | "向左下方看";
  readonly angleDeg: number;
  readonly summaryLine: string;
}

export function describeProtagonist(order: ShiguangOrderState): string {
  if (order.peopleKind === "group") {
    const note = order.groupProtagonistNote.trim();
    return note ? `合影中指定主角（${note}）` : "合影中指定的主角本人（请先注明位置与穿着）";
  }
  return "单人照中的本人";
}

/**
 * 构建工作台内嵌「AI 锁姿精抠」提示词（对应 figureSource === "ai-matting"）：
 * 100% 锁定原图人物五官、头身比例、站姿动作、白纱层次与双鞋，仅移除影棚背景与地垫。
 */
export function buildInAppStrictMattingPrompt(order: ShiguangOrderState): string {
  const who =
    order.edition === "newborn-wedding"
      ? "婚纱全身照中的夫妻双人（新郎与新娘完整全身，含头纱与拖尾裙摆）"
      : order.edition === "newborn-maternity"
        ? "妈妈怀抱新生儿的完整全身站姿主体"
        : describeProtagonist(order);
  const parts = [
    "【时光对望 · 原片锁姿高保真精抠】",
    `目标主体：${who}。`,
    "任务要求：只做高保真背景剥离与边缘精修，输出纯透明背景（RGBA 透明底）独立 PNG，完整保留原片主体轮廓与姿态，不做改姿或重绘。",
    order.edition === "newborn-wedding"
      ? "一、双人锁姿与婚纱拖尾保真：完整保留新郎与新娘两人的面部神态、相依站姿、西装轮廓、飘逸头纱薄纱与宽大拖尾婚纱裙摆褶皱质感，绝不裁切左右裙摆、拖尾外缘或丢失半透明薄纱层次。"
      : order.edition === "newborn-maternity"
        ? "一、亲子锁姿与身份保真：完整保留妈妈的面部神态、抱娃动作、怀中新生儿的脸部与包巾细节、居家/浅色服饰轮廓及双脚站姿，不做改姿或重绘。"
        : "一、原片锁姿与身份保真：完整保留原片人物的面部神态、眼神方向、自然比例、发型发丝、动作姿态、服装款式与颜色（含白色礼服薄纱层级、蕾丝镂空与褶皱透光质感）以及鞋履轮廓，保持与原图一致。",
    "二、彻底清除棚拍背景与地垫：干净剥离纯色/实景影棚背景墙、地垫、地面反光、脚下投影、道具杂物与多余环境色溢，发丝、头纱及裙摆边缘自然过渡，无白边、灰边、黑线或棋盘格残留。",
    "三、超清光学锐度保真：严格保持原片商业影棚级高清画质，面部五官、眼眸眼神光、自然肤质、根根分明的发丝以及蕾丝刺绣与纱裙织物肌理须清晰锐利，严禁柔焦发虚、糊脸、细节涂抹或清晰度下降。",
    "四、完整保留主体与四周留白：将主体完整居中置于画布内，从头顶发饰到双脚鞋底、从最左侧衣袖到最右侧裙摆与头纱末端均须完整保留，上下左右四周预留明显干净的透明安全边距，严禁任何服饰、婚纱裙摆、拖尾或头纱贴近画布边缘而被竖直或水平切齐截断；严禁输出画框、文字、签名或任何背景色块。",
  ];
  const extra = order.extraFigureNotes.trim();
  if (extra) {
    parts.push(`五、本单补充精抠要求：${extra}`);
  }
  return parts.join("\n");
}

/**
 * 构建工作台内嵌直连 KADA 生图网关的「框外完整全身对望人物」提示词（对应 mode="shiguang-cutout"）。
 */
export function buildInAppOutsideFigurePrompt(
  order: ShiguangOrderState,
  gaze: GazeVectorSummary | null,
  hasSecondPhoto: boolean,
): string {
  if (order.figureSource === "ai-matting") {
    return buildInAppStrictMattingPrompt(order);
  }
  const isWideCouple = order.placement.standingZone === "couple";
  const protagonistNote = order.peopleKind === "group" ? order.groupProtagonistNote.trim() : "";
  const imageRole = hasSecondPhoto
    ? "第1张图是唯一的人物与服装来源，按下方站位要求从中选择主体。第2张图为画框内照片，仅用于比对同一人物的五官和确定视线目标，不得从第2张图增补或替换人物。"
    : "第1张图是唯一的人物与服装来源，按下方站位要求从中选择主体。";
  const subjectRule = isWideCouple
    ? "一、双人宽站位：先辨认第1张图中的主要合影主体。若有两位或以上，选取其中两位主要主体，各自保留真实脸型、发型、年龄、身高比例和服装；较矮、坐在前方或身体部分遮挡的人也要保留。若第1张图只有一位主体，只生成这一位，禁止凭空添加或复制人物。"
    : "一、标准单人站位：只生成第1张图中的一位主体。若照片为合影，选择备注指定的一位；无明确指定时选择主要主体。若照片只有一位，保留该人物。";
  const pitch = gaze ? gaze.pitchLabel : "向左上方看";
  const pose = order.poseInstruction || SHIGUANG_POSE_OPTIONS[0];
  const isFrameTouch = isShiguangFrameTouchPose(pose);
  const poseAction = SHIGUANG_POSE_OPTIONS.some((option) => option === pose) ? pose.split("，", 1)[0] : pose;
  const gazeTarget = isWideCouple
    ? "各自看向左侧画框内对应的人；框内没有对应的人时，自然看向画框"
    : "凝视左侧画框中自己的眼睛";
  const frameTouchRule = isFrameTouch
    ? "由最靠左的一位主体抬起靠画框的手至胸口到肩部高度，手肘微弯，指尖向左伸出，成为人物轮廓的最左端，轻搭在想象的竖直框缘上；另一只手自然垂放或轻扶衣摆。画面中不绘制画框。"
    : "";
  const parts = [
    "【时光对望 · 框外完整全身透明人物制作】",
    imageRole,
    subjectRule,
    !isWideCouple && protagonistNote ? `单人主角定位备注：${protagonistNote}` : "",
    "只输出一张 RGBA 透明底人物图。保持各主体的身份、自然体态、发型妆造和原有服饰。严禁绘制画框、墙面、地面、投影、文字、签名或其他背景元素。",
    "二、完整全身：每位主体的头顶、鞋底、裙摆和头纱末端都须完整入镜，四周留足透明边距。遇到半身、坐姿或下摆截断时，按本人年龄与自然比例补全站姿和鞋履。",
    isWideCouple
      ? "双人同图时，左右错开站位，保持两人的头部、身体和服装各自清晰可辨，双脚自然落在同一地面，保留原片可辨认的左右顺序及身高差。若原片一前一后，可自然并列以免遮住较矮的一位。若选中的两人原本是抱婴姿势，保留怀抱关系及婴儿的可见轮廓。"
      : "",
    `三、体态与对望视线：采用「${poseAction}」的动作，身体微侧向画面左侧。${frameTouchRule}转头并微调下巴俯仰，双目虹膜与瞳孔协调「${pitch}」，${gazeTarget}，避免直视镜头或生硬斜瞟。`,
    "四、商业摄影级超清画质与干净边缘：整体清晰度必须与原片高清人像保持一致，确保面部五官轮廓、眼眸睫毛与眼神光、自然皮肤纹理、发丝配饰以及服装面料/蕾丝/刺绣/纱裙褶皱和鞋履细节高度清晰锐利，严禁柔焦、发虚、糊脸、塑料磨皮或低清涂抹感；保留自然发丝、手指、衣摆与鞋底清晰边缘，无白边、黑线、灰白棋盘格或贴纸描边。",
  ];

  const extra = order.extraFigureNotes.trim();
  if (extra) {
    parts.push(`五、本单补充微调要求：${extra}`);
  }
  return parts.filter(Boolean).join("\n");
}

/**
 * 构建工作台内嵌「只修框外人物对望视线」提示词（输入当前框外人物抠图，只修转头与眼神方向）。
 */
export function buildInAppGazeFixPrompt(
  order: ShiguangOrderState,
  gaze: GazeVectorSummary | null,
): string {
  const pitch = gaze ? gaze.pitchLabel : "向左上方看";
  const coordHint = gaze ? `（${gaze.summaryLine}）` : "";
  const keepHandPose = isShiguangFrameTouchPose(order.poseInstruction)
    ? "（含已抬起向左轻扶框缘的手臂与手指姿态）"
    : "";
  return [
    "【时光对望 · 框外人物视线定向纠偏】",
    `第1张图为当前已生成的框外全身站立人物素材。请在保持人物真实身份、面部神态、自然体态比例、发型配饰、全身站姿${keepHandPose}、服装款式颜色与鞋履轮廓不变的前提下，仅修正头部朝向与注视方向：`,
    `1. 让人物脸部自然微转向画面左侧，协调下巴高低，使可见眼睛的虹膜与瞳孔精准「${pitch}」${coordHint}，专注柔和地凝视左侧画框内主角的双眼中点，保留自然眼白。`,
    "2. 彻底纠正看镜头、看手指、看地面或只平移黑眼珠造成的生硬斜视。",
    "3. 保持与输入素材同等甚至更高的商业摄影级光学锐度，面部五官、眼神光、发丝与服饰纹理清晰锐利不发虚、不糊脸；完整全身从头顶到双脚鞋底无截断，输出干净透明背景独立人物 PNG（严禁添加背景、画框、文字或辅助标线）。",
  ].join("\n");
}

/**
 * 构建「本单提示词」弹窗中的 7 类完整提示词文案（兼容复制给外部工具或质检复核）。
 */
export function buildOrderPromptDocument(
  kind: ShiguangPromptKind,
  order: ShiguangOrderState,
  gaze: GazeVectorSummary | null,
): string {
  const style = getShiguangStyleById(
    order.wall.kind === "builtin" ? order.wall.styleId : order.wall.baseStyleId,
  );
  const who = describeProtagonist(order);
  const dirText =
    order.faceDirection === "left"
      ? "原片主角脸朝左，入框时整张原片单独水平镜像一次使其朝右（左墙文案与签名绝不翻转）"
      : order.faceDirection === "right"
        ? "原片主角脸朝右，保持原向完整入框"
        : order.faceDirection === "front"
          ? "原片主角正面朝向，保持原向完整入框"
          : "请先确认原片主角面部朝向（朝左整图镜像一次，朝右或正面不翻）";

  const copyLabel =
    order.copy.kind === "stock"
      ? `${order.copy.copyNo} 号《${getShiguangCopyByNo(order.copy.copyNo).label}》整版原稿`
      : order.copy.kind === "custom"
        ? `本单自备排版定稿（${order.copy.sourceName}）`
        : "不排文案（左页留白）";

  const sigLabel =
    order.signature.kind === "none"
      ? "不署名"
      : order.signature.kind === "font"
        ? order.signature.text.trim()
          ? `手写署名「${order.signature.text.trim()}」`
          : "手写签名（待填姓名）"
        : `本单透明原签（${order.signature.sourceName}）`;

  if (kind === "outside-fullbody") {
    if (order.figureSource === "ai-matting") {
      return buildInAppStrictMattingPrompt(order);
    }
    return buildInAppOutsideFigurePrompt(order, gaze, Boolean(order.secondRefUrl && order.mainPhotoUrl));
  }
  if (kind === "gaze-fix") {
    return buildInAppGazeFixPrompt(order, gaze);
  }
  if (kind === "custom-wall") {
    const mood =
      order.wall.kind === "custom" && order.wall.customMood.trim()
        ? order.wall.customMood.trim()
        : `${style.label}（${style.desc}）`;
    return [
      "《时光对望》2:1 横版艺术展厅空墙生成指令",
      `结构与光向：${mood}。`,
      "画面要求：只交一张横向 2:1 高清无字空场景（优先 4320×2160 或 7200×3600 像素），墙脚线位于距顶约 88%–89% 处，底部留出连续真实的展厅地面与柔和漫反射。",
      "左半页保留开阔平整墙面供后续贴合主题文案，右半页预留挂画与人物站立空间。严禁出现人物、画框、文字、签名、家具、灯具或水印。",
    ].join("\n\n");
  }
  if (kind === "qc-checklist") {
    return [
      "《时光对望》交付前六项硬核质检清单",
      `本单摘要：${style.id} ${style.label} ｜ ${who} ｜ ${copyLabel} ｜ ${sigLabel}`,
      "1. 画外人在看谁：缩小看整图能一眼认出框外真人在看画框内指定主角的双眼中点；放大核查转头、下巴俯仰与双目瞳孔协同，无看镜头、斜眼或辅助线残留。",
      "2. 框内原片保真与朝向：第一张原片等比完整入框，无裁切、无重绘换脸；朝左已单层镜像，合影全员位置表情完整保留。",
      "3. 框外人物与落地光影：全身站立比例真实（高度约占画布 50%–54%），双脚与配鞋完整着地，具备鞋底接触暗影、顺光斜影与墙面侧影，无抠图白边。",
      "4. 画框几何：2400×3000 竖版外框左上角 (84, 420)、宽高 1440×2160（严格 2:3）；7200×3600 跨页外框位于右页 (4061, 504)、宽高 1728×2592。",
      "5. 左墙文案与签名：竖版绝对无字无签名；横版文案整版等比贴合左墙，顺应透视倾角（" + order.mount.angleDeg.toFixed(1) + "°），相册中缝左右各留至少 108px 安全距。",
      "6. 印刷文件参数：两张独立 sRGB JPG，每厘米 120 像素（304.8 PPI），尺寸精确为 2400×3000 与 7200×3600。",
    ].join("\n\n");
  }

  const targetLine = gaze ? `视线定位参数：${gaze.summaryLine}` : "视线要求：框外真人转头并协调瞳孔，专注凝视画框内指定本人双眼中点。";
  const commonCore = [
    `本单配置：主角【${who}】｜朝向【${dirText}】｜墙面【${style.id} ${style.label}（保持样片原色与光影：${style.desc}）】。`,
    targetLine,
    "框内保护：第一张原片作为独立图层等比完整嵌入 2:3 画框内，空隙留内衬，严禁裁切或重绘画中人脸与合影成员。",
  ];

  if (kind === "vertical-only") {
    return [
      "《时光对望》无字竖版摆台提示词（20×25cm / 2400×3000px）",
      ...commonCore,
      "竖版规范：画布 4:5（2400×3000 像素，sRGB，120 像素/厘米），外框距左 3.5%、距顶 14%、宽 60%、高 72%，严禁添加任何文案、签名或水印。",
    ].join("\n\n");
  }
  if (kind === "crosspage-only") {
    return [
      "《时光对望》横版相册跨页提示词（60×30cm / 7200×3600px）",
      ...commonCore,
      `左页排版：文案采用【${copyLabel}】，签名采用【${sigLabel}】，整体顺应左墙 ${order.mount.angleDeg.toFixed(1)}° 透视倾角，避开墙角折线，距相册中缝（X=3600）左右至少留空 108 像素。`,
    ].join("\n\n");
  }
  return [
    "《时光对望》双图标准制作提示词（竖版 2400×3000 + 跨页 7200×3600）",
    ...commonCore,
    `相册左页：文案【${copyLabel}】整版置入不拆字重排，签名【${sigLabel}】，随墙倾角 ${order.mount.angleDeg.toFixed(1)}°，中缝两侧各留 ≥108px；竖版保持无字无签名。`,
  ].join("\n\n");
}
