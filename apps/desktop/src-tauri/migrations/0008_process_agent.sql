ALTER TABLE processes ADD COLUMN agent_session_id TEXT REFERENCES agent_sessions(id) ON DELETE SET NULL;

CREATE INDEX idx_processes_agent_session
  ON processes(agent_session_id, created_at DESC);
