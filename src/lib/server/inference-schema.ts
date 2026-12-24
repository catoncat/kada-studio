import type { DatabaseSync } from "node:sqlite";

export function initializeInferenceSchema(connection: DatabaseSync) {
  const columns = new Set((connection.prepare("PRAGMA table_info(usage)").all() as { name: string }[]).map((row) => row.name));
  for (const [name, type] of [
    ["trace_id", "TEXT"], ["parent_id", "INTEGER"], ["attempt_no", "INTEGER NOT NULL DEFAULT 0"],
    ["attempt_key", "TEXT"], ["endpoint", "TEXT"], ["error_message", "TEXT"],
    ["reported_at", "INTEGER"], ["lease_until", "INTEGER"], ["context_json", "TEXT"],
    ["feature", "TEXT"], ["cost_micro_cny", "INTEGER"],
  ]) {
    if (!columns.has(name)) connection.exec(`ALTER TABLE usage ADD COLUMN ${name} ${type}`);
  }
  connection.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS usage_attempt_key ON usage(user_id, attempt_key) WHERE attempt_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS generation_tasks (
      user_id TEXT NOT NULL REFERENCES users(id), task_id TEXT NOT NULL, batch_id TEXT NOT NULL,
      batch_index INTEGER, title TEXT NOT NULL, source_name TEXT, workspace TEXT NOT NULL,
      status TEXT NOT NULL, error_message TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, task_id)
    );
    CREATE INDEX IF NOT EXISTS generation_tasks_batch ON generation_tasks(user_id, batch_id);
  `);
}
