# 时光对望独立版 交付与运维手册（更新：2026-12-26）

接手 Agent 先读本文与根目录 `AGENTS.md`，再动手。仓库 `/Users/luna/src/catoncat/kada`，分支 `main`。

## 1. 定位与已定口径（不要再反复确认）

- **同仓双模式**：通过运行时环境变量 `KADA_APP_EDITION=shiguang`（及 `KADA_SESSION_COOKIE=shiguang_session`）切换为独立版，不拆仓库。
- **默认浏览器直连生图（支持高并发）**：客户团队有数十至上百位摄影师同时出片，生图模型默认 `delivery_mode = 'direct'`（浏览器直连上游 `api.centos.hk/v1`，不占客户服务器 5M 带宽）；管理后台仍保留按模型切换「浏览器直连 / 服务端代发」的能力。直连 Key 仅登录后内存按次下发、不落盘，**安全与预算控制靠上游签发独立限额子 Key**。
- **计费与原价同步**：生图按 `ai.centos.hk`「生图/视频分组」表达式原价（不加价）计费；JEV 与多模态在服务端调用并按 Token 记账；后台支持 CSV 对账单导出与未计价历史补算。
- **账号体系**：客户管理员账号 `admin`（可自助改密）；预留隐藏运维账号 `shiguang-ops`（在所有用户列表与筛选下拉中隐藏）。
- **前端性能与 PWA**：样片库使用 800×400 WebP 缩略图 + 分级懒加载（实际制作与导出仍读 4320×2160 原墙图）；手写签名字体按需懒加载并去重；已支持动态运行时 `/manifest.webmanifest`、Service Worker 缓存与一键桌面安装。

## 2. 独立版实例清单（唯一真相：`ops/shiguang-hosts.conf`）

| 目标名 (`--target`) | SSH 别名 | 公网入口 | 角色 | 说明 |
|---|---|---|---|---|
| `lanli-preview` | `tc-lanli-2c4g` | `https://106.52.243.126:8443` | 预览/验收 | 蓝礼腾讯云 2C4G（同机跑 KADA `:3080` 与时光 `:3081`） |
| `customer-main` | `shiguang-cust1` | `https://8.138.36.160` | 客户生产 | 外部客户独立阿里云 ECS 2C4G（80G 盘 / 5M 带宽，标准 443 端口） |

查看清单：`bash scripts/deploy-shiguang.sh --list`

## 3. 日常改码与发布闭环

```bash
# 1. 本地门禁
pnpm lint && pnpm build

# 2. 用户可感知的 src/ 改动须落盘更新日志
shipbox release write --title "..." --item "..." --why "..." --usage "..." --unchanged "..."
shipbox release check

# 3. 推送 main
git push origin main

# 4. 发布独立版（按需选单台或全量；自动保留最近 3 个 release）
bash scripts/deploy-shiguang.sh --target lanli-preview
bash scripts/deploy-shiguang.sh --target customer-main
# 或一次发全部独立版实例：
bash scripts/deploy-shiguang.sh --all
```

> 若同时修改了 KADA 与时光对望，先用 `bash scripts/deploy-server.sh` 更新蓝礼主站与预览机，再用 `bash scripts/deploy-shiguang.sh --target customer-main` 更新客户独立机。

## 4. 交付一台全新客户裸机（3 步标准化流程）

前提：客户已完成企业实名认证、购买 Ubuntu 24.04 ECS，并在安全组入方向放行 TCP `22`、`80`、`443`；本机已将 `~/.ssh/id_ed25519.pub` 写入目标机 `/root/.ssh/authorized_keys` 并在 `~/.ssh/config` 配好别名（如 `shiguang-cust1`）。

```bash
# Step 1：幂等初始化 Node 24、pnpm、Caddy（443 自动 IP/域名 HTTPS）、shiguang 用户、定时备份、/etc/shiguang/env
# 如已验证 SSH 公钥免密登录，可加 --disable-ssh-password 关闭公网 SSH 密码登录
bash scripts/bootstrap-shiguang-host.sh --host shiguang-cust1 --public-host 8.138.36.160 --disable-ssh-password

# Step 2：从参考机迁入模型、现行原价、JEV/多模态配置（不依赖目标机装 KADA）
# 正式交付时请传入为客户单独开设的限额生图子 Key：
CUST_IMG_KEY="sk-..." node scripts/seed-shiguang-remote.mjs \
  --from lanli-preview \
  --to customer-main \
  --image-api-key-env CUST_IMG_KEY \
  --with-shipbox

# Step 3：发布代码并探活
bash scripts/deploy-shiguang.sh --target customer-main
curl -fsS https://8.138.36.160/api/health
curl -fsS https://8.138.36.160/manifest.webmanifest
```

交付收尾清单：
1. 重置目标机 `root` 密码为新随机强密码交回给客户（阿里云 VNC 控制台兜底可用），确保公网 SSH 仅走密钥。
2. 将该客户机的 `admin` / `shiguang-ops` 初始密码录入 `jt`（勿写进仓库或明文打印）。
3. 若接入 Shipbox 反馈，确认 Shipbox 应用白名单已放行 `https://<客户公网IP或域名>`。

## 5. 上游生图价格同步

`ai.centos.hk/api/pricing` 为公开 JSON（国内服务器直连超时，须在可访问该站的本机运行）：

```bash
# 预览价格差异
node scripts/sync-centos-prices.mjs --host customer-main --target shiguang

# 写入原价并补算历史未计价记录
node scripts/sync-centos-prices.mjs --host customer-main --target shiguang --apply --backfill
```

## 6. 关键代码位置

- 版本开关与 Cookie：`src/lib/edition.ts`
- 模型与直连/代发路由：`src/lib/server/models.ts`、`src/lib/server/inference-records.ts`、`src/app/api/inference/route.ts`
- 服务端代发生图（备选）：`src/lib/server/proxy-generate.ts`、`src/app/api/proxy/generate/route.ts`
- 计费、补算与 CSV：`src/lib/server/billing.ts`、`src/app/admin/BillingPanel.tsx`
- PWA 与缓存：`src/lib/pwa-manifest.ts`、`public/sw.js`、`src/components/shell/PwaRegister.tsx`、`src/components/shell/PwaInstallButton.tsx`
- 运维脚本：`ops/shiguang-hosts.conf`、`scripts/bootstrap-shiguang-host.sh`、`scripts/deploy-shiguang.sh`、`scripts/seed-shiguang-remote.mjs`、`scripts/sync-centos-prices.mjs`
