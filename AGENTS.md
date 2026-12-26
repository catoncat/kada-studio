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
- **发布方式**：部署由 shipbox 在合入后直接执行 `bash scripts/deploy-server.sh`（ssh 部署到蓝礼腾讯云 `tc-lanli-2c4g`，单次构建并同步发布 KADA `https://106.52.243.126` 与时光对望独立版 `https://106.52.243.126:8443`；如需跳过时光对望可传 `DEPLOY_SHIGUANG=0`，单独发布时光对望仍保留 `scripts/deploy-shiguang.sh`），推送 `origin/main` 不再触发 CI 部署；手动发布同样运行该脚本；运维说明见 `ops/README.md`。图片直接由浏览器调用上游，统一 Key 仅在登录后按请求下发，不写浏览器持久存储；额度限制在上游网关配置。

## 上游调查与提示词基线

- 本项目是对上游「图镜」（`https://www.xzbfs.top`，图境 AI Studio）做过 API 与功能调查后的复刻版，**不是 fork**。
- 任何「上游又更新了 / 他们的提示词改了 / 对比一下他们新功能」类任务，先读 `docs/research/UPSTREAM-TUJING.md`（调查方法、模型矩阵、功能对照、观察日志都在里面）。
- 提示词基线用 `node scripts/tujing-snapshot.mjs` 抓、`--diff` 比对，快照落 `docs/research/tujing/snapshots/` 并随提交入库；查完必须回写该文档的现行条款与观察日志。
- 同步/调查操作已脚本化，先读项目 skill：`.agents/skills/tujing-sync/SKILL.md`（Cookie 提取、主题库同步、模型/功能查询、部署体积红线）。
