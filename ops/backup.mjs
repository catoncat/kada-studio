import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const root = "/var/backups/kada";
const directory = join(root, new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(directory, { recursive: true, mode: 0o700 });
const source = new DatabaseSync("/var/lib/kada/kada.sqlite", { readOnly: true });
try {
  await backup(source, join(directory, "kada.sqlite"));
  cpSync("/etc/kada/env", join(directory, "env"));
  if (existsSync("/var/lib/kada/layout-refs")) {
    cpSync("/var/lib/kada/layout-refs", join(directory, "layout-refs"), { recursive: true });
  }
} finally { source.close(); }
// Retain fourteen daily copies; the environment contains the DB encryption key.
for (const name of readdirSync(root)) {
  const item = join(root, name);
  if (statSync(item).isDirectory() && Date.now() - statSync(item).mtimeMs > 14 * 86400_000) {
    rmSync(item, { recursive: true });
  }
}
console.log("KADA backup completed");
