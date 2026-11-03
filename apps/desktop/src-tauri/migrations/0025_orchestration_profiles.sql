-- Perfil de orquestração local por Workspace e cache da política da organização (piso vindo da API).
CREATE TABLE IF NOT EXISTS orchestration_profiles (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS org_policies (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
