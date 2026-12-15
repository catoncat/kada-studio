#!/usr/bin/env python3
"""从本机 Chrome 读取并解密指定域名的 Cookie（macOS Keychain + AES-128-CBC）。

用法：
  python3 scripts/tujing-cookie.py > /tmp/xz_cookie.txt
  python3 scripts/tujing-cookie.py --host kada.cam --name kada_session

输出：每行 `name=value`（不落盘密钥，只输出 Cookie 值，注意不要提交到仓库）。
"""
import argparse
import binascii
import hashlib
import os
import sqlite3
import subprocess


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="xzbfs.top", help="Cookie host_key 包含的字符串")
    parser.add_argument("--name", default=None, help="只输出指定 Cookie 名")
    parser.add_argument("--profile", default="Default", help="Chrome 配置档目录名")
    args = parser.parse_args()

    db = os.path.expanduser(
        f"~/Library/Application Support/Google/Chrome/{args.profile}/Cookies"
    )
    if not os.path.exists(db):
        raise SystemExit(f"未找到 Chrome Cookie 数据库：{db}")

    conn = sqlite3.connect(f"file:{db}?immutable=1", uri=True)
    query = "select host_key,name,encrypted_value from cookies where host_key like ?"
    params = [f"%{args.host}%"]
    if args.name:
        query += " and name = ?"
        params.append(args.name)
    rows = conn.execute(query, params).fetchall()

    password = subprocess.check_output(
        ["security", "find-generic-password", "-s", "Chrome Safe Storage", "-w"]
    ).strip()
    key = hashlib.pbkdf2_hmac("sha1", password, b"saltysalt", 1003, 16)
    key_hex = binascii.hexlify(key).decode()
    iv_hex = binascii.hexlify(b" " * 16).decode()

    for host, name, encrypted in rows:
        if not encrypted:
            continue
        cipher = encrypted[3:] if encrypted[:3] in (b"v10", b"v11") else encrypted
        proc = subprocess.run(
            ["openssl", "enc", "-d", "-aes-128-cbc", "-K", key_hex, "-iv", iv_hex],
            input=cipher,
            capture_output=True,
        )
        value = proc.stdout
        host_hash = hashlib.sha256(host.encode()).digest()
        if value.startswith(host_hash):
            value = value[32:]
        print(f"{name}={value.decode(errors='ignore')}")


if __name__ == "__main__":
    main()
