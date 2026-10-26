CREATE TABLE IF NOT EXISTS environment_items (
  id TEXT PRIMARY KEY NOT NULL,
  environment_key TEXT NOT NULL,
  project_path TEXT,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  executable TEXT,
  path TEXT,
  version TEXT,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'detected',
  compatibility TEXT NOT NULL DEFAULT 'detected',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  detected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(environment_key, project_path, id)
);

CREATE INDEX IF NOT EXISTS idx_environment_items_scope
  ON environment_items(environment_key, project_path, category, updated_at DESC);
