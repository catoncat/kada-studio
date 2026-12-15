---
name: tujing-sync
description: 同步/调查上游「图境 AI Studio」（xzbfs.top）的提示词模板、主题库样片、模型与功能开关。用户说「上游又更新了」「同步一下他们的主题」「对比他们新功能/提示词」时使用。
---

# 上游图境同步与调查

上游：`https://www.xzbfs.top`（图境 AI Studio，内部自称图镜）。本项目是对它做 API/功能调查后的复刻版，不是 fork。
完整调查手册：`docs/research/UPSTREAM-TUJING.md`。本 skill 把重复动作脚本化。

## 0. 准备登录态（每次同步先做）

上游 `/api/*` 需要登录态。本机 Chrome 的 `Default` 配置档已登录 `xzbfs.top` 时，直接解密 Cookie：

```bash
python3 scripts/tujing-cookie.py > /tmp/xz_cookie.txt
# 需要别的站/别的 cookie 时：--host kada.cam --name kada_session
```

- 只读 Chrome `Cookies` 库（immutable=1）+ macOS Keychain 解密；输出 `name=value` 行。
- **不要把 `/tmp/xz_cookie.txt` 或 Cookie 值写进仓库、日志或回复。**
- 若脚本返回空/接口 401：在 Chrome 打开并刷新一次 `https://www.xzbfs.top/dashboard` 让页面自动刷新 token，再重跑；仍不行就用 `browsermcp` 认领已登录标签页（`tabs_list` → `claim_tab` → `browser.tabs.get(tabId).evaluate(...)`）。

## 1. 提示词模板是否更新（零成本、先做）

```bash
node scripts/tujing-snapshot.mjs                 # 抓新快照到 docs/research/tujing/snapshots/
node scripts/tujing-snapshot.mjs --diff          # 对比最近两份，打印新增/消失的提示词原句
```

- 脚本只读公开 `/_next/static/chunks/*.js`，不需要 Cookie、不消耗额度。
- 有变化：把 §3 现行条款替换成新原文、§6 观察日志加一行，连同快照一起提交。
- 无变化：也记一行「提示词模板无变化」。注意站点部署 ID（`dpl_...`）变化只代表重新部署，不能推断服务端改了提示词。
- 每周巡检命令：`scripts/tujing-weekly.sh`（无变化自动删快照，退出码 10 表示有变化）。

## 2. 同步主题库（主题 + 变体 + 样片）

```bash
python3 scripts/tujing-sync-themes.py --cookie-file /tmp/xz_cookie.txt --dry-run   # 先看数量
python3 scripts/tujing-sync-themes.py --cookie-file /tmp/xz_cookie.txt             # 正式同步
```

脚本行为：
- 拉取四个库：`one-click`、`smart-blend`、`light-color-match`、`color-match`，接口 `GET /api/<kind>-presets?page=N&pageSize=50`（pageSize 上限 50；分类只在第一页返回；one-click 分类在第一页为空时从主题 category 汇总）。
- 旧主题/旧变体按 id 复用 `public/preset-assets/` 里已有样片；新样片按 `md5(url)[:16].webp` 下载并转为 **WebP 最长边 720、质量 65**。
- 重写 `src/data/commercial-presets.ts`。
- 上游无 `variants` 的主题会合成「默认方案」，用封面图 + 主题 prompt。
- 样片接口 `/api/<kind>-preset-images?key=...` 会 302 到签名地址，必须带 Cookie 且跟随重定向（脚本已处理）。

同步后必须：
1. 检查输出里的四个主题数；与上游 `/api/<kind>-presets` 的 `total` 一致。
2. `pnpm lint && pnpm build`。
3. 写更新日志（面向摄影师，不提文件名）：
   `shipbox release write --title "同步上游主题库：..." --item "..." --nav theme`（conv 用 `$PI_SESSION_ID` 或 `--no-cost`）。
4. `shipbox release check`。
5. 提交推送 `origin/main`（自动部署 Railway），并确认 GitHub Actions 部署 `success`。

**部署体积红线**：Railway 上传包上限约 100MB。`public/preset-assets` 全量 WebP 720/q65 约 57MB；新增大量主题时若上传包超过 ~100MB，Railway 会报 `413 Payload Too Large`。不要改回高分辨率 JPG；需要更小就统一再压 WebP 或降低尺寸，并同步替换 TS 里的 `.jpg` 引用。

## 3. 模型矩阵 / 功能开关 / 预设库版本（登录态 API）

用 `browsermcp` 在已登录标签页执行（或 curl 带 `/tmp/xz_cookie.txt`）：

```js
const ps = [
  "/api/features",              // 功能开关矩阵（open / allowlist / disabled）
  "/api/models",                // 图像模型 id 列表
  "/api/model-availability",    // 当前账号可用 image/text/video 模型 + revision
  "/api/model-display-names",   // id → 中文名
  "/api/global-presets",        // 全局预设库（version / publishedAt / 674 条 name）
  "/api/billing/account",
];
```

模型 id 对照（前端枚举 `86129` 模块）：
`im_15` = Nano Banana 2.1（图境模型2.1）；`im_16/im_17` = gpt-image-2.6-flare/sunburst；`im_21/im_22` = Nano Banana 3/3C；`im_20` = 可灵 4.0；`im_15/im_17` 是账号常用可用模型。

## 4. 功能对比

对照 `docs/research/UPSTREAM-TUJING.md` §5 的功能表；发现新增功能时更新该表（它有什么/我们有什么/值不值得抄），并记 §6 观察日志。不要只看页面导航，按「功能」比较（它云端存储/积分/视频我们通常不抄，我们本地 CIE Lab/版本栈是护城河）。

## 5. 常见坑

- Cookie 解密输出多行 `name=value`，组 Header 要用 `; ` 连接，不是换行。
- `/api/global-presets` 只有 id/name/category；带 prompt 和样片的是四个 `*-presets` 接口。
- 主题库图片不要直接引用上游 URL（需要登录 Cookie，浏览器端无法访问）；必须下载到 `public/preset-assets/`。
- 不要删除 `public/preset-assets/` 里仍被旧主题引用的文件；脚本复用旧 URL。
- 不要把提示词快照里的全量原文贴进回复；只引用关键句。
