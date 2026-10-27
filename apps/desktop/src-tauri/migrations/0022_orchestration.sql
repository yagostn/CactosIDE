-- Orquestração universal de agentes: tarefas, eventos reais, memória compartilhada, equipes, planos do supervisor.

CREATE TABLE IF NOT EXISTS orch_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'task',
  assignee TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'pending',
  depends_on TEXT NOT NULL DEFAULT '[]',
  files TEXT NOT NULL DEFAULT '[]',
  criteria TEXT NOT NULL DEFAULT '[]',
  sandbox TEXT NOT NULL DEFAULT 'read-only',
  isolation TEXT NOT NULL DEFAULT 'none',
  model TEXT,
  review_of TEXT,
  session_id TEXT,
  worktree_path TEXT,
  branch TEXT,
  base_checkpoint TEXT,
  result TEXT,
  error TEXT,
  blocked_reason TEXT,
  approval_id TEXT,
  changed_files TEXT NOT NULL DEFAULT '[]',
  conflicts TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orch_tasks_project ON orch_tasks(project_path, status, position);
CREATE INDEX IF NOT EXISTS idx_orch_tasks_session ON orch_tasks(session_id);

-- Registro de eventos REAIS (nada é sintetizado): quem fez o quê e quando.
CREATE TABLE IF NOT EXISTS orch_events (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  task_id TEXT,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  message TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orch_events_project ON orch_events(project_path, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orch_events_task ON orch_events(task_id, created_at DESC);

-- Memória compartilhada por projeto, versionada (editar cria nova versão; a anterior fica arquivada).
CREATE TABLE IF NOT EXISTS orch_memory (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  key TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  task_id TEXT,
  author TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orch_memory_project ON orch_memory(project_path, archived, kind);
CREATE INDEX IF NOT EXISTS idx_orch_memory_key ON orch_memory(project_path, key, version DESC);

-- Equipes reutilizáveis entre projetos (globais): quem participa e a responsabilidade de cada um (texto livre).
CREATE TABLE IF NOT EXISTS orch_teams (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  members TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Planos propostos pelo supervisor (rascunhos que o usuário revisa antes de virarem tarefas).
CREATE TABLE IF NOT EXISTS orch_plans (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  goal TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  session_id TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  draft TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orch_plans_project ON orch_plans(project_path, created_at DESC);

CREATE TABLE IF NOT EXISTS orch_settings (
  project_path TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
