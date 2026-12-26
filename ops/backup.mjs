import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";

const root = process.env.KADA_BACKUP_ROOT || "/var/backups/kada";
const dbPath = process.env.KADA_DB_PATH || "/var/lib/kada/kada.sqlite";
const envFile = process.env.KADA_ENV_FILE || "/etc/kada/env";
const dataDir = process.env.KADA_DATA_DIR || "/var/lib/kada";
const label = process.env.BACKUP_LABEL || "KADA";

const directory = join(root, new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(directory, { recursive: true, mode: 0o700 });
const source = new DatabaseSync(dbPath, { readOnly: true });
try {
  await backup(source, join(directory, basename(dbPath)));
  cpSync(envFile, join(directory, "env"));
  for (const images of ["layout-refs", "shiguang-walls"]) {
    if (existsSync(join(dataDir, images))) {
      cpSync(join(dataDir, images), join(directory, images), { recursive: true });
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
console.log(`${label} backup completed`);
