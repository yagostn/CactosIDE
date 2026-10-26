-- External task cache is scoped to a Cactos project/workspace.
-- The previous UNIQUE(provider, connection_id, external_id) could move a task
-- when the same external connection was synchronized from another workspace.
CREATE TABLE external_tasks_scoped (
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
  capabilities_json TEXT NOT NULL DEFAULT '[]'
);

INSERT INTO external_tasks_scoped (
  id, provider, connection_id, external_id, external_url, container_id,
  cactos_project_id, cactos_workspace_id, title, description, status, priority,
  assignees_json, due_at, external_updated_at, synced_at, capabilities_json
)
SELECT
  id || ':scope:' || COALESCE(cactos_project_id, 'unlinked') || ':' || COALESCE(cactos_workspace_id, 'project'),
  provider, connection_id, external_id, external_url, container_id,
  cactos_project_id, cactos_workspace_id, title, description, status, priority,
  assignees_json, due_at, external_updated_at, synced_at, capabilities_json
FROM external_tasks;

DROP TABLE external_tasks;
ALTER TABLE external_tasks_scoped RENAME TO external_tasks;

CREATE INDEX idx_external_tasks_project
  ON external_tasks(cactos_project_id, cactos_workspace_id, synced_at);
CREATE INDEX idx_external_tasks_provider
  ON external_tasks(provider, connection_id, external_updated_at);
CREATE INDEX idx_external_tasks_scope
  ON external_tasks(provider, connection_id, external_id, cactos_project_id, cactos_workspace_id);
