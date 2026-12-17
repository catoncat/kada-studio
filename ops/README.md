# KADA 腾讯云运行与发布

核实：2026-12-17。公网入口 **https://106.52.243.126**，蓝礼企业腾讯云 `tc-lanli-2c4g`（2C4G / 60G / 5 Mbps / 500 GiB 每月），单实例。

## 数据与图片路径

账号、加密模型配置、模板与使用记录在服务器。浏览器登录后按请求取得统一 Key，直接调用上游 HTTPS 接口上传图片、接收成片；AI 助手也直连。Key 不写入 localStorage、sessionStorage 或 IndexedDB，接口禁止缓存。已登录者仍可通过开发工具提取 Key，这是受信任团队模式；独立 Key、总额度、模型与并发限制必须在上游网关配置，应用记录不能作为扣费或限额依据。当前沿用迁移前配置，未代操作第三方网关创建新 Key 或设置额度。

本地照片、成片历史、自建主题和目录授权按浏览器网站地址隔离。切换到 IP 后不会自动从 `kada.cam` 出现；原数据仍保存在原浏览器的旧站存储中，勿清理旧站数据。目录需要在新站重新授权。

## 运行位置

- SSH：`ssh tc-lanli-2c4g`（Tailscale）。仅公网 TCP 80/443，应用仅监听 `127.0.0.1:3080`。
- 应用：systemd `kada`，普通用户 `kada`，Node 24 `/usr/local/node24`。
- 发布：`/opt/kada/releases/<commit>/.next/standalone`；入口 `/opt/kada/current`。
- 数据：`/var/lib/kada/kada.sqlite`，模板 `/var/lib/kada/layout-refs`。
- 运行配置：`/etc/kada/env`（root 0600），包括模型加密密钥和 Shipbox 签名密钥；不能随意替换加密密钥。
- HTTPS：Caddy 2.11.4，`/etc/caddy/Caddyfile`，Let's Encrypt IP 短期证书自动续签，证书存储 `/var/lib/caddy`。
- 原静态测试页：`http://106.52.243.126` 继续可用，经 Caddy 转发到 `lumen-test` 的 `127.0.0.1:8081`。
- 反馈：Shipbox 的 kada 应用已允许新 IP 来源。

## 发布与回滚

推送 `origin/main` 自动触发 GitHub Actions，专用 self-hosted runner `kada-mac` 在当前 Mac mini 常驻，启动项 `actions.runner.catoncat-kada-studio.luna-kada`，目录 `~/.local/share/actions-runner-kada`。只允许官方仓库 main 发布，不执行 PR 代码。runner 离线时服务继续运行，新的发布排队。

手动发布：

```sh
bash scripts/deploy-server.sh
```

脚本排除本地环境、数据库和依赖，在 Linux 执行锁定版本安装、lint 和构建，复制静态资源及更新日志后原子切换入口。探活失败自动回退原发布。每次发布先做一致性备份。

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
