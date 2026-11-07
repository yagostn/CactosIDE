import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function parseKey(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const key = /^[0-9a-f]{64}$/i.test(text)
    ? Buffer.from(text, 'hex')
    : Buffer.from(text, 'base64url');
  return key.length === 32 ? key : null;
}

export function taskHubKeys(env = process.env) {
  return {
    current: parseKey(env.CACTOS_TASKHUB_TOKEN_KEY),
    old: parseKey(env.CACTOS_TASKHUB_TOKEN_KEY_OLD),
  };
}

function decryptWithKey(value, key) {
  if (!key || !value) throw new Error('taskhub_token_key_not_configured');
  const payload = JSON.parse(String(value));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function encryptTaskHubSecret(value, env = process.env) {
  const key = taskHubKeys(env).current;
  if (!key || !value) throw new Error('taskhub_token_key_not_configured');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return JSON.stringify({
    version: 2,
    keyVersion: 'current',
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: encrypted.toString('base64url'),
  });
}

export function decryptTaskHubSecretWithMetadata(value, env = process.env) {
  const keys = taskHubKeys(env);
  if (!value || (!keys.current && !keys.old))
    throw new Error('taskhub_token_key_not_configured');
  const payload = JSON.parse(String(value));
  const preferred =
    payload.version === 2 && payload.keyVersion === 'old'
      ? [
          ['old', keys.old],
          ['current', keys.current],
        ]
      : [
          ['current', keys.current],
          ['old', keys.old],
        ];
  let lastError = null;
  for (const [keyVersion, key] of preferred) {
    if (!key) continue;
    try {
      return {
        secret: decryptWithKey(value, key),
        keyVersion,
        needsReencryption: keyVersion !== 'current' || payload.version !== 2,
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('taskhub_token_decryption_failed');
}

export function decryptTaskHubSecret(value, env = process.env) {
  return decryptTaskHubSecretWithMetadata(value, env).secret;
}

export async function reencryptTaskHubConnections(db, env = process.env, beforeCommit = null) {
  if (!taskHubKeys(env).current || !taskHubKeys(env).old)
    throw new Error('taskhub_dual_key_configuration_required');
  return db.transaction(async (tx) => {
    const rows = await tx
      .prepare(
        'SELECT id, access_token_ciphertext, refresh_token_ciphertext FROM taskhub_connections',
      )
      .all();
    let updated = 0;
    for (const row of rows) {
      const access = decryptTaskHubSecretWithMetadata(row.access_token_ciphertext, env);
      const refresh = row.refresh_token_ciphertext
        ? decryptTaskHubSecretWithMetadata(row.refresh_token_ciphertext, env)
        : null;
      if (!access.needsReencryption && !refresh?.needsReencryption) continue;
      const accessCiphertext = encryptTaskHubSecret(access.secret, env);
      const refreshCiphertext = refresh ? encryptTaskHubSecret(refresh.secret, env) : null;
      // Re-read with the current key before committing the row.
      decryptTaskHubSecret(accessCiphertext, env);
      if (refreshCiphertext) decryptTaskHubSecret(refreshCiphertext, env);
      await tx
        .prepare(
          'UPDATE taskhub_connections SET access_token_ciphertext = ?, refresh_token_ciphertext = ?, updated_at = ? WHERE id = ?',
        )
        .run(accessCiphertext, refreshCiphertext, new Date().toISOString(), row.id);
      updated += 1;
    }
    const result = { scanned: rows.length, updated };
    if (beforeCommit) await beforeCommit(tx, result);
    return result;
  });
}
