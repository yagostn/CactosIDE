-- Migração aditiva para MFA TOTP individual do console administrativo.
-- Aplicar em cópia de homologação antes de planejar execução manual em produção.
-- O antigo CACTOS_ADMIN_TOTP_SECRET global não é migrado: cada admin deve
-- inscrever seu próprio fator após o deploy e confirmação da chave de cifragem.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_mfa_factors (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL,
  enabled_at TEXT,
  pending_expires_at TEXT,
  last_counter INTEGER NOT NULL DEFAULT -1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE IF NOT EXISTS admin_mfa_sessions (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verified_until TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_mfa_sessions_expiry
  ON admin_mfa_sessions(verified_until);
