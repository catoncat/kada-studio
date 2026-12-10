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
- **发布方式**：推送至 `origin/main` 会自动触发 `.github/workflows/deploy.yml` 部署到 Railway（公网入口 `https://kada.cam`）。
