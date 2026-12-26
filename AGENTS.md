<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 工程验证与 Shipbox 发版约定

- **包管理与构建校验**：本仓库使用 `pnpm`（`pnpm@12.18.0`）与 Next.js 16 Turbopack，改动代码后必跑 `pnpm lint && pnpm build`；严禁在外部 git worktree 中软链主工作区 `node_modules` 或 `.kada/kada.sqlite`，新 worktree 应执行 `pnpm install --frozen-lockfile --prefer-offline`。
- **更新日志与开发成本门禁**：
  - 每次用户可感知的 `src/` 改动上线前，使用 `shipbox release write --title "..." --item "..."`（可在对应工序加 `--nav shiguang|theme|replicate|creative|color|upscale-crop|layout-studio`；涉及时光对望或双版共享更新必加 `--nav shiguang` 或标题含「时光对望」，否则时光独立版不会展示）在 `release-notes/` 下落盘一条面向用户的中文更新日志，并跑 `shipbox release check` 确认通过。
  - **面向用户零黑话**：更新日志与 Shipbox 回复客户的文本只写给摄影师/修图师/管理员看得懂的现象、结果与操作指引，严禁出现研发术语（如内核、取消信号接口、直连、占位文件、代码文件名、字段名或内部架构术语）。
  - **成本边界红线**：面向普通用户的 `/`、更新日志弹窗、`/api/version` 严禁读取或暴露 `costCny`、`costDetail`、`commit`、`watermarkIso` 等成本与内部字段；开发投入统计仅限 `/admin?tab=dev-cost` 管理员服务端渲染读取。
- **发布方式（同仓双版，双机独立交付，按改动范围自动分流）**：
  - **唯一日常发布入口（Agent 与 Shipbox 统一调用）**：`bash scripts/deploy-by-diff.sh`（支持 `--dry-run` / `--force` / `--require kada|shiguang`）。脚本自动加跨进程发布锁、检查工作区干净、只发布已推送到 `origin/main` 的提交（`--force` 也不例外，先 `git pull --no-rebase origin main && git push origin HEAD:main`），且禁止降级覆盖更新的线上版本，再读取两台线上机器 `/opt/{kada,shiguang}/current` 的已发布 commit 分别对 `HEAD` 计算 `git diff`：仅改 KADA 专属路径及非时光更新日志只发 KADA；仅改时光独立版外壳/图标只发客户机；涉及共享模块（`workspaces/shiguang/*`、`lib/shiguang-*`、`data/layout-templates*`、`api/shiguang/*`、`lib/server/*`、含时光对望的更新日志、登录/后台/计费/PWA 等）则自动两边都发，并在发完后复核公网 `/api/health` 与双端线上 SHA。
  - **防呆兜底与单机覆盖**：`bash scripts/deploy-server.sh` 默认已自动转发给 `deploy-by-diff.sh`（不再静默漏发客户机），仅显式传 `--only-kada` 时单独发布腾讯 KADA 主站；显式单发客户机用 `bash scripts/deploy-shiguang.sh`（支持 `--list`、`--target <name>`、`--all`）。发布脚本均自动保留最近 3 个 release 并清理旧构建。推送 `origin/main` 不触发 CI 部署；Shipbox `kada` 与 `shiguang` 均配置了独立 `deploymentCheckCommand` 探针核验线上真实版本。
  - **两台唯一生产机**：
    - **KADA 主站**（腾讯机 `tc-lanli-2c4g`）：`https://106.52.243.126`（`:3080`）。
    - **时光对望独立版**（客户阿里云 `shiguang-cust1`，清单见 `ops/shiguang-hosts.conf`）：当前 `https://8.138.36.160`（标准 443 端口）；待客户域名完成阿里云备案后用 `bash scripts/set-shiguang-domain.sh` 一键切域名。*(腾讯云上已下线时光对望预览，不再部署。)*
  - **交付全新客户裸机（3 步闭环）**：
    1. 初始化环境与 443 HTTPS：`bash scripts/bootstrap-shiguang-host.sh --host <ssh> --public-host <ip_or_domain> [--disable-ssh-password]`；
    2. 跨机迁入模型/价格/JEV/多模态（不依赖同机 KADA，可指定客户独立限额子 Key）：`node scripts/seed-shiguang-remote.mjs --from <src> --to <target> [--image-api-key-env <ENV>] [--with-shipbox]`；
    3. 发布代码：`bash scripts/deploy-shiguang.sh --target <target>`；同步 `ai.centos.hk` 原价用 `node scripts/sync-centos-prices.mjs --apply --backfill`（默认同时更新腾讯机 KADA 与客户机时光独立版）。
  - **直连与安全口径**：KADA 与时光对望独立版均**默认浏览器直连上游生图**（支撑几十至上百人并发而不堵 5M 服务器带宽；后台仍可按模型切换「服务端代发」）。直连 Key 仅登录后内存按次下发、不写浏览器持久存储；客户额度限制必须在**上游网关签发独立限额子 Key** 配置。运维详情见 `ops/README.md` 与 `docs/HANDOFF-shiguang-standalone.md`。
  - **同仓双版边界规则**：`isShiguangEdition()` / `KADA_APP_EDITION` 只允许出现在入口与外壳（`src/app/page.tsx`、`layout.tsx`、登录页、`/api/shiguang/*`）、独立模块（`components/workspaces/shiguang/*`、`src/lib/shiguang-*`）及明确标记为双版差异的路由层；禁止在 `src/lib/server/*` 共享模块（认证、计费、AI 网关、数据库）新增版本分支，差异通过调用方传参或独立模块实现。共享数据库只做加法迁移，不按版本改共享表语义。涉及共享模块或入口的改动，验收需分别验证 KADA 与时光两个版本的真实路径。

## 上游调查与提示词基线

- 本项目是对上游「图镜」（`https://www.xzbfs.top`，图境 AI Studio）做过 API 与功能调查后的复刻版，**不是 fork**。
- 任何「上游又更新了 / 他们的提示词改了 / 对比一下他们新功能」类任务，先读 `docs/research/UPSTREAM-TUJING.md`（调查方法、模型矩阵、功能对照、观察日志都在里面）。
- 提示词基线用 `node scripts/tujing-snapshot.mjs` 抓、`--diff` 比对，快照落 `docs/research/tujing/snapshots/` 并随提交入库；查完必须回写该文档的现行条款与观察日志。
- 同步/调查操作已脚本化，先读项目 skill：`.agents/skills/tujing-sync/SKILL.md`（Cookie 提取、主题库同步、模型/功能查询、部署体积红线）。
