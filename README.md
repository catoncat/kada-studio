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
| **九宫格写真自动检测分割线与批量无损切片** | **国内主流 AI 平台一键预设与同源防跨域代理** |
| ![九宫格自动切图](docs/screenshots/04-grid-crop.jpg) | ![国内网关快捷预设](docs/screenshots/05-gateway-settings.jpg) |

---

## 核心特性

- **本地优先，客片隐私零上传数据库**：所有导入的客片原图、人物三视图档案与生成成片均完整保存在本机浏览器 `IndexedDB` 中，支持绑定本地热文件夹自动监听导入与成片自动落盘（Chrome / Edge）。
- **自带本地同源代理，彻底告别浏览器跨域（CORS）报错**：通过 `npm run dev` 在本机启动后，内置轻量无状态 `/api/proxy/*` 转发层，可直接接入硅基流动、火山方舟、阿里百炼及各类 NewAPI / OneAPI 中转站，无需折腾云函数或反向代理。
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

请确保本机已安装 **Node.js 20.9 及以上版本**（推荐 Node.js 20 LTS 或 22 LTS）与现代桌面浏览器（推荐 Chrome 或 Edge，完整支持本地目录自动落盘 API）。

```bash
node -v
# 需输出 v20.x 或 v22.x 及以上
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
npm run dev
```

终端提示启动完成后，浏览器打开 **[http://localhost:3000](http://localhost:3000)** 即可进入工作台（如需指定端口可运行 `npx next dev -p 3200`）。

### 4. 配置 AI 接口密钥（两种方式任选）

- **还没准备 API Key？先免密钥体验**：
  打开页面后点击顶部栏 **「载入演示客单」**，即可直接体验完整审片工作台，并免费使用纯本地运行的 **「4. 无损调色」**、**「5. 超清切图（宫格切图）」** 与 **`F` 擦回真脸**。
- **方式 A：在网页设置面板直接填写（单机自用推荐）**
  1. 点击右上角 **「配置 API Key」** 或齿轮图标打开 **「偏好设置 (`⌘,` / `Ctrl+,`)」**。
  2. 路由模式保持默认的 **「同源代理 (`/api/proxy`)」**（防跨域推荐）。
  3. 点击 **「快捷预设」** 选择你使用的平台（或粘贴中转站 Base URL），填入你的 `API Key`，点击 **「连通测速」** 即可自动拉取该平台可用模型列表。
  4. 你的密钥仅保存在本机浏览器 `localStorage` 中。
- **方式 B：通过 `.env.local` 环境变量配置（局域网多工位共享推荐）**
  ```bash
  cp .env.example .env.local
  ```
  编辑 `.env.local` 填入 `OPENAI_BASE_URL` 与 `OPENAI_API_KEY` 后重启 `npm run dev`，前端即可免填密钥直接使用。

---

## 国内主流 AI 平台 / 中转站配置参考

KADA Studio 支持任意兼容 OpenAI 接口规范（`/images/generations`、`/images/edits` 或多模态 `/chat/completions`）的服务商。设置界面已内置一键填充预设：

| 平台类型 | 接口 Base URL 填写示例 | 常见图像模型 ID 示例 | 常见视觉分析 (Agent) 模型示例 |
| :--- | :--- | :--- | :--- |
| **硅基流动 SiliconFlow** | `https://api.siliconflow.cn/v1` | `Kwai-Kolors/Kolors`、`black-forest-labs/FLUX.1-schnell` | `Qwen/Qwen2.5-VL-72B-Instruct` |
| **火山方舟（豆包）** | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-seedream-3-0-t2i-250415`（或你的推理接入点 `ep-...`） | `doubao-1-5-vision-pro-32k-250115` |
| **阿里云百炼 DashScope** | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 按百炼兼容文档填写对应模型 ID | `qwen-vl-max` |
| **NewAPI / OneAPI 中转站** | `https://你的中转域名/v1` | `gpt-image-1`、`gemini-2.5-flash-image`、`flux-kontext-pro` 等 | `gpt-4o-mini`、`gemini-2.5-flash` |
| **OpenAI 官方** | `https://api.openai.com/v1` | `gpt-image-1` | `gpt-4o-mini`、`gpt-4o` |

> **提示**：若平台不支持 `/models` 模型列表自动探测，可在「偏好设置 → 模型分离路由 → 自定义模型 ID」中手动输入平台提供的模型名称或推理接入点（如 `ep-xxxx`）点击添加即可。

---

## 影楼内网共享与自托管部署（可选）

如果影楼有多台修图工位电脑，可在一台主机或内网 NAS 上统一运行生产模式，供局域网内其他电脑通过浏览器直接访问：

### 方式一：Node.js 生产构建运行

```bash
cp .env.example .env.local
# 在 .env.local 中配置共享的 OPENAI_BASE_URL、OPENAI_API_KEY
# 如需防止无关人员消耗额度，可设置 KADA_ACCESS_CODE=你的团队访问口令

npm run build
npx next start -H 0.0.0.0 -p 3000
```

局域网内其他电脑访问 `http://<主机局域网IP>:3000` 即可使用（若设置了 `KADA_ACCESS_CODE`，也可直接把 `http://<主机局域网IP>:3000/#unlock=你的团队访问口令` 发给修图师一键免密解锁）。

### 方式二：Docker 容器部署

```bash
docker build -t kada-studio .
docker run -d \
  --name kada-studio \
  -p 3000:8080 \
  -e OPENAI_BASE_URL="https://api.siliconflow.cn/v1" \
  -e OPENAI_API_KEY="sk-your-key" \
  -e KADA_ACCESS_CODE="optional-team-passcode" \
  kada-studio
```

健康检查探针地址：`GET /api/health` → `200 {"ok":true,"service":"kada-studio"}`。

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
