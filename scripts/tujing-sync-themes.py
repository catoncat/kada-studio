#!/usr/bin/env python3
"""同步上游图境（xzbfs.top）主题库到 kada 的静态主题数据与样片。

用法：
  python3 scripts/tujing-cookie.py > /tmp/xz_cookie.txt
  python3 scripts/tujing-sync-themes.py --cookie-file /tmp/xz_cookie.txt
  python3 scripts/tujing-sync-themes.py --cookie-file /tmp/xz_cookie.txt --dry-run

做什么：
  - 拉取 one-click / smart-blend / light-color-match / color-match 四个主题库
  - 复用同 id 主题/变体已有的本地样片，新增样片下载后转成 WebP（最长边 720，质量 65）
  - 重写 src/data/commercial-presets.ts

依赖：Pillow、Node（用仓库内 typescript 解析旧数据）。
"""
import argparse
import concurrent.futures
import glob
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://www.xzbfs.top"
KINDS = ["one-click", "smart-blend", "light-color-match", "color-match"]
PAGE_SIZE = 50
ASSET_DIR = ROOT / "public" / "preset-assets"
TS_PATH = ROOT / "src" / "data" / "commercial-presets.ts"

HEADER = '''export type CommercialLibraryKey =
  | "one-click"
  | "smart-blend"
  | "light-color-match"
  | "color-match";

export interface CommercialVariant {
  id: string;
  name: string;
  description?: string;
  imageUrl: string;
  prompt: string;
}

export interface CommercialTheme {
  id: string;
  name: string;
  category: string;
  description: string;
  coverUrl: string;
  ratio: string;
  resolution: string;
  prompt: string;
  variants: CommercialVariant[];
}

export interface CommercialLibrary {
  categories: string[];
  themes: CommercialTheme[];
}

export const COMMERCIAL_LIBRARIES: Record<CommercialLibraryKey, CommercialLibrary> = '''


def read_cookie(path: str) -> str:
    raw = Path(path).read_text()
    parts = [line.strip() for line in raw.replace(";", "\n").splitlines() if line.strip()]
    return "; ".join(parts)


def dump_old_libraries() -> dict:
    js = r"""
const fs=require('fs'), ts=require('typescript');
const src=fs.readFileSync('src/data/commercial-presets.ts','utf8');
const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const mod={exports:{}}; new Function('exports','module',js)(mod.exports,mod);
process.stdout.write(JSON.stringify(mod.exports.COMMERCIAL_LIBRARIES));
"""
    out = subprocess.check_output(["node", "-e", js], cwd=ROOT)
    return json.loads(out)


def fetch_json(url: str, cookie: str, retries: int = 3):
    last_error = None
    for _ in range(retries):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "Cookie": cookie,
                    "Accept": "application/json",
                    "User-Agent": "Mozilla/5.0",
                },
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.load(resp)
        except Exception as error:  # noqa: BLE001
            last_error = error
    raise RuntimeError(f"请求失败 {url}: {last_error}")


def fetch_library(kind: str, cookie: str):
    presets = []
    categories = []
    page = 1
    total = None
    while True:
        data = fetch_json(
            f"{BASE}/api/{kind}-presets?page={page}&pageSize={PAGE_SIZE}",
            cookie,
        )
        if not data.get("success"):
            raise RuntimeError(f"{kind} 接口返回失败：{data}")
        if data.get("categories"):
            categories = data["categories"]
        page_items = data.get("presets") or []
        presets.extend(page_items)
        total = data.get("total", total)
        if not page_items or (total is not None and len(presets) >= total):
            break
        page += 1
    return categories, presets


def local_asset_exists(url: str) -> bool:
    if not url.startswith("/preset-assets/"):
        return False
    return (ROOT / "public" / url.lstrip("/")).exists()


def normalize_asset_url(url: str) -> str:
    if url.startswith("/preset-assets/") and not local_asset_exists(url):
        webp = url.rsplit(".", 1)[0] + ".webp"
        if local_asset_exists(webp):
            return webp
    return url


def download_to_webp(url: str, cookie: str) -> str:
    name = hashlib.md5(url.encode()).hexdigest()[:16] + ".webp"
    target = ASSET_DIR / name
    if target.exists() and target.stat().st_size > 500:
        return "/preset-assets/" + name
    last_error = None
    for _ in range(3):
        try:
            req = urllib.request.Request(
                BASE + url,
                headers={"Cookie": cookie, "User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
            image = Image.open(io.BytesIO(raw)).convert("RGB")
            image.thumbnail((720, 720))
            image.save(target, "WEBP", quality=65, method=4)
            return "/preset-assets/" + name
        except Exception as error:  # noqa: BLE001
            last_error = error
    raise RuntimeError(f"样片下载失败 {url}: {last_error}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--cookie-file",
        default="/tmp/xz_cookie.txt",
        help="由 scripts/tujing-cookie.py 输出的 Cookie 文件",
    )
    parser.add_argument("--dry-run", action="store_true", help="只统计，不下载/不写文件")
    args = parser.parse_args()

    cookie = read_cookie(args.cookie_file)
    if not cookie:
        raise SystemExit("Cookie 为空，先执行 python3 scripts/tujing-cookie.py > /tmp/xz_cookie.txt")

    old = dump_old_libraries()
    new = {}
    pending_urls = set()

    for kind in KINDS:
        categories, presets = fetch_library(kind, cookie)
        old_themes = {t["id"]: t for t in old.get(kind, {}).get("themes", [])}
        old_variants = {}
        for theme in old.get(kind, {}).get("themes", []):
            for variant in theme.get("variants", []):
                old_variants[variant["id"]] = variant

        themes = []
        for preset in presets:
            old_theme = old_themes.get(preset["id"])
            cover = normalize_asset_url(old_theme.get("coverUrl", "")) if old_theme else ""
            if not local_asset_exists(cover):
                cover_url = preset.get("referenceDataUrl") or preset.get("sampleDataUrl") or ""
                cover = f"URL:{cover_url}" if cover_url else ""
            upstream_variants = preset.get("variants") or []
            if not upstream_variants:
                upstream_variants = [
                    {
                        "id": preset["id"] + "-default",
                        "name": "默认方案",
                        "description": "",
                        "prompt": preset.get("prompt", ""),
                        "previewDataUrl": preset.get("referenceDataUrl")
                        or preset.get("sampleDataUrl"),
                    }
                ]
            variants = []
            for variant in upstream_variants:
                old_variant = old_variants.get(variant["id"])
                image_url = (
                    normalize_asset_url(old_variant.get("imageUrl", ""))
                    if old_variant
                    else ""
                )
                if not local_asset_exists(image_url):
                    source = (
                        variant.get("previewDataUrl")
                        or variant.get("referenceDataUrl")
                        or preset.get("sampleDataUrl")
                        or preset.get("referenceDataUrl")
                        or ""
                    )
                    image_url = f"URL:{source}" if source else cover
                variants.append(
                    {
                        "id": variant["id"],
                        "name": variant.get("name", "方案"),
                        "description": variant.get("description", ""),
                        "imageUrl": image_url,
                        "prompt": variant.get("prompt") or preset.get("prompt", ""),
                    }
                )
            theme = {
                "id": preset["id"],
                "name": preset["name"],
                "category": preset.get("category") or "未分类",
                "description": preset.get("description", ""),
                "coverUrl": cover,
                "ratio": preset.get("ratio") or "auto",
                "resolution": preset.get("resolution") or "4K",
                "prompt": preset.get("prompt", ""),
                "variants": variants,
            }
            themes.append(theme)
            if cover.startswith("URL:") and cover[4:]:
                pending_urls.add(cover[4:])
            for variant in variants:
                if variant["imageUrl"].startswith("URL:") and variant["imageUrl"][4:]:
                    pending_urls.add(variant["imageUrl"][4:])
        new[kind] = {
            "categories": categories
            or sorted({theme["category"] for theme in themes}),
            "themes": themes,
        }

    print(
        "主题数："
        + "，".join(
            f"{kind} {len(old.get(kind, {}).get('themes', []))}→{len(new[kind]['themes'])}"
            for kind in KINDS
        )
    )
    print(f"待下载新样片：{len(pending_urls)}")

    if args.dry_run:
        return

    resolved = {}
    failures = []

    def worker(url: str):
        try:
            return url, download_to_webp(url, cookie)
        except Exception as error:  # noqa: BLE001
            return url, "ERROR:" + str(error)

    if pending_urls:
        with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
            futures = {pool.submit(worker, url): url for url in pending_urls}
            done = 0
            for future in concurrent.futures.as_completed(futures):
                url, result = future.result()
                resolved[url] = result
                done += 1
                if result.startswith("ERROR:"):
                    failures.append((url, result))
                if done % 100 == 0:
                    print(f"下载进度 {done}/{len(pending_urls)}", flush=True)

    if failures:
        for url, error in failures[:5]:
            print(f"失败：{url} -> {error}", file=sys.stderr)
        raise SystemExit(f"有 {len(failures)} 张样片下载失败，未写入主题文件")

    def resolve(url: str) -> str:
        if url.startswith("URL:"):
            return resolved.get(url[4:], "")
        return url

    for kind in KINDS:
        for theme in new[kind]["themes"]:
            theme["coverUrl"] = resolve(theme["coverUrl"])
            for variant in theme["variants"]:
                variant["imageUrl"] = resolve(variant["imageUrl"])

    TS_PATH.write_text(
        HEADER + json.dumps(new, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )
    print(f"已写入 {TS_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
