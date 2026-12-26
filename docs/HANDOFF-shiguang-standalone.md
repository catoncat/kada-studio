# 时光对望独立版 交付与运维手册（更新：2026-12-26）

接手 Agent 先读本文与根目录 `AGENTS.md`，再动手。仓库 `/Users/luna/src/catoncat/kada`，分支 `main`。

## 1. 定位与已定口径（不要再反复确认）

- **同仓双模式**：通过运行时环境变量 `KADA_APP_EDITION=shiguang`（及 `KADA_SESSION_COOKIE=shiguang_session`）切换为独立版，不拆仓库。腾讯云 `tc-lanli-2c4g` 仅跑 KADA 主站，**时光对望独立版仅部署在客户独立阿里云 ECS**。
- **默认浏览器直连生图（支持高并发）**：客户团队有数十至上百位摄影师同时出片，生图模型默认 `delivery_mode = 'direct'`（浏览器直连上游 `api.centos.hk/v1`，不占客户服务器 5M 带宽）；管理后台仍保留按模型切换「浏览器直连 / 服务端代发」的能力。直连 Key 仅登录后内存按次下发、不落盘，**安全与预算控制靠上游签发独立限额子 Key**。
- **计费与原价同步**：生图按 `ai.centos.hk`「生图/视频分组」表达式原价（不加价）计费；JEV 与多模态在服务端调用并按 Token 记账；后台支持 CSV 对账单导出与未计价历史补算。
- **账号体系**：客户管理员账号 `admin`（初始密码见 `jt`: `shiguang-cust1/ADMIN_PASSWORD`，可自助改密）；预留隐藏运维账号 `shiguang-ops`（密码见 `jt`: `shiguang-cust1/OPERATOR_PASSWORD`，在所有列表与筛选中隐藏）。
- **前端性能与 PWA**：样片库使用 800×400 WebP 缩略图 + 分级懒加载（实际制作与导出仍读 4320×2160 原墙图）；手写签名字体按需懒加载并去重；已支持动态运行时 `/manifest.webmanifest`、Service Worker 缓存与一键桌面安装。

## 2. 独立版实例清单（唯一真相：`ops/shiguang-hosts.conf`）

| 目标名 (`--target`) | SSH 别名 | 公网入口 | 角色 | 说明 |
|---|---|---|---|---|
| `customer-main` | `shiguang-cust1`（`8.138.36.160:2202`） | `https://8.138.36.160` | 客户生产 | 外部客户独立阿里云 ECS（Alibaba Cloud Linux 4，2C4G / 80G / 5M / 2G Swap，443 自动 HTTPS；待域名完成阿里云备案后切域名） |

查看清单：`bash scripts/deploy-shiguang.sh --list`

### 切换或管理客户域名（一步联动 Caddy + 清单 + Shipbox 白名单）

业务代码（`src/`）无硬编码域名，Cookie、Origin 校验与 PWA 均动态跟随访问域名。绑定或更换客户域名只需在 DNS 指向目标 IP 后执行：

```bash
bash scripts/set-shiguang-domain.sh \
  --target customer-main \
  --domain shiguang.160.mqxpyy.com \
  --redirect-ip 8.138.36.160 \
  --shipbox-app shiguang
```

脚本自动完成：DNS A 记录校验 → 远端 `/etc/caddy/Caddyfile` 校验并热重载（自动签发 90 天 Let's Encrypt 证书，失败自动回滚）→ HTTPS 探活 → 更新 `ops/shiguang-hosts.conf` → 更新 Shipbox 反馈来源白名单。

## 3. 日常改码与智能分流发布

```bash
# 1. 本地门禁
pnpm lint && pnpm build

# 2. 用户可感知的 src/ 改动须落盘更新日志
shipbox release write --title "..." --item "..." --why "..." --usage "..." --unchanged "..."
shipbox release check

# 3. 推送 main
git push origin main

# 4. 按改动范围自动判断并发布受影响的实例（Shipbox kada/shiguang 均调用此入口）
bash scripts/deploy-by-diff.sh --dry-run   # 预演判断
bash scripts/deploy-by-diff.sh             # 自动发布（仅改共享/时光核心时两边都发）

# 如需显式强制单发客户独立版（自动保留最近 3 个 release）：
bash scripts/deploy-shiguang.sh
```

## 4. 交付一台全新客户裸机（3 步标准化流程）

前提：客户已完成企业实名认证、购买 ECS 并放行 SSH / 80 / 443 端口；本机已写入 `~/.ssh/id_ed25519.pub` 并在 `~/.ssh/config` 配好 SSH 别名，且已在 `ops/shiguang-hosts.conf` 登记目标名。

```bash
# Step 1：幂等初始化 Node 24、pnpm、Caddy（443 自动 IP/域名 HTTPS）、shiguang 用户、定时备份、/etc/shiguang/env
bash scripts/bootstrap-shiguang-host.sh --host <ssh_alias> --public-host <ip_or_domain> [--disable-ssh-password]

# Step 2：从已有参考实例迁入模型、现行原价、JEV/多模态配置（不依赖目标机装 KADA）
# 正式交付时请传入为该客户单独开设的限额生图子 Key：
CUST_IMG_KEY="sk-..." node scripts/seed-shiguang-remote.mjs \
  --from customer-main \
  --to <target_name> \
  --image-api-key-env CUST_IMG_KEY \
  --with-shipbox

# Step 3：发布代码并探活
bash scripts/deploy-shiguang.sh --target <target_name>
curl -fsS https://<ip_or_domain>/api/health
curl -fsS https://<ip_or_domain>/manifest.webmanifest
```

交付收尾清单：
1. 将该客户机的 `admin` / `shiguang-ops` 初始密码录入 `jt`（勿写进仓库或明文打印）。
2. 在 Shipbox 收件箱放行 `https://<客户公网IP或域名>` 来源白名单。

## 5. 上游生图价格同步

`ai.centos.hk/api/pricing` 为公开 JSON（国内服务器直连超时，须在可访问该站的本机运行）：

```bash
# 预览价格差异（默认同时检查客户时光独立机与腾讯 KADA 主站）
node scripts/sync-centos-prices.mjs

# 写入原价并补算历史未计价记录
node scripts/sync-centos-prices.mjs --apply --backfill
```

## 6. 关键代码位置

- 版本开关与 Cookie：`src/lib/edition.ts`
- 模型与直连/代发路由：`src/lib/server/models.ts`、`src/lib/server/inference-records.ts`、`src/app/api/inference/route.ts`
- 服务端代发生图（备选）：`src/lib/server/proxy-generate.ts`、`src/app/api/proxy/generate/route.ts`
- 计费、补算与 CSV：`src/lib/server/billing.ts`、`src/app/admin/BillingPanel.tsx`
- PWA 与缓存：`src/lib/pwa-manifest.ts`、`public/sw.js`、`src/components/shell/PwaRegister.tsx`、`src/components/shell/PwaInstallButton.tsx`
- 运维脚本：`ops/shiguang-hosts.conf`、`scripts/deploy-by-diff.sh`、`scripts/set-shiguang-domain.sh`、`scripts/bootstrap-shiguang-host.sh`、`scripts/deploy-shiguang.sh`、`scripts/seed-shiguang-remote.mjs`、`scripts/sync-centos-prices.mjs`
