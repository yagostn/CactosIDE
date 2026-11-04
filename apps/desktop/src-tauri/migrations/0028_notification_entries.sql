CREATE TABLE IF NOT EXISTS notification_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL,
  project_path TEXT NOT NULL,
  task_id TEXT,
  session_id TEXT,
  agent TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notification_entries_tenant ON notification_entries(tenant_id, created_at DESC);
ALTER TABLE terminals ADD COLUMN agent_id TEXT;
