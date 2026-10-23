CREATE TABLE IF NOT EXISTS git_worktrees (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  branch TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  removed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_git_worktrees_project_path
  ON git_worktrees(project_path, created_at DESC);
