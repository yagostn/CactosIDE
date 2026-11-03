-- Workflow Builder: definições de fluxos (por Workspace) e execuções. A execução de trabalho de agentes NÃO acontece aqui:
-- cada nó de agente vira uma tarefa do orquestrador (orch_tasks); estas tabelas guardam só o grafo e o estado de cada nó.
CREATE TABLE IF NOT EXISTS flows (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  definition TEXT NOT NULL,
  template_key TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_flows_tenant ON flows(tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS flow_runs (
  id TEXT PRIMARY KEY NOT NULL,
  flow_id TEXT NOT NULL,
  flow_name TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  project_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  definition TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_flow_runs_project ON flow_runs(project_path, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_flow_runs_status ON flow_runs(status);

CREATE TABLE IF NOT EXISTS flow_run_nodes (
  run_id TEXT NOT NULL REFERENCES flow_runs(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  task_id TEXT,
  outcome TEXT,
  result TEXT,
  error TEXT,
  started_at TEXT,
  ended_at TEXT,
  PRIMARY KEY (run_id, node_id)
);
