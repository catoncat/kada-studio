# 上游「图镜」调查手册与同步机制

> 这份文档解决一个问题：**下一个 agent 进来，不用重新摸索就能知道我们在调查谁、调查到什么程度、怎么继续查、以及怎么发现他们又改了东西。**
>
> 首次建立：2026-12-14 · 基线快照：`docs/research/tujing/snapshots/`

---

## 1. 我们和它是什么关系

- 上游产品：**图境 AI Studio**（自称「图镜」），站点 `https://www.xzbfs.top`，面向影楼/摄影师的 AI 批量生图与精修工作台。
- 关系：**KADA Studio 是对它做过 API 与板块功能调查之后的复刻版**。不是 fork、没有共享代码、没有上游 remote。仓库 `catoncat/kada-studio` 自 2026-11-15 起独立演进。
- 因此：它的**功能取舍、提示词写法、模型矩阵、计费口径**都是我们的参照系，但**实现路径不必跟它一致**（我们大量能力在本地跑，它在云端跑）。

---

## 2. 怎么调查（三条证据线，按性价比排序）

### 线 A：公开 bundle 里的提示词模板（零成本、可重复、可 diff）

它前端是 Next.js App Router，提示词模板大量内联在 `/_next/static/chunks/*.js` 里（`\uXXXX` 转义）。**不需要登录、不消耗对方额度。**

```bash
node scripts/tujing-snapshot.mjs          # 抓一份快照 → docs/research/tujing/snapshots/
node scripts/tujing-snapshot.mjs --diff   # 和上一份对比，打印新增/消失的提示词
```

脚本会从 `/dashboard`、`/pricing`、`/faq` 三个路由的 HTML 里收集 chunk，解码转义，抽出「像提示词」的中文长句（含 锁定/保持/五官/变形/避免/参考图… 等关键词），按内容哈希去重落盘。

> 局限：只覆盖打包进首屏的 chunk。懒加载的深层面板（部分工具弹窗）抓不到，需要线 C 补齐。

### 线 B：登录态 API 快照（拿模型矩阵、功能开关、预设库版本）

它的 `/api/*` 全部要登录，**用已登录的浏览器页面上下文跑**，不要用 curl。

在本机可用 `browsermcp`（`mcp__browsermcp__js`）在已登录标签页里执行：

```js
const tab = await browser.tabs.get({ tabId: <当前 xzbfs 标签的 tabId> });
const out = await tab.evaluate(async () => {
  const ps = [
    "/api/features",              // 功能开关矩阵（open / allowlist / disabled）
    "/api/models",                // 图像模型 id 列表
    "/api/model-availability",    // 当前账号可用的 image/text/video 模型 + revision
    "/api/model-display-names",   // id → 中文名
    "/api/global-presets",        // 全局预设库（674 条，只有 id/name/category，含 version/publishedAt）
    "/api/billing/account",       // 点数与套餐
  ];
  const r = {};
  for (const p of ps) { const x = await fetch(p, {headers:{accept:"application/json"}}); r[p] = await x.json(); }
  return r;
});
```

关键读数（2026-12-14 抓取）：

| 项 | 值 |
| --- | --- |
| 预设库 | version **23**，674 条，`publishedAt 2026-12-14T06:18:10Z`（当天刚发布） |
| 可用图像模型（本账号） | `im_15` 图境模型2.1、`im_17` 图境 Image 2.6 精绘版 |
| 可用文本模型 | `tm_01`（旗舰） |
| 可用视频模型 | `vm_02`（但 `video_generation` 功能开关为 disabled） |
| 功能开关 | 23 项，见 §5 对照表 |

### 线 C：行为对比（要花点数，慎重）

同样的原图 + 同样的自然语言，在它的 `图境 Image 2.6 精绘版` 和我们 kada 的 `gpt-image-2.6-sunburst` 上各出一张，比五官保真、光色、背景融合。**每轮都记账到本文件 §6 的观察日志，避免重复花钱。**

注意：它把用户提示词**存成预设名**（`prompt: "追光追色(管理员预设)"`），最终编译后的提示词在服务端，前端拿不到；任务接口 `/api/image-tasks/:id` 只回显用户侧文案。

---

## 3. 2026-12-14 这次查到的核心事实：他们怎么治「五官变形」

它的提示词不是一段散文，而是**分层脚手架**：客户端先拼一段结构化中文块，再交给服务端的 vision 模型（`/api/prompt-assist`）编译成最终提示词。客户端脚手架的字段是：

```
{ intent, references[], protection, batchStrategy, conflictResolution }
```

`/api/prompt-assist`（multipart）的入参就是 `userRequest = 用户原话 + 上面这块脚手架`，外加 `mode`、`targetImageModel`、`referenceImages`、`originalImages`、`model`。

### 3.1 按目标模型切换提示词风格（GPT 系单独一条）

bundle 里明确按模型家族分流（`nano-banana` / `gpt-image` / `midjourney`）：

> `{id:"gpt-image", name:"GPT Image", description:"使用清晰的自然语言编辑指令和修改边界"}`

识别逻辑：`/gpt-image|dall-e/` → `gpt-image`；`/midjourney|mj/` → `midjourney`；其余 → `nano-banana`。
**这就是「针对 GPT 生图模型更新提示词」的落点**：同一套意图，GPT 系走「自然语言编辑指令 + 明确修改边界」，不走编号式多图分工。

> **我们的现状（重要）**：kada 目前只接 GPT 系图像模型（`gpt-image-2.6-flare` / `gpt-image-2.6-sunburst`），所以线上只走 `gpt-image` 这一支。
> **但分支已预备好**（2026-12-14）：`src/lib/prompt-compiler.ts` 的 `resolveImagePromptFamily()` / `buildImagePromptFamilyDirective()` 已按同一分层落地——`gpt-image` 不追加任何指令（行为与改动前一致），`nano-banana` / `midjourney` 各自追加专属写法。管理员在「模型接入」里配上 Gemini 系模型即自动生效，不需要再改代码。

### 3.2 五官相关的现行条款（原文，2026-12-14 抓取）

**影楼精修 · 五官保护精修**（预设 `retouch` 分类）：

> 在不改变人物身份的前提下精修面部：严格锁定脸型、五官大小与间距、眼睛形状、鼻子结构、嘴唇轮廓、下颌线、眼神和表情；只改善局部肤色、黑眼圈、泪沟阴影和杂乱高光，不放大眼睛、不垫高鼻梁、不缩脸、不改变骨相，不生成陌生人脸。

**样片复刻 · 身份锁定档位**（`strict` / 默认）：

> 最高优先级锁定图A人物身份：严格保留脸型、五官比例、眼鼻嘴特征、发型、发色、服装款式、配饰、年龄感、神态与身体比例，不得替换人物，不得套用图B人物的脸、服装或身体特征。

> 图A = 人物身份参考：只提取并锁定图A人物的脸型、五官几何比例、眼鼻嘴特征、肤色、皮肤纹理、年龄感、发色、发质、发型、身体比例与痣、疤痕等显著身份特征。不得继承图A的服装、姿势和背景。

**迁移重绘**（人物进场景）：

> 脸部与手部必须清晰自然，皮肤保留真实纹理；避免五官漂移、侧脸崩坏、肢体扭曲、多余手指、服装变形、边缘光晕、穿帮、文字、水印和拼贴感。

**摄像机控制**（改机位时的保脸约束）：

> 保持原图主体身份、服装、动作和主要视觉特征不变，只调整机位、透视、景别和镜头语言。画面需要真实摄影感，人物比例准确，透视自然，避免肢体变形、脸部变化、背景错位和过度广角畸变。

**追光追色**（只换光色，不许动脸）：

> 【严格禁止】严禁改变待处理图片中任何人物的形状、面部、五官、表情、姿态 …

### 3.3 除了提示词，他们还有一层「像素级保脸」

不只是靠 prompt：前端有脸部轮廓检测 + 局部合成，三档强度直接写死保护参数：

| 档位 | preset | inset | feather | protection |
| --- | --- | --- | --- | --- |
| 轻度 | （自动轮廓） | `max(6, x+3)` | 10 | 82 |
| 标准 | `face` | `max(11, x)` | 7 | 92 |
| 强力 | `features` | 7 | 4 | 100 |

对应工具「原脸擦回 — 画笔局部还原真实五官细节」。**结论：它的五官保真 = 提示词约束 + 局部像素回贴，两条腿走路。** 我们的 `src/lib/creative-guardrails.ts`（锁定五官 · 1:1 冻结原像素）+ `F 擦回真脸`（高低频分离）是同构思路，词更细、本地执行更彻底。

### 3.4 诚实结论：这次「改了什么」只能算半确认

- 能确认：**今天 06:18Z 全局预设库被重新发布（version 23）**，且上述五官条款是当前生效版本。
- 不能确认：具体哪几句是「这两天新加的」——我们没有 12-12 之前的 bundle 基线。**从今天起有了**（见 §7），下次它再改，`--diff` 会直接点名。

---

## 4. 模型矩阵（它的命名 → 底层模型）

| 它的 id | 它的显示名 | 底层 |
| --- | --- | --- |
| `im_15` | 图境模型2.1 | **Nano Banana 2.1**（Gemini 系，bundle 枚举 `nanoBanana21: "im_15"`） |
| `im_16` | 图境 Image 2.6 极速版 | gpt-image-2.6-flare |
| `im_17` | 图境 Image 2.6 精绘版 | gpt-image-2.6-sunburst |
| `im_18` / `im_19` | 2.6 极速版 C / 精绘版 C | 同上 + 并发/渠道变体 |
| `im_20` | 图境 可灵 4.0 | Kling Image 4.0 |
| `im_21` / `im_22` | 图境 Nano Banana 3 / 3 C | Gemini 系 |

我们本机 `.kada/kada.sqlite` 配的正是 `gpt-image-2.6-flare` / `gpt-image-2.6-sunburst`（`https://ai.centos.hk/v1`），**和它 im_16/im_17 同代**，所以提示词对照是同模型对照，可比。

它的模型面板远比我们宽（2.1 / 2.6 极速·精绘 / C 变体 / 可灵 4.0 / Nano Banana 3），但它本账号实际可用只有 `im_15` 与 `im_17` 两个图像模型。**kada 当前只接 GPT 系**，因此：

- 模型对照只对 `im_16/im_17 ↔ 我们的 flare/sunburst` 成立，其余行只作将来接多模型时的参考；
- 我们代码层（`isOpenAiImagesModel` / `gateway-catalog`）是通用 OpenAI 兼容判定，加模型只需配置，不用改协议；
- 真正卡住多模型的是**提示词风格差异**（编号式多图 vs 自然语言编辑），不是接口。

---

## 5. 功能对照（2026-12-14）

### 5.1 它有、我们还没有的（按「值不值得抄」排序）

| 它 | 它的形态 | 状态 | 我们的现状 | 判断 |
| --- | --- | --- | --- | --- |
| **整套制作** `set-production` | 一次选多主题 → 每主题多 variant → 整批出片，drafts 存 IndexedDB | open | 主题成片是单主题锁定配对 | **值得做**：影楼真实交付就是「一单多风格」 |
| **样片复刻** `sample-replication` | 图A身份 + 图B场景的固定模板，`strict`/默认两档身份锁 | open | 锁脸复刻接近，但没做成独立入口 | **值得做**：模板化后出片率更稳 |
| **迁移重绘** `migration-redraw` | 人物搬进目标场景，独立模板 | allowlist | 自由创作里手拼 | 中 |
| **提示词助手** `prompt-assist` | 多图 vision 分析 → 结构化提示词 + `imagePlan`（逐图计划） | open | 有 Agent 编译器 + 本地兜底 | **值得做**：`imagePlan` 逐图分工我们没有 |
| **创作 Agent 对话** `prompt-optimize-chat` | 带图多轮，`chatMode: optimize/generate` | open | 自由创作 Agent 有推演，无持续对话 | 中高 |
| **智能溶图** `smart-blend` | 独立入口 + 参考图角色控制 | open | 主题成片内置溶图 | 低（已覆盖） |
| **追光追色** `light-color-match` | 独立入口，参考图追光/追色分开 | open | 主题成片 AI 追光/AI 影调 + 本地追色 | 低 |
| **高清重绘** `high-definition-redraw` | 独立入口 + 单独报价（2.8 点/次） | open | 超清切图内 2K/4K 重绘 | 低 |
| **摄像机控制** | 虚拟机位/焦段/景别 → 拼提示词 | open | Three.js 3D 光学机位器 | **我们更强** |
| **骨架提取** `mediapipe` | 姿态线稿控图 | disabled | 姿态线稿提取已有 | 低 |
| **原脸擦回** | 画笔 + 自动脸部轮廓 + 三档保护 | disabled | `F 擦回真脸` 高低频分离 | 低（且我们更好） |
| **自动裁剪 / 结果裁剪 / 图片编辑器** | 批量构图裁切、结果区二次裁切、轻量编辑器 | open | 比例精裁 + 九宫格切图 | 中（结果区二次编辑可补） |
| **联机拍摄** `studio-chain/device` | 相机联机 + 文件夹监控 | open | 热文件夹监听（File System Access） | 低 |
| **Photoshop 通道** `photoshop/transfers` | 与 PS 互传 | open | 无 | 看客户要不要 |
| **云文件 / R2 / display-image** | 结果存 R2，带签名 URL | open | 本地 IndexedDB（隐私优势） | **不抄** |
| **积分报价** `billing/quote` + 点数 | 生成前先报价再扣点 | open | 管理员模型 + 用量记录 | 中（对外售卖时需要） |
| **教学中心** | 分章节 + 步骤校验式引导（核对模型/尺寸/报价才算过） | open | 5 场景交互引导 | 中 |
| **Midjourney / AI 视频** | MJ 全套 + 可灵/即梦 | allowlist / disabled | 无 | 暂不做 |

### 5.2 我们有、它没有的（护城河，别丢）

- 客片原图/成片/身份档案全在本地 `IndexedDB`，**不上云**；它是 R2 云端存储。
- CIE Lab 毫秒级无损追色、九宫格自动切分、高低频真脸回贴——**纯本地 0 API 消耗**，它这些都要花点数。
- 版本栈与「★ 交付版」解耦、跨工作区连续叠修。
- AGPL 自托管 + 管理员统一模型接入（密钥服务端加密），影楼可内网部署。

---

## 6. 观察日志（每次调查追加一行）

| 日期 | 触发 | 结论 | 证据 |
| --- | --- | --- | --- |
| 2026-12-16 | 用户反馈 AI 追光「混合光」凭空铺满斑驳树影，上游同图只加暖色主光 | 溶图/追光/追色三库主题是 `serverManaged`：提交只发 `image+presetId+variantId`，每个主题的生成提示词是管理员在服务端保存的**隐藏配置**，接口 `prompt`/`referenceDataUrl` 恒为空（我们这三库 31 个主题、617 个方案全空，只有一键同款的提示词是公开可同步的）。因此这三库成片完全由我们自写的通用模式提示词决定；追光那段自 11-15 首版起就写死「结构化光斑投影（树影斑驳等）」，已改为「按参考图主光方向/光质/光比/光色重新布光，参考图没有的投影图案不得添加」 | bundle `5172-*.js` 提交函数报错文案「请先由管理员保存主题的隐藏生成配置」；`/api/light-color-match-presets` 混合光 `serverManaged:true, prompt:""` |
| 2026-12-15 | 实测提示词层修复无效，上游已回退到「图境模型2.1」 | `im_15` 在 bundle 模型枚举中是 `nanoBanana21`（Gemini Nano Banana 2.1），不是 GPT；它走 `nano-banana` 提示词写法，不再走 GPT 那套编辑指令 | bundle 枚举 `86129` 模块；见 §4 模型矩阵 |
| 2026-12-14 | 用户：他们称针对 GPT 生图五官变形更新了提示词 | 确认按模型家族分流提示词（gpt-image 走「自然语言编辑指令 + 修改边界」）；五官条款 = 五官保护精修 + 样片复刻身份锁 + 迁移重绘「避免五官漂移/侧脸崩坏」+ 摄像机控制「避免脸部变化」；另有像素级三档保脸（82/92/100）。预设库当天 06:18Z 重发布（v23）。具体增量因缺旧基线无法确认 | `snapshots/tujing-2026-12-14T06-36-45-524Z.json` |

---

## 7. 同步机制（改了就要留痕）

1. **抓快照**：`node scripts/tujing-snapshot.mjs` → 落 `docs/research/tujing/snapshots/tujing-<ISO>.json`，**提交进 git**。基线越积越多，diff 才有意义。
2. **看变化**：`node scripts/tujing-snapshot.mjs --diff`，输出 `+ 新增 / - 消失` 的提示词原句。
3. **更新本文档**：把 §3 的现行条款替换成新原文，§6 追加一行观察日志，§5 增删功能行。
4. **登录态数据**（模型矩阵/功能开关/预设库版本）用 §2 线 B 的片段抓，把关键读数写进 §2 的表格，不落全量 JSON（体积大且含账号数据）。
5. **别花钱**：线 C 行为对比每次都要在 §6 记账；单次成本按它的报价口径估（2.6 精绘版 4K 一次约 2.8 点量级，以实际报价为准）。

触发时机：用户提到「上游又更新了」、或每季度例行跑一次 `--diff`。

### 定时巡检

```bash
rex-schedule add tujing-weekly \
  --label "上游巡检" \
  --cwd /Users/luna/src/catoncat/kada \
  --session scheduled \
  --runner cmd \
  --weekly mon@10:00 \
  --cmd "scripts/tujing-weekly.sh"
```

有变化时新快照留在 `docs/research/tujing/snapshots/`，需要人工按 §7 第 3 步更新文档并提交。

---

## 8. 已脚本化（2026-12-16）

- 可复用 skill：`.agents/skills/tujing-sync/SKILL.md`
- Cookie：`python3 scripts/tujing-cookie.py > /tmp/xz_cookie.txt`
- 主题库同步：`python3 scripts/tujing-sync-themes.py --cookie-file /tmp/xz_cookie.txt`（支持 `--dry-run`）
- 提示词快照：`node scripts/tujing-snapshot.mjs` / `--diff`
- 主题接口：`GET /api/{one-click,smart-blend,light-color-match,color-match}-presets?page=N&pageSize=50`
