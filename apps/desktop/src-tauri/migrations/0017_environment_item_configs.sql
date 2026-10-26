CREATE TABLE IF NOT EXISTS environment_item_configs (
  id TEXT PRIMARY KEY NOT NULL,
  environment_key TEXT NOT NULL,
  project_path TEXT NOT NULL,
  item_id TEXT NOT NULL,
  executable_path TEXT NOT NULL,
  arguments_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(environment_key, project_path, item_id)
);

CREATE INDEX IF NOT EXISTS idx_environment_item_configs_scope
  ON environment_item_configs(environment_key, project_path, item_id);
