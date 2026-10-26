ALTER TABLE terminals ADD COLUMN workspace_id TEXT;

CREATE INDEX IF NOT EXISTS idx_terminals_project_workspace_created_at
  ON terminals(project_path, workspace_id, created_at DESC);
