-- Workspaces (tenants): ambiente Pessoal + organizações vindas da API (cache local do papel).
-- ATENÇÃO: não confundir com a tabela `workspaces` (layout de canvas por projeto).
-- Reversão manual: DROP TABLE tenants, tenancy_state; as colunas tenant_id podem permanecer sem efeito.

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('personal', 'organization')),
  name TEXT NOT NULL,
  remote_org_id TEXT,
  role TEXT NOT NULL DEFAULT 'OWNER',
  available INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO tenants (id, kind, name, role, available, updated_at)
VALUES ('personal', 'personal', 'Pessoal', 'OWNER', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE IF NOT EXISTS tenancy_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO tenancy_state (key, value) VALUES ('active_tenant', 'personal');

-- Backfill seguro: o DEFAULT atribui todas as linhas existentes ao Pessoal, sem reescrever dados.
ALTER TABLE projects ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'personal';
ALTER TABLE ssh_connections ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'personal';
ALTER TABLE orch_teams ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'personal';

CREATE INDEX IF NOT EXISTS idx_projects_tenant ON projects(tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ssh_connections_tenant ON ssh_connections(tenant_id, updated_at DESC);
