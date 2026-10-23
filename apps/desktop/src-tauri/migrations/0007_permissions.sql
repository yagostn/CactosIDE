CREATE TABLE permissions (
  id TEXT PRIMARY KEY,
  project_path TEXT NOT NULL UNIQUE,
  profile TEXT NOT NULL DEFAULT 'balanced',
  scopes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  project_path TEXT NOT NULL,
  session_id TEXT,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  project_path TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  outcome TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_permissions_project ON permissions(project_path);
CREATE INDEX idx_approvals_project_status ON approvals(project_path, status, requested_at DESC);
CREATE INDEX idx_audit_events_project_created ON audit_events(project_path, created_at DESC);
