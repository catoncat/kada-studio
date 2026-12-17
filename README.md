# KADA Studio · 商业摄影 AI 数码暗房与精修工作台

<p>
  <img src="https://img.shields.io/badge/Next.js-16-black" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-149eca" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-3D%20Optical-orange" alt="Three.js" />
  <img src="https://img.shields.io/badge/Color%20Engine-CIE%20Lab%20Lossless-c89352" alt="CIE Lab" />
  <img src="https://img.shields.io/badge/License-AGPL--3.0-blue" alt="AGPL-3.0 License" />
</p>

**KADA Studio** 是一款面向商业人像摄影、儿童影楼与数码修图师打造的**本地优先（Local-First）AI 数码暗房与批量精修工作台**。

它将多模态 AI 生图能力（主题场景溶图、三视图锁脸复刻、局部涂抹重绘、超清纹理重绘）与**纯本地零消耗的确定性像素引擎**（CIE Lab 毫秒级无损追色、高低频分离真脸回贴、多宫格自动切图、3D 光学机位控制）融合在同一套专业深色审片界面中。

![KADA Studio 主题成片暗房工作台](docs/screenshots/01-theme-production.jpg)

| 本地 CIE Lab 毫秒级无损追色（原片 vs 调色拉线对比） | 自由创作 · Three.js 3D 光学机位与双灯布光仪 |
| :---: | :---: |
| ![本地无损调色](docs/screenshots/02-lossless-color.jpg) | ![3D 光学机位器](docs/screenshots/03-creative-3d-optical.jpg) |
| **九宫格写真自动检测分割线与批量无损切片** | **团队统一配置 AI 模型** |
| ![九宫格自动切图](docs/screenshots/04-grid-crop.jpg) | 模型由管理员在「管理后台 → 模型接入」统一配置。 |

---

## 核心特性

- **本地优先，客片隐私零上传数据库**：所有导入的客片原图、人物三视图档案与生成成片均完整保存在本机浏览器 `IndexedDB` 中，支持绑定本地热文件夹自动监听导入与成片自动落盘（Chrome / Edge）。
- **团队账号与模型接入**：管理员为员工开通账号，统一接入 OpenAI 兼容的生图和视觉模型，并查看按账号、日期筛选的调用记录。服务端代理转发请求，模型密钥加密保存在服务端。
- **五大商业修图工作区（`Alt + 1 ~ 5` 一键切换）**：
  1. **主题成片**：内置商业摄影样片主题库，支持智能溶图、一键同款、AI 追光、AI 影调，支持单张或批量原片**锁定配对**专属主题并发出片。
  2. **锁脸复刻**：基于正面 / 全身 / 侧面三视图身份档案锁定客户真实五官骨相，跨样片换景换装。
  3. **自由创作**：多参考图融合 + Three.js 3D 光学机位器 + 姿态线稿提取 + 商业摄影词库 + 多模态 Agent 提示词推演；调稳的效果可一键保存为门店自定义主题（支持 `.kada-theme.json` 导出分享）。
  4. **无损调色（纯本地离线 · 0 API 消耗）**：基于 CIE Lab / YCbCr 色彩空间的毫秒级参考图追色与整单批量统色，内置人像肤色保护与高光白纱保护，像素几何 100% 零位移。
  5. **超清切图**：支持 2K / 4K 超清纹理重绘，以及写真九宫格 / 多宫格自动扫描线识别与无损批量切片。
- **非破坏性多版本连续精修与选片**：
  - 画布常驻 **`\` 原片对比**、**`F` 擦回真脸**（双层仿射对齐 + 高低频分离光色自适应）、**`I` 局部涂抹重绘**、**`C` 比例裁切**。
  - 每张成片独立维护版本历史栈，**当前查看版本**与 **`★ 交付版`** 完全解耦，支持在成片基础上跨工作区连续叠修而不丢失已选定的交付图。

---

## 快速开始（国内本地运行 `npm run dev`）

### 1. 环境准备

请确保本机已安装 **Node.js 22.13 及以上版本**与现代桌面浏览器（推荐 Chrome 或 Edge，完整支持本地目录自动落盘 API）。

```bash
node -v
# 需输出 v22.13 或更高版本
```

### 2. 克隆代码与安装依赖

国内网络环境建议附带淘宝 / 阿里云 `npmmirror` 镜像源，数秒即可完成依赖安装：

```bash
# 推荐附带 --depth=1 浅克隆，大幅减少样片历史体积下载耗时
git clone --depth=1 https://github.com/catoncat/kada-studio.git
cd kada-studio

# 使用 npm 安装（国内镜像加速）
npm install --registry=https://registry.npmmirror.com

# 或使用 pnpm 安装
# pnpm install --registry=https://registry.npmmirror.com
```

### 3. 启动本地工作台

```bash
cp .env.example .env.local
openssl rand -hex 32
pnpm dev --hostname 127.0.0.1
```

在启动前编辑 `.env.local`，设置初始管理员账号、强密码，并将生成的 64 位十六进制密钥填入 `KADA_MODEL_ENCRYPTION_KEY`。打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)，首次使用这组账号密码登录时会创建管理员。此后以数据库里的账号为准。

### 4. 配置团队账号与模型

- **管理后台 → 用户管理**：添加普通员工，停用、删除或重置密码。停用、删除和重置密码时，服务端撤销已登录会话。
- **管理后台 → 模型接入**：填入网关 Base URL 和 API Key 后自动读取 `/models`，选择模型用途后批量启用。已有连接可直接查看目录。上下文、模态、尺寸和参数按网关实际返回显示；无目录时可手填模型 ID。员工可在「偏好设置 → 团队模型」切换启用的生图模型。
- **管理后台 → 请求用量**：按账号和日期查看每次上游调用的状态、Token 和返回图片数。上游未返回的 Token 显示为未知。没有生图模型时，仍可载入演示客单体验本地调色、擦脸、裁切和宫格切图。

---

## 国内主流 AI 平台 / 中转站配置参考

- 生图与重绘使用图像模型。纯文生图需要支持从文字出图；主题成片、锁脸复刻和局部重绘还需要接收原图与参考图。KADA 使用兼容的 Images API（`/images/generations` 和 `/images/edits`）或已有的多模态聊天出图协议。
- AI 助手和参考图识词使用一个能接收图像并输出文字的多模态 `/chat/completions` 模型。未接入时回退到本地提示词编译。无损调色、擦回真脸、裁切与宫格切图在浏览器执行。

工作台按当前模型的可用像素尺寸显示画幅选项。自动模式由模型决定尺寸；选择具体画幅时，生图和图生图使用同一个准确像素尺寸。上游返回尺寸不符的结果时，任务会报错并保留可追踪的用量记录。

以下是上游地址与模型 ID 的配置格式示例。

| 平台类型 | 接口 Base URL 填写示例 | 常见图像模型 ID 示例 | 常见视觉分析 (Agent) 模型示例 |
| :--- | :--- | :--- | :--- |
| **硅基流动 SiliconFlow** | `https://api.siliconflow.cn/v1` | `Kwai-Kolors/Kolors`、`black-forest-labs/FLUX.1-schnell` | `Qwen/Qwen2.5-VL-72B-Instruct` |
| **火山方舟（豆包）** | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-seedream-3-0-t2i-250415`（或你的推理接入点 `ep-...`） | `doubao-1-5-vision-pro-32k-250115` |
| **阿里云百炼 DashScope** | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 按百炼兼容文档填写对应模型 ID | `qwen-vl-max` |
| **NewAPI / OneAPI 中转站** | `https://你的中转域名/v1` | `gpt-image-1`、`gemini-2.5-flash-image`、`flux-kontext-pro` 等 | `gpt-4o-mini`、`gemini-2.5-flash` |
| **OpenAI 官方** | `https://api.openai.com/v1` | `gpt-image-1` | `gpt-4o-mini`、`gpt-4o` |

---

## 影楼内网共享与自托管部署

设置与本地相同的管理员与加密密钥环境变量。将 `KADA_DB_PATH` 指向持久目录，如 `/data/kada.sqlite`，并备份数据库与加密密钥。单实例运行，所有用户使用同一套服务端账号和模型配置。浏览器仍按账号保存本机客单、主题与目录绑定。

生产环境默认使用 HTTPS 会话 Cookie，靠反向代理或托管平台提供 HTTPS。仅在可信局域网内通过 HTTP 直连时设置 `KADA_INSECURE_HTTP=1`。

```bash
pnpm build
pnpm start --hostname 0.0.0.0 --port 3000
```

Docker 示例（`.env.local` 包含管理员账号、初始密码和模型加密密钥）：

```bash
docker build -t kada-studio .
docker run -d --name kada-studio -p 3000:8080 \
  --env-file .env.local -e KADA_DB_PATH=/data/kada.sqlite \
  -v kada-data:/data kada-studio
```

健康检查探针地址为 `GET /api/health`。

团队部署入口为 **https://106.52.243.126**（蓝礼腾讯云）。登录与模型配置由服务端统一管理，图片与 AI 助手请求由浏览器直连上游；上游须支持 HTTPS 和浏览器跨域请求。共用 Key 会对已登录的浏览器可见，仅用于受信任团队；请在网关设置独立额度，实际扣费以网关为准。部署、备份和回滚见 [运维说明](ops/README.md)。

---

## 常用键盘快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Alt + 1 ~ 5` | 快速切换顶部五大修图工作区 |
| `G` / `E` | 切换中央画布「网格总览」/「单张放大审片」 |
| `\` | 按住或切换「原片 vs 成片」同步拉线对比 |
| `F` | 进入画布「擦回真脸」对齐与高低频融合工具 |
| `I` | 进入画布「局部重绘」多色编号涂抹工具 |
| `C` | 进入画布「比例精裁」工具 |
| `⌘ ,` / `Ctrl + ,` | 打开或关闭「偏好设置」 |
| `?` / `F1` | 打开交互式场景使用指南 |

详细领域模型与引擎设计请参见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 开源协议（License）

本项目采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 协议开源：

- **个人学习、修图师本地运行（`npm run dev`）及影楼内部自用**：完全免费自由使用。
- **网络服务与衍生分发约束**：根据 AGPL-3.0 条款，若你修改了本项目代码，或基于本项目向外部用户提供在线网络服务（如公网商业 SaaS 站点），必须以相同 AGPL-3.0 协议完整公开对应源代码及修改内容，并保留原始版权声明。
