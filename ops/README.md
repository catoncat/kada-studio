# KADA 腾讯云运行与发布

核实：2026-12-17。公网入口 **https://106.52.243.126**，蓝礼企业腾讯云 `tc-lanli-2c4g`（2C4G / 60G / 5 Mbps / 500 GiB 每月），单实例。

## 数据与图片路径

账号、加密模型配置、模板与使用记录在服务器。浏览器登录后按请求取得统一 Key，直接调用上游 HTTPS 接口上传图片、接收成片；AI 助手也直连。Key 不写入 localStorage、sessionStorage 或 IndexedDB，接口禁止缓存。已登录者仍可通过开发工具提取 Key，这是受信任团队模式；独立 Key、总额度、模型与并发限制必须在上游网关配置，应用记录不能作为扣费或限额依据。当前沿用迁移前配置，未代操作第三方网关创建新 Key 或设置额度。

本地照片、成片历史、自建主题和目录授权按浏览器网站地址隔离。切换到 IP 后不会自动从 `kada.cam` 出现；原数据仍保存在原浏览器的旧站存储中，勿清理旧站数据。目录需要在新站重新授权。

## 批量调度与排障

图片仍由浏览器直接传输。后端保存批次中的照片清单、任务状态和每轮上游调用；只同步任务名称、模型、状态、耗时、Token、脱敏错误与排障编号，不保存图片、提示词或 Key 到补传队列。管理员「请求用量」可展开查看轮次和排障信息，并查看最近同步的照片任务。

每次真正调用前重新验证账号与模型。`KADA_UPSTREAM_CONCURRENCY` 控制全站每种模型用途的同时调用数，默认 6（范围 1–24）；生图与助手分别计数。浏览器自身的 1–6 路并发仍生效。调度是受信任客户端协作限流，不是网关硬额度；已有页面升级刷新后才遵守新调度。失联调用的占位会在生图 390 秒、助手 75 秒后释放，等待时不占用模型超时预算。服务重启后占位仍在 SQLite，直至回报完成或租期到达。

每轮完成信息先写入账号隔离的 IndexedDB 补传队列，在线时、恢复网络及回到页面时重试同步；离开页面再尝试 beacon。回报有去重，旧状态不会覆盖新状态；长期未收到回报显示「结果待补报」，不假定失败。不保证已清理站点数据、浏览器永久丢失时还能补齐记录，实际扣费仍以上游为准。

明确收到可重试的临时错误（如 429、503）仍最多自动尝试三轮。连接中断、504/524 或刷新中断可能已扣费，标记「结果待确认」，排除在只重试失败的批量动作之外；用户核对已有成片或网关记录后可单独重新生成。刷新时只有查明尚未发出的任务才自动继续；无法查询后台时也先暂停确认。后端保存任务摘要，不代替持有原图的浏览器执行，关闭浏览器后不会继续生成。

失败回报经服务器脱敏后写日志并上报 Shipbox，使用同一排障编号关联不同轮次。助手网关出错时恢复本地提示词备用处理，取消操作不回退。

## 运行位置

- SSH：`ssh tc-lanli-2c4g`（Tailscale）。仅公网 TCP 80/443，应用仅监听 `127.0.0.1:3080`。
- 应用：systemd `kada`，普通用户 `kada`，Node 24 `/usr/local/node24`。
- 发布：`/opt/kada/releases/<commit>/.next/standalone`；入口 `/opt/kada/current`。
- 数据：`/var/lib/kada/kada.sqlite`，模板 `/var/lib/kada/layout-refs`，时光对望墙图 `/var/lib/kada/shiguang-walls`。
- 运行配置：`/etc/kada/env`（root 0600），包括模型加密密钥和 Shipbox 签名密钥；不能随意替换加密密钥。
- HTTPS：Caddy 2.11.4，`/etc/caddy/Caddyfile`，Let's Encrypt IP 短期证书自动续签，证书存储 `/var/lib/caddy`。
- 访问日志：只记 HTTPS 站点，看 `journalctl -u caddy -o cat | grep http.log.access`。`received_at` 是请求到达时间（毫秒），`duration` 是总用时（秒），`upstream_ms` 是应用处理用时（毫秒）。对上传照片这类返回很小的请求，`duration` 减去 `upstream_ms` 约等于上传用时；请求体超过 4MB 时，超出部分的上传会算进 `upstream_ms`。不记网址参数、请求头和 Cookie。
- 改 Caddy 配置：发布脚本不会带上 `ops/Caddyfile`，要手动复制到 `/etc/caddy/Caddyfile`，先 `caddy validate` 再 `systemctl reload caddy`。
- 原静态测试页：`http://106.52.243.126` 继续可用，经 Caddy 转发到 `lumen-test` 的 `127.0.0.1:8081`。
- 反馈：Shipbox 的 kada 应用已允许新 IP 来源。

## 发布与回滚

推送 `origin/main` 不触发 CI 部署；Shipbox 在 `kada` 与 `shiguang` 工单合入后统一执行按改动范围自动分流的发布脚本：

```sh
bash scripts/deploy-by-diff.sh
```

脚本直接对比线上实例 `/opt/{kada,shiguang}/current` 的已发布 commit 与 `HEAD`（并自带并发锁、工作区干净校验、防降级校验与发后公网健康核验）：仅改 KADA 专属代码时只发 KADA，仅改时光独立版外壳时只发客户阿里云独立机，涉及共享模块（含时光对望核心工作区、认证/计费/数据库等）则自动两边都发。直接运行 `bash scripts/deploy-server.sh` 也会自动转发给 `deploy-by-diff.sh` 以防漏发客户机；确需应急仅单独发布 KADA 主站（腾讯云 `tc-lanli-2c4g`，`:3080`）时显式传参：

```sh
bash scripts/deploy-server.sh --only-kada
```

脚本排除本地环境、数据库和依赖，在 Linux 执行锁定版本安装、lint 和构建，准备静态资源及更新日志后原子切换入口，探活失败自动回退原发布，成功后自动保留最近 3 个 release 并清理旧构建。每次发布先做一致性备份。时光对望独立版已迁至客户阿里云独立机（`https://8.138.36.160`，支持用 `scripts/set-shiguang-domain.sh` 切换备案域名），详见 `docs/HANDOFF-shiguang-standalone.md`。

手动回滚，选择之前成功的目录（不会回滚数据库）：

```sh
ssh tc-lanli-2c4g
ln -sfn /opt/kada/releases/<previous>/.next/standalone /opt/kada/current
systemctl restart kada
curl --fail http://127.0.0.1:3080/api/health
```

## 备份与恢复

`kada-backup.timer` 每天北京时间 03:20 左右使用 SQLite backup API 保存一致性数据库、模板与配套加密配置到 `/var/backups/kada`，保留 14 天。每次发布前也执行。备份目录仅 root 可读。

Mac mini 的 launchd `cam.kada.offsite-backup` 每天 04:05 经 Tailscale 拉取备份；脚本 `~/Library/Application Support/kada/bin/pull-backups.sh`，归档 `~/Library/Application Support/kada/backups`（0600，保留 30 天），日志 `~/Library/Logs/kada-backup.log`。Mac 休眠/离线时不能保证该次按时执行，恢复在线后可手动运行 `bash ops/pull-backups.sh`。2026-12-17 已验证归档数据库完整性与 12 个账号。

恢复时先停 `kada`，另存当前数据；将同一份备份中的数据库、模板、`env` 恢复到对应路径，数据库和模板归 `kada:kada`，配置保持 root 0600，再启动、检查 `/api/health` 和登录。不得混用不同加密密钥的数据库与配置。

迁移完整报告只保存在 `infra4agents/reports/2026-12-17-kada-railway-to-lanli.md`。
