CREATE TABLE IF NOT EXISTS task_containers (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES task_connections(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  container_type TEXT NOT NULL,
  title TEXT NOT NULL,
  external_url TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  synced_at TEXT NOT NULL,
  UNIQUE(provider, connection_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_task_containers_connection ON task_containers(connection_id, container_type, synced_at);
