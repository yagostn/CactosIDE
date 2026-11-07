import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptTaskHubSecretWithMetadata,
  encryptTaskHubSecret,
  reencryptTaskHubConnections,
} from './taskhub-crypto.mjs';

const current = '11'.repeat(32);
const old = '22'.repeat(32);

test('cifra em formato versionado e descriptografa com a chave atual', () => {
  const ciphertext = encryptTaskHubSecret('token-atual', {
    CACTOS_TASKHUB_TOKEN_KEY: current,
  });
  const payload = JSON.parse(ciphertext);
  assert.equal(payload.version, 2);
  assert.equal(payload.keyVersion, 'current');
  assert.deepEqual(
    decryptTaskHubSecretWithMetadata(ciphertext, {
      CACTOS_TASKHUB_TOKEN_KEY: current,
      CACTOS_TASKHUB_TOKEN_KEY_OLD: old,
    }),
    { secret: 'token-atual', keyVersion: 'current', needsReencryption: false },
  );
});

test('aceita payload legado com a chave antiga e marca para recriptografia', () => {
  const legacy = JSON.stringify(
    JSON.parse(
      encryptTaskHubSecret('token-legado', {
        CACTOS_TASKHUB_TOKEN_KEY: old,
      }),
    ),
  );
  const payload = JSON.parse(legacy);
  delete payload.version;
  delete payload.keyVersion;
  const legacyCiphertext = JSON.stringify(payload);
  const result = decryptTaskHubSecretWithMetadata(legacyCiphertext, {
    CACTOS_TASKHUB_TOKEN_KEY: current,
    CACTOS_TASKHUB_TOKEN_KEY_OLD: old,
  });
  assert.equal(result.secret, 'token-legado');
  assert.equal(result.keyVersion, 'old');
  assert.equal(result.needsReencryption, true);
});

test('recriptografa conexões em transação sem expor segredos', async () => {
  const legacy = JSON.parse(
    encryptTaskHubSecret('access', { CACTOS_TASKHUB_TOKEN_KEY: old }),
  );
  const refresh = JSON.parse(
    encryptTaskHubSecret('refresh', { CACTOS_TASKHUB_TOKEN_KEY: old }),
  );
  delete legacy.version;
  delete legacy.keyVersion;
  delete refresh.version;
  delete refresh.keyVersion;
  const rows = [
    {
      id: 'connection-1',
      access_token_ciphertext: JSON.stringify(legacy),
      refresh_token_ciphertext: JSON.stringify(refresh),
    },
  ];
  const updates = [];
  const tx = {
    prepare(sql) {
      if (sql.startsWith('SELECT')) return { all: async () => rows };
      return {
        run: async (...values) => {
          updates.push(values);
          return { changes: 1 };
        },
      };
    },
  };
  const db = {
    transaction: async (work) => work(tx),
  };
  const result = await reencryptTaskHubConnections(db, {
    CACTOS_TASKHUB_TOKEN_KEY: current,
    CACTOS_TASKHUB_TOKEN_KEY_OLD: old,
  });
  assert.deepEqual(result, { scanned: 1, updated: 1 });
  assert.equal(updates.length, 1);
  assert.equal(decryptTaskHubSecretWithMetadata(updates[0][0], { CACTOS_TASKHUB_TOKEN_KEY: current }).secret, 'access');
  assert.equal(
    decryptTaskHubSecretWithMetadata(updates[0][1], { CACTOS_TASKHUB_TOKEN_KEY: current }).secret,
    'refresh',
  );
});
