<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 工程验证与 Shipbox 发版约定

- **包管理与构建校验**：本仓库使用 `pnpm`（`pnpm@12.18.0`）与 Next.js 16 Turbopack，改动代码后必跑 `pnpm lint && pnpm build`；严禁在外部 git worktree 中软链主工作区 `node_modules` 或 `.kada/kada.sqlite`，新 worktree 应执行 `pnpm install --frozen-lockfile --prefer-offline`。
- **更新日志与开发成本门禁**：
  - 每次用户可感知的 `src/` 改动上线前，使用 `shipbox release write --title "..." --item "..."`（可在对应工序加 `--nav theme|replicate|creative|color|upscale-crop|layout-studio`）在 `release-notes/` 下落盘一条面向用户的中文更新日志，并跑 `shipbox release check` 确认通过。
  - 更新日志标题与条目只写给摄影师/修图师/管理员看的价值变化，不出现代码文件名、字段名或内部架构术语。
  - **成本边界红线**：面向普通用户的 `/`、更新日志弹窗、`/api/version` 严禁读取或暴露 `costCny`、`costDetail`、`commit`、`watermarkIso` 等成本与内部字段；开发投入统计仅限 `/admin?tab=dev-cost` 管理员服务端渲染读取。
- **发布方式（同仓双版，多主机交付）**：
  - **KADA 主站 + 蓝礼时光预览**：`bash scripts/deploy-server.sh`（SSH 部署到 `tc-lanli-2c4g`，单次构建并同步发布 KADA `https://106.52.243.126` 与时光预览 `https://106.52.243.126:8443`；跳过时光可传 `DEPLOY_SHIGUANG=0`）。推送 `origin/main` 不触发 CI 部署。
  - **时光对望独立版（多目标发布）**：目标清单维护在 `ops/shiguang-hosts.conf`（区分预览机 `lanli-preview` 与客户独立机如 `customer-main`）。查看目标用 `bash scripts/deploy-shiguang.sh --list`，发布单机用 `bash scripts/deploy-shiguang.sh --target <name>`，全量发布所有独立版目标用 `bash scripts/deploy-shiguang.sh --all`。发布脚本均自动保留最近 3 个 release 并清理旧构建。
  - **交付全新客户裸机（3 步闭环）**：
    1. 初始化环境与 443 HTTPS：`bash scripts/bootstrap-shiguang-host.sh --host <ssh> --public-host <ip_or_domain> [--disable-ssh-password]`；
    2. 跨机迁入模型/价格/JEV/多模态（不依赖同机 KADA，可指定客户独立限额子 Key）：`node scripts/seed-shiguang-remote.mjs --to <target> [--image-api-key-env <ENV>] [--with-shipbox]`；
    3. 发布代码：`bash scripts/deploy-shiguang.sh --target <target>`；后续同步 `ai.centos.hk` 原价用 `node scripts/sync-centos-prices.mjs --host <target> --target shiguang --apply --backfill`。
  - **直连与安全口径**：KADA 与时光对望独立版均**默认浏览器直连上游生图**（支撑几十至上百人并发而不堵 5M 服务器带宽；后台仍可按模型切换「服务端代发」）。直连 Key 仅登录后内存按次下发、不写浏览器持久存储；客户额度限制必须在**上游网关签发独立限额子 Key** 配置。运维详情见 `ops/README.md` 与 `docs/HANDOFF-shiguang-standalone.md`。

## 上游调查与提示词基线

- 本项目是对上游「图镜」（`https://www.xzbfs.top`，图境 AI Studio）做过 API 与功能调查后的复刻版，**不是 fork**。
- 任何「上游又更新了 / 他们的提示词改了 / 对比一下他们新功能」类任务，先读 `docs/research/UPSTREAM-TUJING.md`（调查方法、模型矩阵、功能对照、观察日志都在里面）。
- 提示词基线用 `node scripts/tujing-snapshot.mjs` 抓、`--diff` 比对，快照落 `docs/research/tujing/snapshots/` 并随提交入库；查完必须回写该文档的现行条款与观察日志。
- 同步/调查操作已脚本化，先读项目 skill：`.agents/skills/tujing-sync/SKILL.md`（Cookie 提取、主题库同步、模型/功能查询、部署体积红线）。
