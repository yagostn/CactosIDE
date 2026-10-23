CREATE TABLE IF NOT EXISTS terminals (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  cwd TEXT NOT NULL,
  shell TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_terminals_project_path_created_at
  ON terminals(project_path, created_at DESC);
