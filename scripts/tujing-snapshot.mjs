#!/usr/bin/env node
/**
 * 图镜（上游 xzbfs.top）提示词快照工具
 *
 * 目的：把上游前端 bundle 里能拿到的「提示词模板 / 约束条款」抓下来做基线，
 * 下次他们说“又更新了提示词”时，直接 diff 出到底改了哪几句。
 *
 * 用法：
 *   node scripts/tujing-snapshot.mjs                # 抓一份新快照
 *   node scripts/tujing-snapshot.mjs --diff         # 对比最近两份快照
 *   node scripts/tujing-snapshot.mjs --diff a.json b.json
 *
 * 说明：
 *   - 只读公开静态资源（/_next/static/chunks/*.js），不需要登录、不消耗对方额度。
 *   - 登录态才有的 /api/*（模型清单、功能开关、预设库）见
 *     docs/research/UPSTREAM-TUJING.md 的「浏览器内快照」片段。
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const BASE = process.env.TUJING_BASE ?? "https://www.xzbfs.top";
const ROUTES = ["/dashboard", "/pricing", "/faq"];
const OUT_DIR = path.resolve(process.cwd(), "docs/research/tujing/snapshots");

/** 判定“这是一句提示词/约束条款”的关键词 */
const PROMPT_KEYWORDS = [
  "锁定", "保持", "参考图", "原图", "五官", "脸型", "骨相", "变形", "漂移",
  "身份", "一致性", "提示词", "禁止", "避免", "生成", "重绘", "保留",
];

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

const sha1 = (s) => createHash("sha1").update(s).digest("hex").slice(0, 12);

/** bundle 里的中文是 \uXXXX 转义，先还原 */
function decodeEscapes(text) {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "*/*" },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

function collectChunkUrls(html) {
  const urls = new Set();
  for (const m of html.matchAll(/\/_next\/static\/[^"'\\\s]+\.js/g)) {
    urls.add(new URL(m[0], BASE).href);
  }
  return [...urls];
}

/**
 * 从一份 bundle 里抽出疑似提示词的中文字符串字面量。
 * 不做 AST 解析：bundle 已压缩，字符串字面量匹配足够稳定。
 */
function extractPromptStrings(source) {
  const decoded = decodeEscapes(source);
  const out = [];
  for (const m of decoded.matchAll(/"([^"\\\n]{24,600})"/g)) {
    const text = m[1].replace(/\s+/g, " ").trim();
    if (!/[\u4e00-\u9fa5]/.test(text)) continue;
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) ?? []).length;
    if (chineseChars < 12) continue;
    if (!PROMPT_KEYWORDS.some((k) => text.includes(k))) continue;
    out.push(text);
  }
  return out;
}

async function capture() {
  const chunkUrls = new Set();
  for (const route of ROUTES) {
    try {
      const html = await fetchText(new URL(route, BASE).href);
      collectChunkUrls(html).forEach((u) => chunkUrls.add(u));
    } catch (error) {
      console.warn(`! ${route} 读取失败：${error.message}`);
    }
  }

  const entries = new Map();
  const failures = [];
  await Promise.all(
    [...chunkUrls].map(async (url) => {
      try {
        const text = await fetchText(url);
        for (const prompt of extractPromptStrings(text)) {
          const hash = sha1(prompt);
          if (!entries.has(hash)) {
            entries.set(hash, { hash, chunk: url.split("/").pop(), text: prompt });
          }
        }
      } catch (error) {
        failures.push(`${url}: ${error.message}`);
      }
    }),
  );

  const prompts = [...entries.values()].sort((a, b) => a.hash.localeCompare(b.hash));
  return {
    capturedAt: new Date().toISOString(),
    base: BASE,
    chunkCount: chunkUrls.size,
    failedChunks: failures.length,
    promptCount: prompts.length,
    prompts,
  };
}

function summarize(text, max = 160) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

async function diffSnapshots(before, after) {
  const beforeHashes = new Map(before.prompts.map((p) => [p.hash, p]));
  const afterHashes = new Map(after.prompts.map((p) => [p.hash, p]));
  const added = [...afterHashes.values()].filter((p) => !beforeHashes.has(p.hash));
  const removed = [...beforeHashes.values()].filter((p) => !afterHashes.has(p.hash));

  console.log(`\n== 图镜提示词 diff ==`);
  console.log(`旧：${before.capturedAt}  ${before.promptCount} 条`);
  console.log(`新：${after.capturedAt}  ${after.promptCount} 条`);
  console.log(`新增 ${added.length} 条 / 消失 ${removed.length} 条`);

  if (added.length) {
    console.log(`\n--- 新增 ---`);
    for (const p of added) console.log(`+ [${p.chunk}] ${summarize(p.text)}`);
  }
  if (removed.length) {
    console.log(`\n--- 消失 ---`);
    for (const p of removed) console.log(`- [${p.chunk}] ${summarize(p.text)}`);
  }
  if (!added.length && !removed.length) {
    console.log(`\n提示词模板没有变化（bundle hash 未变，或只改了非提示词代码）。`);
  }
  return { added, removed };
}

async function latestSnapshots(n) {
  const files = (await readdir(OUT_DIR))
    .filter((f) => f.endsWith(".json"))
    .sort();
  return files.slice(-n).map((f) => path.join(OUT_DIR, f));
}

async function main() {
  const args = process.argv.slice(2);
  const pruneUnchanged = args.includes("--prune-unchanged");

  if (args[0] === "--diff") {
    const paths = args.slice(1).filter((a) => !a.startsWith("--"));
    const targets = paths.length >= 2 ? paths : await latestSnapshots(2);
    if (targets.length < 2) {
      console.error("需要至少两份快照才能 diff，先跑一次不带参数的抓取。");
      process.exit(1);
    }
    const before = JSON.parse(await readFile(targets.at(-2), "utf8"));
    const after = JSON.parse(await readFile(targets.at(-1), "utf8"));
    await diffSnapshots(before, after);
    return;
  }

  const snapshot = await capture();
  await mkdir(OUT_DIR, { recursive: true });
  const stamp = snapshot.capturedAt.replace(/[:.]/g, "-");
  const file = path.join(OUT_DIR, `tujing-${stamp}.json`);
  await writeFile(file, JSON.stringify(snapshot, null, 2));

  console.log(
    `抓取完成：${snapshot.chunkCount} 个 chunk（失败 ${snapshot.failedChunks}），` +
      `${snapshot.promptCount} 条提示词模板`,
  );
  console.log(`快照：${path.relative(process.cwd(), file)}`);

  if (pruneUnchanged) {
    const targets = await latestSnapshots(2);
    if (targets.length >= 2) {
      const before = JSON.parse(await readFile(targets.at(-2), "utf8"));
      const { added, removed } = await diffSnapshots(before, snapshot);
      if (added.length === 0 && removed.length === 0) {
        await unlink(file);
        console.log("无变化，已删除本次快照");
        process.exit(0);
      }
      process.exit(10);
    }
    process.exit(0);
  }

  console.log(`下次对比：node scripts/tujing-snapshot.mjs --diff`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
