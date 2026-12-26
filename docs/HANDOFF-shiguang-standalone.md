# 时光对望独立版 交接文档（2026-12-26）

接手 agent 先读本文，再动手。仓库 `/Users/luna/src/catoncat/kada`，分支 `main`，最新提交 `58c699e`，已推送，工作区干净。

## 1. 目标

把「时光对望」独立成外部客户交付版，部署在同一台服务器 `tc-lanli-2c4g` 的独立端口。客户有账号管理，能在后台配置生图、JEV、多模态 OpenAI 兼容三类接口，前期用我方接口，必须能精确计费对账。模板素材开箱即用。

## 2. 已定口径（用户已确认，不要再问）

- 同仓双模式，`KADA_APP_EDITION=shiguang`，不拆独立仓库。
- 生图在独立版强制服务端代发，上游 Key 不下发浏览器，成功失败实时记账。界面不展示「代发/直连」这类技术选项。
- 三类接口后台可配，带人民币单价和计费归属（我方接口 / 客户自备），支持 CSV 对账单导出和历史未计价补算。
- 直接给客户一个管理员账号 `admin`，客户可自助改密。
- 预留隐藏运维账号 `shiguang-ops`（供用户本人和 Agent 使用），在所有列表和下拉里隐藏。

## 3. 线上现状

| 项 | 值 |
|---|---|
| 入口 | `https://106.52.243.126:8443`（KADA 主站仍在 `https://106.52.243.126`） |
| 进程 | systemd `shiguang`，`127.0.0.1:3081`，目录 `/opt/shiguang/current` |
| 数据 | `/var/lib/shiguang/shiguang.sqlite`，墙图 `/var/lib/shiguang/shiguang-walls` |
| 配置 | `/etc/shiguang/env`（0600 root） |
| 备份 | `shiguang-backup.timer` 每天 03:35，`/var/backups/shiguang` 留 14 天 |
| 防火墙 | 腾讯云 Lighthouse `lhins-a4wklklp` 已放行 TCP 8443 |
| 当前发布 | `58c699ebc9af` |
| 客户管理员 | 账号 `admin`，密码 `jt resolve shiguang-standalone/ADMIN_PASSWORD`（客户改密后以客户为准） |
| 运维账号 | 账号 `shiguang-ops`，密码 `jt resolve shiguang-standalone/OPERATOR_PASSWORD` |

发布命令：`bash scripts/deploy-shiguang.sh`（服务器上构建，探活失败自动回退）。
首次迁移脚本 `scripts/seed-shiguang-instance.mjs` 已执行过，迁入 9 个生图模型、JEV、多模态配置。
Caddy 配置 `ops/Caddyfile` 已同步到服务器。Cookie 名 `shiguang_session`，与主站 `kada_session` 隔离。

## 4. 关键代码位置

- 版本开关与 Cookie：`src/lib/edition.ts`
- 账号、隐藏账号、改密：`src/lib/server/accounts.ts`，接口 `src/app/api/session/password/route.ts`
- 三类接口配置：`src/lib/server/service-configs.ts`，模型：`src/lib/server/models.ts`
- 服务端代发生图：`src/lib/server/proxy-generate.ts`，`src/app/api/proxy/generate/route.ts`
- 计费与对账：`src/lib/server/billing.ts`，`src/app/admin/BillingPanel.tsx`
- 独立版外壳：`src/components/shell/ShiguangStandaloneApp.tsx`
- 管理后台：`src/app/admin/page.tsx`，`ServiceConfigPanel.tsx`，`GatewayManager.tsx`
- 部署运维：`scripts/deploy-shiguang.sh`，`ops/shiguang.service`，`ops/shiguang-backup.*`

## 5. 已验证

- `pnpm lint && pnpm build` 通过，`shipbox release check` 通过。
- 本地和线上接口契约测试通过（改密、隐藏账号、零 Key 泄露、CSV）。
- 线上真实浏览器全流程通过：登录、两张照片自动出片，57 秒出片，服务端代发 4K 生图 30.8 秒成功，浏览器零直连上游，控制台零报错。多模态连通通过，JEV 通过。
- 管理后台 4 个页签渲染正常，计费页有数据。

## 6. 待办与已发现问题

1. **Shipbox 接入（用户已提出，倾向同仓 + 独立 appId，未等到用户明确确认）**：在 Shipbox 注册应用 `shiguang`，只放行 `https://106.52.243.126:8443`；把 `SHIPBOX_INBOX_URL`、`SHIPBOX_APP_ID`、`SHIPBOX_INGEST_KEY`、`SHIPBOX_REPORTER_SECRET` 写进 `/etc/shiguang/env`；独立版顶栏补「反馈」按钮（主站实现见 `src/components/shell/KadaTopBar.tsx` 和 `ShipboxFeedbackBridge.tsx`）。现有 `.shipbox.json` 的 `appId` 是 `kada`，更新日志目录 `release-notes` 两边共用，注意 `--nav shiguang` 的过滤已在 `src/app/page.tsx` 做了。参考 skill：`/Users/luna/.agy-5/.gemini/config/skills/shipbox/SKILL.md`。
2. **样片库缩略图疑似未加载**：浏览器实测「手动制作」页 27 张图只有 2 张在 1.8 秒内加载完，截图里大部分卡片是空白。不确定是懒加载还是文件缺失，需要核查 `public/shiguang/samples`、`walls-thumb` 在线上 `/opt/shiguang/current/public/shiguang/` 是否齐全，以及请求是否 404。
3. **线上用户列表出现未解释的普通用户 `agent`**：「账号管理」里显示 `agent 可登录`，计费筛选里也有。本次会话没有创建过它，需要查 `/var/lib/shiguang/shiguang.sqlite` 的 `users` 表确认来源，必要时问用户。
4. **JEV 单次超时**：`src/lib/server/shiguang-jev.ts` 的 `JEV_TIMEOUT_MS = 5500`，线上实测首批「认照片」并发三路里一路 5.5 秒超时失败（流程有兜底没卡住）。建议放宽到 10 秒左右，并确认失败不计费。
5. **生图单价未设**：9 个生图模型默认「未设单价」，账单里这次出图记 0 并提示 1 条未计价。需要用户给每张约定价，在后台模型编辑里填，再点「按当前单价补算」。
6. **`Next.js build` 日志里 `.next/standalone` 复制步骤**已写在 deploy 脚本里，只拷 `public/shiguang`，不要把 57MB 的 `public/preset-assets` 带上。
7. 可选：`ReleaseNotesModal` 和 `AppUpdateBanner` 已加 `brandName` 参数，其他 KADA 文案残留需要再 grep 一遍 `KADA`。

## 7. 注意事项

- 仓库规则见 `/Users/luna/src/catoncat/kada/AGENTS.md`：用 `pnpm`，改动后必跑 `pnpm lint && pnpm build`；用户可感知的 `src/` 改动要 `shipbox release write` + `shipbox release check`；更新日志只写业务价值，不出现文件名和内部术语。
- 严禁把 `costCny` 等成本字段暴露给普通用户。
- 密码和密钥只走 `jt`，不要打印明文，不要写进仓库。
- 浏览器实测脚本在 `/Users/luna/.agy-5/.gemini/antigravity-cli/brain/be4f8f7d-59f7-4cb4-9191-fb3bba844c8f/scratch/e2e-live.mjs`，用 `jt resolve shiguang-standalone/OPERATOR_PASSWORD --env OP_PW --exec node <脚本>` 运行，截图落在同目录 `e2e-live/`。
- infra 卡片已更新：`/Users/luna/.agents/skills/infra4agents/` 的 `hosts/tencent.md`、`services.md`、`access.md`。
- 用户偏好：中文简洁回复，先给结果再给证据；不预填、不做占位；改动前先看真实运行画面。
