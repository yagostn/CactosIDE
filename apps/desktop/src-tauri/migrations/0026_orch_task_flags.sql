-- Marcas de segurança por tarefa do orquestrador: ação irreversível (nunca repetir sozinho) e agentes já tentados (anti-loop).
CREATE TABLE IF NOT EXISTS orch_task_flags (
  task_id TEXT PRIMARY KEY NOT NULL,
  irreversible INTEGER NOT NULL DEFAULT 0,
  tried_agents TEXT NOT NULL DEFAULT '[]'
);
