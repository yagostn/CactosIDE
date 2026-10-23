CREATE TABLE message_bus_messages (
  id TEXT PRIMARY KEY,
  project_path TEXT NOT NULL,
  sender_type TEXT NOT NULL,
  sender_id TEXT,
  recipient_type TEXT NOT NULL,
  recipient_id TEXT,
  message_type TEXT NOT NULL,
  correlation_id TEXT,
  dedupe_key TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  cancelled_at TEXT,
  error TEXT
);

CREATE UNIQUE INDEX idx_message_bus_dedupe
  ON message_bus_messages(dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX idx_message_bus_project_created
  ON message_bus_messages(project_path, created_at DESC);

CREATE INDEX idx_message_bus_recipient_status
  ON message_bus_messages(recipient_id, status, created_at ASC);

CREATE TABLE shared_context (
  id TEXT PRIMARY KEY,
  project_path TEXT NOT NULL,
  scope_type TEXT NOT NULL,
  scope_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source_refs TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_shared_context_scope
  ON shared_context(project_path, scope_type, scope_id, updated_at DESC);
