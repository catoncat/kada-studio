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
  for (const images of ["layout-refs", "shiguang-walls"]) {
    if (existsSync(join("/var/lib/kada", images))) {
      cpSync(join("/var/lib/kada", images), join(directory, images), { recursive: true });
    }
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
