CREATE TABLE IF NOT EXISTS processes (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  cwd TEXT NOT NULL,
  command TEXT NOT NULL,
  status TEXT NOT NULL,
  pid INTEGER,
  detected_port INTEGER,
  created_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_processes_project_path_created_at
  ON processes(project_path, created_at DESC);
