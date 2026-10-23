CREATE TABLE IF NOT EXISTS editor_states (
  workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  open_files TEXT NOT NULL DEFAULT '[]',
  active_file TEXT,
  updated_at TEXT NOT NULL
);
