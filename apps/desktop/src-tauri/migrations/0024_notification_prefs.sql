-- Preferências de notificação nativa por Workspace e por tipo de evento (ausência de linha = padrão do código).
CREATE TABLE IF NOT EXISTS notification_prefs (
  tenant_id TEXT NOT NULL,
  event TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, event)
);
