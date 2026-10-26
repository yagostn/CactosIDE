CREATE TABLE IF NOT EXISTS task_connections (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  account TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured',
  scopes_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'integration',
  last_sync_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider, source, label)
);

CREATE TABLE IF NOT EXISTS task_links (
  id TEXT PRIMARY KEY NOT NULL,
  connection_id TEXT NOT NULL REFERENCES task_connections(id) ON DELETE CASCADE,
  cactos_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cactos_workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
  container_id TEXT NOT NULL,
  container_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(connection_id, cactos_project_id, cactos_workspace_id, container_id)
);

CREATE TABLE IF NOT EXISTS external_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES task_connections(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  external_url TEXT,
  container_id TEXT,
  cactos_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  cactos_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  priority TEXT,
  assignees_json TEXT NOT NULL DEFAULT '[]',
  due_at TEXT,
  external_updated_at TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE(provider, connection_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_external_tasks_project ON external_tasks(cactos_project_id, cactos_workspace_id, synced_at);
CREATE INDEX IF NOT EXISTS idx_external_tasks_provider ON external_tasks(provider, connection_id, external_updated_at);
