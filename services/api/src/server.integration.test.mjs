import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  createHash,
  createHmac,
  createSign,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  scryptSync,
} from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createServer as createTcpServer } from 'node:net';
import { openDatabase, toPostgresSql } from './db.mjs';

/**
 * A mesma suíte roda em dois bancos: SQLite (padrão) e Postgres de verdade
 * (`CACTOS_TEST_BACKEND=postgres`, via PGlite). Os testes só mudam de comportamento onde o
 * produto muda (migração manual do MFA no SQLite; esquema criado na subida no Postgres).
 */
const backend = process.env.CACTOS_TEST_BACKEND === 'postgres' ? 'postgres' : 'sqlite';
const isPostgres = backend === 'postgres';
const openDatabases = [];

async function freePort() {
  const server = createTcpServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/** Acesso direto ao banco do servidor de teste, com a mesma forma assíncrona nos dois bancos. */
async function testDb(api) {
  if (!isPostgres)
    return openDatabase({ CACTOS_API_DATABASE: join(api.temporaryDirectory, 'cactos.sqlite3') });
  const query = async (sql, params = []) => api.pglite.query(toPostgresSql(sql), params);
  return {
    dialect: 'postgres',
    prepare: (sql) => ({
      get: async (...params) => (await query(sql, params)).rows[0],
      all: async (...params) => (await query(sql, params)).rows,
      run: async (...params) => ({ changes: (await query(sql, params)).affectedRows ?? 0 }),
    }),
    exec: async (sql) => api.pglite.exec(sql),
    close: async () => undefined,
  };
}

test.after(async () => {
  for (const entry of openDatabases.splice(0)) {
    await entry.socket.stop().catch(() => undefined);
    await entry.pglite.close().catch(() => undefined);
  }
});

const apiDirectory = join(import.meta.dirname, '..');
let nextTestPort = 20_000 + (process.pid % 10_000);

async function startApi(
  allowedOrigins = 'http://localhost:5173',
  extraEnv = {},
  applyMigrations = true,
  reuse = null,
) {
  const temporaryDirectory =
    reuse?.temporaryDirectory ?? (await mkdtemp(join(tmpdir(), 'cactos-api-test-')));
  const port = nextTestPort++;
  const databaseEnv = reuse?.databaseEnv ?? {};
  let pglite = reuse?.pglite ?? null;
  if (isPostgres && !reuse) {
    pglite = await PGlite.create();
    const databasePort = await freePort();
    const socket = new PGLiteSocketServer({ db: pglite, port: databasePort, host: '127.0.0.1' });
    await socket.start();
    openDatabases.push({ socket, pglite });
    databaseEnv.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${databasePort}/postgres`;
    databaseEnv.CACTOS_DB_POOL_MAX = '1';
  }
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: apiDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      CACTOS_API_HOST: '127.0.0.1',
      CACTOS_API_PORT: String(port),
      CACTOS_API_DATABASE: join(temporaryDirectory, 'cactos.sqlite3'),
      ...databaseEnv,
      CACTOS_ALLOWED_ORIGINS: allowedOrigins,
      CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test',
      CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'admin-password-123',
      CACTOS_ADMIN_MFA_REQUIRED: 'false',
      CACTOS_EMAIL_WEBHOOK_URL: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  // Em runners com muitos arquivos Node testando em paralelo, o processo pode
  // levar mais de 1s para abrir o socket. Evita falsos negativos por carga do
  // runner, mas continua falhando fechado se a API não ficar pronta em 10s.
  for (let attempt = 0; attempt < 500; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        if (applyMigrations && !isPostgres) {
          const database = await openDatabase({
            CACTOS_API_DATABASE: join(temporaryDirectory, 'cactos.sqlite3'),
          });
          await database.exec(
            await readFile(join(apiDirectory, 'migrations/001_admin_mfa_individual.sql'), 'utf8'),
          );
          await database.close();
        }
        return {
          child,
          baseUrl,
          temporaryDirectory,
          pglite,
          databaseEnv,
          output: () => output,
          /** Reinicia o processo da API mantendo o mesmo banco (simula reinício/deploy no Heroku). */
          async restart(nextOrigins = allowedOrigins, nextEnv = {}) {
            child.kill();
            await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 3000))]);
            return startApi(nextOrigins, nextEnv, false, {
              temporaryDirectory,
              databaseEnv,
              pglite,
            });
          },
        };
      }
    } catch {
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  child.kill();
  throw new Error(`API não iniciou em até 10s (exit=${child.exitCode}): ${output}`);
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

function decodeBase32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of value) bits += alphabet.indexOf(character).toString(2).padStart(5, '0');
  const bytes = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8)
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  return Buffer.from(bytes);
}

function totpFor(secret, at = Date.now()) {
  const counter = BigInt(Math.floor(at / 30_000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(value % 1_000_000).padStart(6, '0');
}

async function loginAdmin(baseUrl, email, password) {
  return readResponse(
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'tauri://localhost',
        'x-cactos-client': 'desktop',
      },
      body: JSON.stringify({ email, password }),
    }),
  );
}

test('API mantém autenticação, heartbeat e saúde sem dados privados', async (t) => {
  const api = await startApi('http://localhost:5173', {
    CACTOS_GITHUB_CLIENT_ID: 'identity-github-client-test',
    CACTOS_GITHUB_CLIENT_SECRET: 'identity-github-secret-test',
    CACTOS_GITHUB_REDIRECT_URI: 'http://127.0.0.1:19001/api/auth/oauth/callback/github',
    CACTOS_TASKHUB_TOKEN_KEY: 'a'.repeat(64),
    CACTOS_TRELLO_CLIENT_ID: 'trello-client-test',
    CACTOS_TRELLO_CLIENT_SECRET: 'trello-secret-test',
    CACTOS_TRELLO_REDIRECT_URI: 'http://127.0.0.1:19001/api/taskhub/oauth/callback/trello',
    CACTOS_TASKHUB_LINEAR_CLIENT_ID: 'linear-client-test',
    CACTOS_TASKHUB_LINEAR_CLIENT_SECRET: 'linear-secret-test',
    CACTOS_TASKHUB_LINEAR_REDIRECT_URI: 'http://127.0.0.1:19001/api/taskhub/oauth/callback/linear',
    CACTOS_TASKHUB_JIRA_CLIENT_ID: 'jira-client-test',
    CACTOS_TASKHUB_JIRA_CLIENT_SECRET: 'jira-secret-test',
    CACTOS_TASKHUB_JIRA_REDIRECT_URI: 'http://127.0.0.1:19001/api/taskhub/oauth/callback/jira',
    CACTOS_TASKHUB_JIRA_WRITE_ENABLED: 'true',
  });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const health = await readResponse(await fetch(`${api.baseUrl}/api/health`));
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const unauthorizedHeartbeat = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/heartbeat`, { method: 'POST', body: '{}' }),
  );
  assert.equal(unauthorizedHeartbeat.status, 401);

  const legalVersions = await readResponse(await fetch(`${api.baseUrl}/api/legal/versions`));
  const recoveryEmail = `recovery-${process.pid}@example.test`;
  const incompleteConsent = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({
        name: 'Incomplete Consent',
        email: `incomplete-${process.pid}@example.test`,
        password: 'recovery-password-123',
        termsAccepted: true,
        privacyAccepted: false,
        ...legalVersions.body,
      }),
    }),
  );
  assert.equal(incompleteConsent.status, 400);
  assert.equal(incompleteConsent.body.error, 'consent_required');
  const registration = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:5173',
        'x-cactos-client': 'desktop',
      },
      body: JSON.stringify({
        name: 'Recovery User',
        email: recoveryEmail,
        password: 'recovery-password-123',
        termsAccepted: true,
        privacyAccepted: true,
        ...legalVersions.body,
      }),
    }),
  );
  assert.equal(registration.status, 201);
  assert.equal(registration.body.verificationRequired, true);
  const resend = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/verification/resend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: recoveryEmail }),
    }),
  );
  assert.equal(resend.status, 202);
  const resetRequest = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: recoveryEmail }),
    }),
  );
  assert.equal(resetRequest.status, 200);
  assert.equal(resetRequest.body.accepted, true);

  const login = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'tauri://localhost',
        'x-cactos-client': 'desktop',
      },
      body: JSON.stringify({ email: 'admin@example.test', password: 'admin-password-123' }),
    }),
  );
  assert.equal(login.status, 200);
  assert.ok(login.body.sessionToken);
  const authHeaders = {
    authorization: `Bearer ${login.body.sessionToken}`,
    'content-type': 'application/json',
  };

  const githubIdentityOAuth = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/oauth`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'github' }),
    }),
  );
  assert.equal(githubIdentityOAuth.status, 200);
  // O início passa pela origem da landing/proxy, que prende o fluxo ao navegador
  // antes de redirecionar ao provedor.
  const githubIdentityStartUrl = new URL(githubIdentityOAuth.body.authorizationUrl);
  assert.equal(githubIdentityStartUrl.origin, 'http://localhost:5173');
  const githubStart = await fetch(
    `${api.baseUrl}${githubIdentityStartUrl.pathname}${githubIdentityStartUrl.search}`,
    { redirect: 'manual' },
  );
  assert.equal(githubStart.status, 302);
  assert.match(githubStart.headers.getSetCookie().join(';'), /cactos_oauth_binding=.*HttpOnly/);
  const githubIdentityUrl = new URL(githubStart.headers.get('location'));
  assert.equal(githubIdentityUrl.origin, 'https://github.com');
  assert.match(githubIdentityUrl.searchParams.get('scope') ?? '', /(?:^|\s)user:email(?:\s|$)/);

  const providers = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/providers`, { headers: authHeaders }),
  );
  assert.equal(providers.status, 200);
  assert.equal(
    providers.body.providers.find((provider) => provider.provider === 'trello')?.configured,
    true,
  );
  const trelloAuth = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'trello' }),
    }),
  );
  assert.equal(trelloAuth.status, 200);
  const trelloAuthUrl = new URL(trelloAuth.body.authorizationUrl);
  assert.equal(trelloAuthUrl.origin, 'https://auth.atlassian.com');
  assert.equal(
    trelloAuthUrl.searchParams.get('scope'),
    'read:board:trello read:member:trello offline_access',
  );
  assert.equal(trelloAuthUrl.searchParams.get('code_challenge_method'), 'S256');

  const linearProvider = providers.body.providers.find(
    (provider) => provider.provider === 'linear',
  );
  assert.equal(linearProvider?.configured, true);
  const linearAuth = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'linear' }),
    }),
  );
  assert.equal(linearAuth.status, 200);
  const linearAuthUrl = new URL(linearAuth.body.authorizationUrl);
  assert.equal(linearAuthUrl.origin, 'https://linear.app');
  assert.equal(linearAuthUrl.pathname, '/oauth/authorize');
  assert.equal(linearAuthUrl.searchParams.get('scope'), 'read');
  assert.equal(linearAuthUrl.searchParams.get('code_challenge_method'), 'S256');

  const jiraProvider = providers.body.providers.find((provider) => provider.provider === 'jira');
  assert.equal(jiraProvider?.configured, true);
  assert.equal(jiraProvider?.writeAuthorizationAvailable, true);
  const jiraAuth = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'jira' }),
    }),
  );
  assert.equal(jiraAuth.status, 200);
  const jiraAuthUrl = new URL(jiraAuth.body.authorizationUrl);
  assert.equal(jiraAuthUrl.origin, 'https://auth.atlassian.com');
  assert.equal(jiraAuthUrl.searchParams.get('audience'), 'api.atlassian.com');
  assert.equal(jiraAuthUrl.searchParams.get('scope'), 'read:me read:jira-work offline_access');
  assert.equal(
    jiraAuthUrl.searchParams.get('redirect_uri'),
    'http://127.0.0.1:19001/api/taskhub/oauth/callback/jira',
  );
  assert.equal(jiraAuthUrl.searchParams.get('client_secret'), null);
  const jiraWriteAuth = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'jira', writeAccess: true }),
    }),
  );
  assert.equal(jiraWriteAuth.status, 200);
  const jiraWriteAuthUrl = new URL(jiraWriteAuth.body.authorizationUrl);
  assert.equal(
    jiraWriteAuthUrl.searchParams.get('scope'),
    'read:me read:jira-work write:jira-work offline_access',
  );
  const stateDatabase = await testDb(api);
  assert.ok(
    await stateDatabase
      .prepare("SELECT state_hash FROM taskhub_oauth_states WHERE provider = 'jira_write'")
      .get(),
  );
  const adminUserId = (
    await stateDatabase.prepare("SELECT id FROM users WHERE email = 'admin@example.test'").get()
  ).id;
  const insertJiraConnection = stateDatabase.prepare(
    'INSERT INTO taskhub_connections (id, user_id, provider, label, external_account_id, scopes_json, access_token_ciphertext, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const timestamp = new Date().toISOString();
  await insertJiraConnection.run(
    'jira-read-only',
    adminUserId,
    'jira',
    'Jira read-only test',
    null,
    JSON.stringify(['read:jira-work']),
    'ciphertext-not-used-by-scope-rejection',
    'connected',
    timestamp,
    timestamp,
  );
  await insertJiraConnection.run(
    'jira-write-only',
    adminUserId,
    'jira',
    'Jira write-only test',
    null,
    JSON.stringify(['write:jira-work']),
    'ciphertext-not-used-by-scope-rejection',
    'connected',
    timestamp,
    timestamp,
  );
  await stateDatabase.close();

  const readOnlyWrite = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        provider: 'jira',
        action: 'status',
        connectionId: 'jira-read-only',
        externalId: 'CACTOS-42',
        containerId: `project|${'01234567-89ab-cdef-0123-456789abcdef'}|17|CACTOS`,
        transitionId: '31',
      }),
    }),
  );
  assert.equal(readOnlyWrite.status, 403);
  assert.equal(readOnlyWrite.body.error, 'taskhub_write_scope_missing');
  const writeWithoutRead = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        provider: 'jira',
        action: 'status',
        connectionId: 'jira-write-only',
        externalId: 'CACTOS-42',
        containerId: `project|${'01234567-89ab-cdef-0123-456789abcdef'}|17|CACTOS`,
        transitionId: '31',
      }),
    }),
  );
  assert.equal(writeWithoutRead.status, 403);
  assert.equal(writeWithoutRead.body.error, 'taskhub_action_403');
  const jiraComment = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        provider: 'jira',
        action: 'comment',
        connectionId: 'jira-read-only',
        externalId: 'CACTOS-42',
      }),
    }),
  );
  assert.equal(jiraComment.status, 400);
  assert.equal(jiraComment.body.error, 'jira_action_not_supported');

  const heartbeat = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    }),
  );
  assert.equal(heartbeat.status, 200);
  assert.equal(heartbeat.body.acknowledged, true);

  const event = await readResponse(
    await fetch(`${api.baseUrl}/api/events`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        eventType: 'health.api',
        source: 'integration-test',
        platform: 'macos',
        version: '0.1.0',
        metadata: { durationMs: 12, endpoint: '/api/health', prompt: 'não deve ser armazenado' },
      }),
    }),
  );
  assert.equal(event.status, 202);

  const rejectedEvent = await readResponse(
    await fetch(`${api.baseUrl}/api/events`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        eventType: 'terminal.output',
        metadata: { output: 'conteúdo privado' },
      }),
    }),
  );
  assert.equal(rejectedEvent.status, 400);
  assert.equal(rejectedEvent.body.error, 'invalid_event_type');

  const adminHealth = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/health`, { headers: authHeaders }),
  );
  assert.equal(adminHealth.status, 200);
  assert.equal(adminHealth.body.services[0].source, 'integration-test');
  assert.equal(adminHealth.body.services[0].averageDurationMs, 12);

  const filteredHealth = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/health?periodDays=1&platform=macos&version=0.1.0`, {
      headers: authHeaders,
    }),
  );
  assert.equal(filteredHealth.status, 200);
  assert.deepEqual(filteredHealth.body.filters, {
    periodDays: 1,
    platform: 'macos',
    version: '0.1.0',
  });
  assert.equal(filteredHealth.body.services[0].source, 'integration-test');

  const filteredMetrics = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics?periodDays=7&platform=macos&version=0.1.0`, {
      headers: authHeaders,
    }),
  );
  assert.equal(filteredMetrics.status, 200);
  assert.deepEqual(filteredMetrics.body.filters, {
    periodDays: 7,
    platform: 'macos',
    version: '0.1.0',
  });

  const searchedUsers = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/users?q=admin%40example.test&page=1&pageSize=10`, { headers: authHeaders }),
  );
  assert.equal(searchedUsers.status, 200);
  assert.equal(searchedUsers.body.query, 'admin@example.test');
  assert.equal(searchedUsers.body.users.length, 1);
  assert.equal(searchedUsers.body.page, 1);
  assert.equal(searchedUsers.body.pageSize, 10);
  assert.equal(searchedUsers.body.total, 1);
  assert.equal(searchedUsers.body.totalPages, 1);

  const invalidDraft = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/release-drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        version: 'invalid',
        artifacts: [
          {
            platform: 'macos',
            arch: 'arm64',
            kind: 'dmg',
            url: 'https://downloads.example.test/cactos.dmg',
            sha256: 'a'.repeat(64),
          },
        ],
      }),
    }),
  );
  assert.equal(invalidDraft.status, 400);

  const releaseDraft = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/release-drafts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        version: '1.2.3',
        changelog: 'Correções de estabilidade.',
        announcement: 'Atualização disponível.',
        artifacts: [
          {
            platform: 'macos',
            arch: 'arm64',
            kind: 'dmg',
            url: 'https://downloads.example.test/cactos.dmg',
            sha256: 'a'.repeat(64),
            size: 42,
          },
        ],
      }),
    }),
  );
  assert.equal(releaseDraft.status, 200);
  assert.equal(releaseDraft.body.draft.version, '1.2.3');
  assert.equal(releaseDraft.body.publication.enabled, false);

  const releaseState = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/releases`, { headers: authHeaders }),
  );
  assert.equal(releaseState.status, 200);
  assert.equal(releaseState.body.draft.changelog, 'Correções de estabilidade.');
  assert.equal(releaseState.body.publication.enabled, false);
});

test('heartbeat renova sessão web por inatividade, atualiza cookie e respeita limite absoluto', async (t) => {
  const api = await startApi();
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const login = await fetch(`${api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
    body: JSON.stringify({ email: 'admin@example.test', password: 'admin-password-123' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
  assert.match(cookie ?? '', /^cactos_session=/);

  const database = await testDb(api);
  const sessionId = (
    await database.prepare('SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1').get()
  ).id;
  const now = Date.now();
  const priorExpiry = new Date(now + 86_400_000).toISOString();
  await database.prepare('UPDATE sessions SET expires_at=? WHERE id=?').run(priorExpiry, sessionId);

  const renewed = await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:5173' },
    body: '{}',
  });
  assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get('set-cookie') ?? '', /HttpOnly/);
  assert.match(renewed.headers.get('set-cookie') ?? '', /Max-Age=2[0-9]{6}/);
  const renewedExpiry = (
    await database.prepare('SELECT expires_at FROM sessions WHERE id=?').get(sessionId)
  ).expires_at;
  assert.ok(Date.parse(renewedExpiry) > Date.parse(priorExpiry) + 20 * 86_400_000);

  const createdAt = new Date(Date.now() - 89 * 86_400_000).toISOString();
  await database
    .prepare('UPDATE sessions SET created_at=?, expires_at=? WHERE id=?')
    .run(createdAt, new Date(Date.now() + 86_400_000).toISOString(), sessionId);
  const capped = await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:5173' },
    body: '{}',
  });
  assert.equal(capped.status, 200);
  const absoluteLimit = Date.parse(createdAt) + 90 * 86_400_000;
  const cappedExpiry = Date.parse(
    (await database.prepare('SELECT expires_at FROM sessions WHERE id=?').get(sessionId))
      .expires_at,
  );
  assert.ok(cappedExpiry <= absoluteLimit);
  assert.ok(cappedExpiry > absoluteLimit - 2_000);

  await database
    .prepare('UPDATE sessions SET created_at=? WHERE id=?')
    .run(new Date(Date.now() - 91 * 86_400_000).toISOString(), sessionId);
  const beyondAbsoluteLimit = await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:5173' },
    body: '{}',
  });
  assert.equal(beyondAbsoluteLimit.status, 401);
  await database.close();
});

test('token Bearer desktop tem precedência sobre cookie antigo no WebView', async (t) => {
  const api = await startApi();
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const firstResponse = await fetch(`${api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'tauri://localhost',
      'x-cactos-client': 'desktop',
    },
    body: JSON.stringify({ email: 'admin@example.test', password: 'admin-password-123' }),
  });
  const first = await firstResponse.json();
  const staleCookie = firstResponse.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(first.sessionToken);
  assert.ok(staleCookie);

  const second = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  assert.ok(second.body.sessionToken);
  const revokeFirst = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${first.sessionToken}` },
      body: '{}',
    }),
  );
  assert.equal(revokeFirst.status, 200);

  const current = await readResponse(
    await fetch(`${api.baseUrl}/api/auth/me`, {
      headers: {
        authorization: `Bearer ${second.body.sessionToken}`,
        cookie: staleCookie,
      },
    }),
  );
  assert.equal(current.status, 200);
  assert.equal(current.body.user.email, 'admin@example.test');
});

test.skip('MFA administrativo é individual, cifrado, recuperável uma vez e protegido contra brute force (recurso removido por decisão de produto)', async (t) => {
  const api = await startApi('http://localhost:5173', {
    CACTOS_ADMIN_MFA_REQUIRED: 'true',
    CACTOS_ADMIN_MFA_ENCRYPTION_KEY: 'a'.repeat(64),
  });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const database = await testDb(api);
  const secondAdminPassword = 'another-admin-password-123';
  const secondAdminSalt = randomBytes(16).toString('hex');
  const secondAdminHash = `scrypt$${secondAdminSalt}$${scryptSync(secondAdminPassword, secondAdminSalt, 64).toString('hex')}`;
  await database
    .prepare(
      "INSERT INTO users (id, name, email, password_hash, role, email_verified, created_at) VALUES (?, ?, ?, ?, 'admin', 1, ?)",
    )
    .run(
      randomUUID(),
      'Second Admin',
      'second-admin@example.test',
      secondAdminHash,
      new Date().toISOString(),
    );
  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  assert.equal(login.status, 200);
  const firstHeaders = {
    authorization: `Bearer ${login.body.sessionToken}`,
  };
  const status = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/status`, { headers: firstHeaders }),
  );
  assert.equal(status.status, 200);
  assert.equal(status.body.enabled, false);
  const gated = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, { headers: firstHeaders }),
  );
  assert.equal(gated.status, 403);
  assert.equal(gated.body.error, 'admin_mfa_enrollment_required');
  const missingPassword = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/enroll`, {
      method: 'POST',
      headers: { ...firstHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    }),
  );
  assert.equal(missingPassword.status, 401);
  const enrollmentResponse = await fetch(`${api.baseUrl}/api/admin/mfa/enroll`, {
    method: 'POST',
    headers: { ...firstHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'admin-password-123' }),
  });
  assert.equal(enrollmentResponse.headers.get('cache-control'), 'no-store');
  const enrollment = await readResponse(enrollmentResponse);
  assert.equal(enrollment.status, 200);
  assert.match(enrollment.body.otpauthUrl, /^otpauth:\/\/totp\//);
  const invalidConfirmation = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/confirm`, {
      method: 'POST',
      headers: { ...firstHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ code: '000000' }),
    }),
  );
  assert.equal(invalidConfirmation.status, 401);
  const enrollmentCode = totpFor(enrollment.body.secret);
  const confirmation = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/confirm`, {
      method: 'POST',
      headers: { ...firstHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ code: enrollmentCode }),
    }),
  );
  assert.equal(confirmation.status, 200);
  assert.equal(confirmation.body.enabled, true);
  assert.equal(confirmation.body.recoveryCodes.length, 10);
  assert.equal(enrollment.body.secret.length, 32);
  const firstFactor = (
    await database
      .prepare(
        'SELECT secret_ciphertext FROM admin_mfa_factors WHERE user_id=(SELECT id FROM users WHERE email=?)',
      )
      .get('admin@example.test')
  ).secret_ciphertext;
  assert.equal(
    firstFactor.includes(enrollment.body.secret),
    false,
    'o segredo não deve ser armazenado em texto puro',
  );
  const firstMetrics = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, { headers: firstHeaders }),
  );
  assert.equal(firstMetrics.status, 200, 'a confirmação eleva apenas esta sessão administrativa');
  const disableBlocked = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/disable`, {
      method: 'POST',
      headers: { ...firstHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'admin-password-123' }),
    }),
  );
  assert.equal(
    disableBlocked.status,
    409,
    'a política obrigatória impede desativar MFA em produção',
  );

  const secondLogin = await loginAdmin(
    api.baseUrl,
    'second-admin@example.test',
    secondAdminPassword,
  );
  assert.equal(secondLogin.status, 200);
  const secondHeaders = { authorization: `Bearer ${secondLogin.body.sessionToken}` };
  const secondStatus = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/status`, { headers: secondHeaders }),
  );
  assert.equal(secondStatus.status, 200);
  assert.equal(
    secondStatus.body.enabled,
    false,
    'segredo MFA não é compartilhado com outro administrador',
  );
  const secondEnrollment = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/enroll`, {
      method: 'POST',
      headers: { ...secondHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ password: secondAdminPassword }),
    }),
  );
  assert.equal(secondEnrollment.status, 200);
  assert.notEqual(secondEnrollment.body.secret, enrollment.body.secret);
  const secondConfirmation = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/mfa/confirm`, {
      method: 'POST',
      headers: { ...secondHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ code: totpFor(secondEnrollment.body.secret) }),
    }),
  );
  assert.equal(secondConfirmation.status, 200);

  await database
    .prepare(
      'UPDATE admin_mfa_sessions SET verified_until=? WHERE session_id=(SELECT id FROM sessions WHERE token_hash=(SELECT token_hash FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=?)))',
    )
    .run(new Date(Date.now() - 60_000).toISOString(), 'admin@example.test');
  const replayedTotp = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, {
      headers: { ...firstHeaders, 'x-cactos-admin-otp': enrollmentCode },
    }),
  );
  assert.equal(
    replayedTotp.status,
    401,
    'um TOTP já consumido não pode reabrir uma sessão elevada',
  );
  const recovery = confirmation.body.recoveryCodes[0];
  const recoveryHeaders = { ...firstHeaders, 'x-cactos-admin-otp': recovery };
  const recoveryAccess = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, { headers: recoveryHeaders }),
  );
  assert.equal(recoveryAccess.status, 200);
  await database
    .prepare(
      'UPDATE admin_mfa_sessions SET verified_until=? WHERE user_id=(SELECT id FROM users WHERE email=?)',
    )
    .run(new Date(Date.now() - 60_000).toISOString(), 'admin@example.test');
  const reusedRecovery = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, { headers: recoveryHeaders }),
  );
  assert.equal(reusedRecovery.status, 401, 'código de recuperação só pode ser utilizado uma vez');
  await database.prepare('DELETE FROM admin_mfa_attempts').run();
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await readResponse(
      await fetch(`${api.baseUrl}/api/admin/metrics`, {
        headers: { ...firstHeaders, 'x-cactos-admin-otp': '000000' },
      }),
    );
    assert.equal(response.status, 401);
    assert.equal(response.body.error, 'admin_mfa_required');
  }
  const locked = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, {
      headers: { ...firstHeaders, 'x-cactos-admin-otp': '000000' },
    }),
  );
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error, 'admin_mfa_rate_limited');
  const stillLocked = await fetch(`${api.baseUrl}/api/admin/metrics`, {
    headers: { ...firstHeaders, 'x-cactos-admin-otp': '000000' },
  });
  assert.equal(stillLocked.status, 429);
  await database.close();
});

test.skip('produção exige chave de cifragem MFA mesmo com flag desligada e ignora o antigo segredo global (recurso removido por decisão de produto)', async (t) => {
  const api = await startApi('http://localhost:5173', {
    NODE_ENV: 'production',
    CACTOS_ADMIN_MFA_REQUIRED: 'false',
    CACTOS_ADMIN_TOTP_SECRET: 'JBSWY3DPEHPK3PXP',
    CACTOS_ADMIN_MFA_ENCRYPTION_KEY: '',
  });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  assert.equal(login.status, 200);
  const response = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, {
      headers: { authorization: `Bearer ${login.body.sessionToken}` },
    }),
  );
  assert.equal(response.status, 503);
  assert.equal(response.body.error, 'admin_mfa_key_unavailable');
});

test.skip(
  'MFA individual falha fechado sem aplicar migração automaticamente (recurso removido por decisão de produto)',
  { skip: isPostgres && 'no Postgres o esquema do MFA é criado na subida' },
  async (t) => {
    const api = await startApi(
      'http://localhost:5173',
      {
        NODE_ENV: 'production',
        CACTOS_ADMIN_MFA_ENCRYPTION_KEY: 'b'.repeat(64),
      },
      false,
    );
    t.after(async () => {
      api.child.kill();
      await Promise.race([
        once(api.child, 'exit'),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]);
      await rm(api.temporaryDirectory, { recursive: true, force: true });
    });
    const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
    assert.equal(login.status, 200);
    const response = await readResponse(
      await fetch(`${api.baseUrl}/api/admin/metrics`, {
        headers: { authorization: `Bearer ${login.body.sessionToken}` },
      }),
    );
    assert.equal(response.status, 503);
    assert.equal(response.body.error, 'admin_mfa_migration_required');
    const database = await testDb(api);
    const factorTable = await database
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admin_mfa_factors'")
      .get();
    assert.equal(factorTable, undefined, 'o serviço não deve executar a migração no startup');
    await database.close();
  },
);

test('gateway de download usa grant atômico, streaming e extensão correta', async (t) => {
  const manifestDirectory = await mkdtemp(join(tmpdir(), 'cactos-download-manifest-'));
  const manifestPath = join(manifestDirectory, 'releases.json');
  const artifactBytes = Buffer.alloc(2 * 1024 * 1024, 0x43);
  let upstreamRequests = 0;
  const artifactServer = createServer((_request, response) => {
    upstreamRequests += 1;
    response.setHeader('content-type', 'application/octet-stream');
    response.write(artifactBytes.subarray(0, 1024 * 1024));
    setTimeout(() => response.end(artifactBytes.subarray(1024 * 1024)), 10);
  });
  artifactServer.listen(0, '127.0.0.1');
  await once(artifactServer, 'listening');
  const address = artifactServer.address();
  assert.ok(address && typeof address === 'object');
  await writeFile(
    manifestPath,
    JSON.stringify({
      version: '1.2.3',
      artifacts: [
        {
          platform: 'macos',
          arch: 'arm64',
          kind: 'dmg',
          url: `http://127.0.0.1:${address.port}/cactos-test.dmg`,
          sha256: 'a'.repeat(64),
          size: artifactBytes.length,
        },
      ],
    }),
  );
  const api = await startApi('http://localhost:5173', {
    CACTOS_RELEASE_MANIFEST: manifestPath,
  });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
    await rm(manifestDirectory, { recursive: true, force: true });
    await new Promise((resolve) => artifactServer.close(resolve));
  });

  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  assert.equal(login.status, 200);
  const authHeaders = {
    authorization: `Bearer ${login.body.sessionToken}`,
    'content-type': 'application/json',
  };
  const grant = await readResponse(
    await fetch(`${api.baseUrl}/api/downloads/grant`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ platform: 'macos', arch: 'arm64', version: '1.2.3' }),
    }),
  );
  assert.equal(grant.status, 200);
  const artifactUrl = `${api.baseUrl}${grant.body.downloadUrl}`;
  const [first, concurrent] = await Promise.all([fetch(artifactUrl), fetch(artifactUrl)]);
  const successful = first.status === 200 ? first : concurrent;
  const rejected = first.status === 401 ? first : concurrent;
  assert.equal(successful.status, 200);
  assert.equal(rejected.status, 401);
  assert.equal(upstreamRequests, 1);
  assert.equal(successful.headers.get('cache-control'), 'no-store');
  assert.match(successful.headers.get('content-disposition') ?? '', /\.dmg"$/);
  assert.deepEqual(Buffer.from(await successful.arrayBuffer()), artifactBytes);
});

test('endpoint público do updater serve somente manifesto validado', async (t) => {
  const manifestDirectory = await mkdtemp(join(tmpdir(), 'cactos-updater-manifest-'));
  const manifestPath = join(manifestDirectory, 'updater.json');
  await writeFile(
    manifestPath,
    JSON.stringify({
      version: '1.2.3',
      platforms: {
        'darwin-aarch64': {
          url: 'https://downloads.example.test/cactos.app.tar.gz',
          signature: 'signature-content-1234',
        },
      },
    }),
  );
  const api = await startApi('http://localhost:5173', {
    NODE_ENV: 'production',
    CACTOS_UPDATER_MANIFEST: manifestPath,
  });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
    await rm(manifestDirectory, { recursive: true, force: true });
  });
  const response = await readResponse(await fetch(`${api.baseUrl}/api/updates`));
  assert.equal(response.status, 200);
  assert.equal(response.body.platforms['darwin-aarch64'].signature, 'signature-content-1234');
});

test('canais Beta e Produção falham fechado quando não há release completa', async (t) => {
  const api = await startApi('http://localhost:5173', { CACTOS_PUBLIC_RELEASE_REPO: '' });
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  for (const channel of ['beta', 'production']) {
    const response = await readResponse(await fetch(`${api.baseUrl}/api/updates/${channel}`));
    assert.equal(response.status, 404);
    assert.equal(response.body.error, 'updater_manifest_unavailable');
  }
});

test('CORS não ecoa wildcard com credenciais de sessão', async (t) => {
  const api = await startApi('*');
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const response = await fetch(`${api.baseUrl}/api/health`, {
    headers: { origin: 'https://origem-nao-configurada.example' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(response.headers.get('access-control-allow-credentials'), null);
});

test('API retorna 429 com Retry-After quando o limite HTTP real é excedido', async (t) => {
  const api = await startApi();
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  let limitedResponse;
  for (let attempt = 0; attempt < 130; attempt += 1) {
    const response = await fetch(`${api.baseUrl}/api/health`);
    if (response.status === 429) {
      limitedResponse = response;
      break;
    }
    await response.arrayBuffer();
  }

  assert.ok(limitedResponse, 'o servidor deve limitar as requisições além do bucket');
  assert.deepEqual(await limitedResponse.json(), {
    error: 'rate_limited',
    message: 'Muitas solicitações. Tente novamente em instantes.',
  });
  const retryAfter = Number(limitedResponse.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60);
});

test('login limita tentativas por origem/e-mail e mantém resposta genérica para conta inexistente', async (t) => {
  const api = await startApi();
  t.after(async () => {
    api.child.kill();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  const attemptLogin = async (email, password) =>
    readResponse(
      await fetch(`${api.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }),
    );

  const existingInvalid = await attemptLogin('admin@example.test', 'wrong-password');
  const missingUser = await attemptLogin('missing@example.test', 'wrong-password');
  assert.equal(existingInvalid.status, 401);
  assert.deepEqual(missingUser, existingInvalid);

  for (let attempt = 0; attempt < 9; attempt += 1) {
    const response = await attemptLogin('admin@example.test', 'wrong-password');
    assert.equal(response.status, 401);
  }
  const blocked = await attemptLogin('admin@example.test', 'admin-password-123');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'login_rate_limited');
  const retryAfter = Number(
    (
      await fetch(`${api.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.test', password: 'admin-password-123' }),
      })
    ).headers.get('retry-after'),
  );
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 900);

  const overlongPassword = await attemptLogin('other@example.test', 'x'.repeat(10_000));
  assert.deepEqual(overlongPassword, existingInvalid);
});

test('OAuth do GitHub no Task Hub: PKCE, state, resultado real, recusa, cancelamento e isolamento', async (t) => {
  const exchanges = [];
  const fakeGithub = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.method === 'POST' && request.url === '/login/oauth/access_token') {
        const form = new URLSearchParams(Buffer.concat(chunks).toString());
        exchanges.push(Object.fromEntries(form));
        if (form.get('code') === 'bad-code')
          return response.end(JSON.stringify({ error: 'bad_verification_code' }));
        return response.end(
          JSON.stringify({
            access_token: 'gho_fake_token',
            scope: 'read:user,repo',
            token_type: 'bearer',
          }),
        );
      }
      if (request.url === '/user')
        return response.end(JSON.stringify({ id: 42, login: 'octo-test', name: 'Octo' }));
      response.statusCode = 404;
      response.end('{}');
    });
  });
  fakeGithub.listen(0, '127.0.0.1');
  await once(fakeGithub, 'listening');
  const fakeOrigin = `http://127.0.0.1:${fakeGithub.address().port}`;
  const api = await startApi('http://localhost:5173', {
    CACTOS_TASKHUB_TOKEN_KEY: 'b'.repeat(64),
    CACTOS_TASKHUB_GITHUB_CLIENT_ID: 'gh-client-test',
    CACTOS_TASKHUB_GITHUB_CLIENT_SECRET: 'gh-secret-test',
    CACTOS_TASKHUB_GITHUB_REDIRECT_URI: 'http://127.0.0.1:19001/api/taskhub/oauth/callback/github',
    CACTOS_TEST_GITHUB_ORIGIN: fakeOrigin,
    CACTOS_TEST_GITHUB_API_ORIGIN: fakeOrigin,
  });
  t.after(async () => {
    api.child.kill();
    fakeGithub.close();
    await Promise.race([
      once(api.child, 'exit'),
      new Promise((resolve) => setTimeout(resolve, 500)),
    ]);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  const headers = {
    authorization: `Bearer ${login.body.sessionToken}`,
    'content-type': 'application/json',
  };
  const start = async () =>
    readResponse(
      await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider: 'github' }),
      }),
    );
  const flow = async (id, method = 'GET', h = headers) =>
    readResponse(
      await fetch(`${api.baseUrl}/api/taskhub/oauth/flows/${id}`, { method, headers: h }),
    );
  const callback = (query, callbackHeaders = headers) =>
    fetch(`${api.baseUrl}/api/taskhub/oauth/callback/github?${query}`, {
      redirect: 'manual',
      headers: callbackHeaders,
    });

  // 1) start exige sessão, devolve PKCE S256 + state + flowId e o fluxo nasce pendente
  assert.equal(
    (
      await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
        method: 'POST',
        body: '{"provider":"github"}',
      })
    ).status,
    401,
  );
  const first = await start();
  assert.equal(first.status, 200);
  const authUrl = new URL(first.body.authorizationUrl);
  assert.equal(authUrl.origin, 'https://github.com');
  assert.equal(authUrl.searchParams.get('client_id'), 'gh-client-test');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authUrl.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(authUrl.searchParams.get('state').length >= 32);
  assert.ok(!authUrl.search.includes('secret'));
  assert.equal((await flow(first.body.flowId)).body.status, 'pending');

  // O callback não aceita um navegador/sessão diferente do início do fluxo.
  assert.ok(
    (await callback(`code=good-code&state=${authUrl.searchParams.get('state')}`, {})).headers
      .get('location')
      .includes('taskhub_session_mismatch'),
  );
  assert.equal((await flow(first.body.flowId)).body.status, 'pending');

  // 2) state inválido não conclui nada
  assert.equal(
    (await callback('code=x&state=inexistente')).headers
      .get('location')
      .includes('taskhub_invalid_state'),
    true,
  );
  assert.equal((await flow(first.body.flowId)).body.status, 'pending');

  // 3) sucesso: troca o código com o code_verifier correspondente ao challenge e cria a conexão
  const state = authUrl.searchParams.get('state');
  const done = await callback(`code=good-code&state=${state}`);
  assert.equal(done.status, 302);
  assert.match(done.headers.get('location'), /taskhub=connected&provider=github/);
  const exchange = exchanges.at(-1);
  assert.equal(exchange.code, 'good-code');
  assert.equal(
    createHash('sha256').update(exchange.code_verifier).digest('base64url'),
    authUrl.searchParams.get('code_challenge'),
  );
  assert.equal((await flow(first.body.flowId)).body.status, 'connected');
  const connections = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/connections`, { headers }),
  );
  const github = connections.body.connections.find((item) => item.provider === 'github');
  assert.equal(github.label, 'octo-test');
  assert.equal(github.accountName, 'Octo');
  assert.equal(github.status, 'connected');
  assert.ok(!JSON.stringify(connections.body).includes('gho_fake_token'));

  // 4) reconectar uma conexão existente preserva o ID e exige a mesma conta externa
  const reconnect = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ provider: 'github', connectionId: github.id }),
    }),
  );
  const reconnectUrl = new URL(reconnect.body.authorizationUrl);
  assert.equal(
    (await callback(`code=good-code&state=${reconnectUrl.searchParams.get('state')}`)).status,
    302,
  );
  const afterReconnect = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/connections`, { headers }),
  );
  const reconnectedGithub = afterReconnect.body.connections.find(
    (item) => item.provider === 'github',
  );
  assert.equal(reconnectedGithub.id, github.id);
  assert.equal(reconnectedGithub.externalAccountId, 'octo-test');
  assert.equal(
    afterReconnect.body.connections.filter((item) => item.provider === 'github').length,
    1,
  );

  const databaseForMismatch = await testDb(api);
  await databaseForMismatch
    .prepare('UPDATE taskhub_connections SET external_account_id = ? WHERE id = ?')
    .run('expected-other-account', github.id);
  await databaseForMismatch.close();
  const mismatch = await readResponse(
    await fetch(`${api.baseUrl}/api/taskhub/oauth/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ provider: 'github', connectionId: github.id }),
    }),
  );
  const mismatchUrl = new URL(mismatch.body.authorizationUrl);
  assert.match(
    (await callback(`code=good-code&state=${mismatchUrl.searchParams.get('state')}`)).headers
      .get('location'),
    /taskhub_external_account_mismatch/,
  );
  assert.equal((await flow(mismatch.body.flowId)).body.error, 'external_account_mismatch');

  // 5) state é de uso único (replay)
  assert.ok(
    (await callback(`code=good-code&state=${state}`)).headers
      .get('location')
      .includes('taskhub_invalid_state'),
  );

  // 6) usuário recusa no GitHub
  const denied = await start();
  const deniedState = new URL(denied.body.authorizationUrl).searchParams.get('state');
  assert.ok(
    (await callback(`error=access_denied&state=${deniedState}`)).headers
      .get('location')
      .includes('taskhub_access_denied'),
  );
  assert.deepEqual(
    (({ status, error }) => ({ status, error }))((await flow(denied.body.flowId)).body),
    { status: 'cancelled', error: 'access_denied' },
  );

  // 7) troca de código falha no provedor
  const failing = await start();
  const failingState = new URL(failing.body.authorizationUrl).searchParams.get('state');
  assert.ok(
    (await callback(`code=bad-code&state=${failingState}`)).headers
      .get('location')
      .includes('taskhub_oauth_failed'),
  );
  assert.deepEqual(
    (({ status, error }) => ({ status, error }))((await flow(failing.body.flowId)).body),
    { status: 'failed', error: 'exchange_failed' },
  );

  // 8) cancelamento pelo cliente invalida o state; fluxo de outro usuário é invisível
  const cancel = await start();
  const cancelState = new URL(cancel.body.authorizationUrl).searchParams.get('state');
  assert.equal((await flow(cancel.body.flowId, 'DELETE')).body.status, 'cancelled');
  assert.ok(
    (await callback(`code=good-code&state=${cancelState}`)).headers
      .get('location')
      .includes('taskhub_invalid_state'),
  );
  assert.equal((await flow(cancel.body.flowId, 'GET', {})).status, 401);
  assert.equal((await flow('00000000-0000-4000-8000-000000000000')).status, 404);

  // 9) expiração
  const expiring = await start();
  const database = await testDb(api);
  await database
    .prepare(
      "UPDATE taskhub_oauth_states SET expires_at = '2000-01-01T00:00:00.000Z' WHERE flow_id = ?",
    )
    .run(expiring.body.flowId);
  await database.close();
  assert.equal((await flow(expiring.body.flowId)).body.status, 'expired');
  const expiredState = new URL(expiring.body.authorizationUrl).searchParams.get('state');
  assert.ok(
    (await callback(`code=good-code&state=${expiredState}`)).headers
      .get('location')
      .includes('taskhub_invalid_state'),
  );
});

// ───────── Staging: bootstrap, reinício, concorrência, OAuth de login, e-mail e CORS de desenvolvimento ─────────

async function stopApi(api) {
  api.child.kill();
  await Promise.race([
    once(api.child, 'exit'),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

const jsonHeaders = (extra = {}) => ({
  'content-type': 'application/json',
  origin: 'tauri://localhost',
  'x-cactos-client': 'desktop',
  ...extra,
});

async function registerUser(api, email, password) {
  const legal = await (await fetch(`${api.baseUrl}/api/legal/versions`)).json();
  return fetch(`${api.baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      name: 'Pessoa Teste',
      email,
      password,
      termsAccepted: true,
      privacyAccepted: true,
      ...legal,
    }),
  });
}

test('bootstrap administrativo é seguro em reinícios: não troca senha nem promove conta existente', async (t) => {
  let api = await startApi('http://localhost:5173', {
    CACTOS_BOOTSTRAP_ADMIN_EMAIL: '',
    CACTOS_BOOTSTRAP_ADMIN_PASSWORD: '',
  });
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });

  // Alguém se cadastra com o e-mail que será o do administrador ANTES do primeiro boot com bootstrap.
  assert.equal((await registerUser(api, 'dono@example.test', 'senha-do-cadastro-1')).status, 201);
  api = await api.restart('http://localhost:5173', {
    CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'dono@example.test',
    CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'senha-do-bootstrap-1',
  });
  assert.match(api.output(), /nada foi alterado/);
  const before = await (
    await testDb(api)
  )
    .prepare("SELECT role, email_verified FROM users WHERE email='dono@example.test'")
    .get();
  assert.equal(
    before.role,
    'user',
    'a conta existente não pode virar admin só porque o e-mail coincide',
  );
  assert.equal(before.email_verified, 0);
  assert.equal(
    (await loginAdmin(api.baseUrl, 'dono@example.test', 'senha-do-bootstrap-1')).status,
    401,
    'a senha do bootstrap não vale para conta existente',
  );

  // Promoção só com opt-in explícito; a senha continua sendo a do cadastro.
  api = await api.restart('http://localhost:5173', {
    CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'dono@example.test',
    CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'senha-do-bootstrap-1',
    CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING: 'true',
  });
  const promoted = await (
    await testDb(api)
  )
    .prepare("SELECT role FROM users WHERE email='dono@example.test'")
    .get();
  assert.equal(promoted.role, 'admin');
  assert.equal(
    (await loginAdmin(api.baseUrl, 'dono@example.test', 'senha-do-cadastro-1')).status,
    200,
  );

  // Admin criado pelo bootstrap: reiniciar com OUTRA senha de bootstrap não redefine a senha.
  api = await api.restart('http://localhost:5173', {
    CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'novo-admin@example.test',
    CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'primeira-senha-123',
  });
  assert.equal(
    (await loginAdmin(api.baseUrl, 'novo-admin@example.test', 'primeira-senha-123')).status,
    200,
  );
  api = await api.restart('http://localhost:5173', {
    CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'novo-admin@example.test',
    CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'outra-senha-456',
  });
  assert.equal(
    (await loginAdmin(api.baseUrl, 'novo-admin@example.test', 'primeira-senha-123')).status,
    200,
    'senha original preservada',
  );
  assert.equal(
    (await loginAdmin(api.baseUrl, 'novo-admin@example.test', 'outra-senha-456')).status,
    401,
  );
  const count = await (
    await testDb(api)
  )
    .prepare("SELECT COUNT(*) AS count FROM users WHERE email='novo-admin@example.test'")
    .get();
  assert.equal(Number(count.count), 1, 'reiniciar não duplica o administrador');
});

test('concorrência: cadastros simultâneos com o mesmo e-mail geram uma conta e nenhum erro 500', async (t) => {
  const api = await startApi();
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const results = await Promise.all(
    Array.from({ length: 30 }, () =>
      registerUser(api, 'corrida@example.test', 'senha-corrida-123'),
    ),
  );
  const statuses = results.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 201).length, 1, `statuses: ${statuses}`);
  assert.ok(
    statuses.every((status) => status === 201 || status === 409),
    `nenhum 5xx: ${statuses}\n${api.output()}`,
  );
  const count = await (
    await testDb(api)
  )
    .prepare("SELECT COUNT(*) AS count FROM users WHERE email='corrida@example.test'")
    .get();
  assert.equal(Number(count.count), 1);
});

test('concorrência: logins simultâneos criam sessões independentes e logout revoga só a sua', async (t) => {
  const api = await startApi();
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const logins = await Promise.all(
    Array.from({ length: 6 }, () =>
      loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123'),
    ),
  );
  assert.ok(logins.every((login) => login.status === 200));
  const tokens = new Set(logins.map((login) => login.body.sessionToken));
  assert.equal(tokens.size, 6, 'cada login recebe um token próprio');
  const [first, ...others] = logins.map((login) => login.body.sessionToken);
  await fetch(`${api.baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { authorization: `Bearer ${first}` },
    body: '{}',
  });
  const me = async (token) =>
    (
      await (
        await fetch(`${api.baseUrl}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })
      ).json()
    ).user;
  assert.equal(await me(first), null);
  for (const token of others) assert.equal((await me(token))?.email, 'admin@example.test');
});

test('concorrência: o mesmo token de verificação/recuperação só vale uma vez', async (t) => {
  const api = await startApi();
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  assert.equal((await registerUser(api, 'token@example.test', 'senha-token-123')).status, 201);
  const database = await testDb(api);
  const user = await database
    .prepare("SELECT id FROM users WHERE email='token@example.test'")
    .get();
  const now = new Date();
  const later = new Date(now.getTime() + 3_600_000).toISOString();
  for (const [kind, token] of [
    ['email_verification', 'tok-verify'],
    ['password_reset', 'tok-reset'],
  ]) {
    await database
      .prepare(
        'INSERT INTO one_time_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        createHash('sha256').update(token).digest('hex'),
        user.id,
        kind,
        now.toISOString(),
        later,
      );
  }
  const verify = await Promise.all(
    Array.from({ length: 6 }, () => fetch(`${api.baseUrl}/api/auth/verify?token=tok-verify`)),
  );
  assert.equal(
    verify.filter((response) => response.status === 200).length,
    1,
    'só uma verificação vence',
  );
  const reset = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      fetch(`${api.baseUrl}/api/auth/password-reset/complete`, {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ token: 'tok-reset', password: `nova-senha-${index}-123` }),
      }),
    ),
  );
  assert.equal(
    reset.filter((response) => response.status === 200).length,
    1,
    'só uma redefinição vence',
  );
});

test.skip('MFA sob concorrência: rajada de códigos errados testa no máximo 5 e TOTP não pode ser reutilizado (recurso removido por decisão de produto)', async (t) => {
  const api = await startApi('http://localhost:5173', {
    CACTOS_ADMIN_MFA_REQUIRED: 'true',
    CACTOS_ADMIN_MFA_ENCRYPTION_KEY: 'c'.repeat(64),
  });
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const database = await testDb(api);
  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  const headers = {
    authorization: `Bearer ${login.body.sessionToken}`,
    'content-type': 'application/json',
  };
  const enrollment = await (
    await fetch(`${api.baseUrl}/api/admin/mfa/enroll`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password: 'admin-password-123' }),
    })
  ).json();
  const confirmation = await fetch(`${api.baseUrl}/api/admin/mfa/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ code: totpFor(enrollment.secret) }),
  });
  assert.equal(confirmation.status, 200);

  const expireElevation = () =>
    database
      .prepare('UPDATE admin_mfa_sessions SET verified_until=?')
      .run(new Date(Date.now() - 60_000).toISOString());
  await expireElevation();
  const burst = await Promise.all(
    Array.from({ length: 30 }, () =>
      fetch(`${api.baseUrl}/api/admin/metrics`, {
        headers: { ...headers, 'x-cactos-admin-otp': '000000' },
      }),
    ),
  );
  const burstStatuses = burst.map((response) => response.status);
  assert.ok(
    burstStatuses.filter((status) => status === 401).length <= 5,
    `no máximo 5 tentativas testadas: ${burstStatuses}`,
  );
  assert.ok(
    burstStatuses.filter((status) => status === 429).length >= 25,
    `o resto é bloqueado: ${burstStatuses}`,
  );

  await database.prepare('DELETE FROM admin_mfa_attempts').run();
  // Seis sessões do mesmo administrador (cada uma com a própria elevação) usam o MESMO código ao mesmo tempo.
  const sessions = await Promise.all(
    Array.from({ length: 6 }, () =>
      loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123'),
    ),
  );
  await expireElevation();
  const nextWindowCode = totpFor(enrollment.secret, Date.now() + 30_000);
  const replay = await Promise.all(
    sessions.map((session) =>
      fetch(`${api.baseUrl}/api/admin/metrics`, {
        headers: {
          authorization: `Bearer ${session.body.sessionToken}`,
          'x-cactos-admin-otp': nextWindowCode,
        },
      }),
    ),
  );
  assert.equal(
    replay.filter((response) => response.status === 200).length,
    1,
    `o mesmo TOTP vale uma vez: ${replay.map((r) => r.status)}`,
  );
});

test('e-mail via Resend: envia o link de verificação com Bearer e sem vazar a chave nos logs', async (t) => {
  const received = [];
  const resend = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({
        authorization: request.headers.authorization,
        body: JSON.parse(body || '{}'),
      });
      response.setHeader('content-type', 'application/json');
      response.end('{"id":"email-1"}');
    });
  });
  resend.listen(0, '127.0.0.1');
  await once(resend, 'listening');
  const api = await startApi('http://localhost:5173', {
    CACTOS_RESEND_API_KEY: 're_chave_secreta_de_teste',
    CACTOS_EMAIL_FROM: 'Cactos <no-reply@exemplo.test>',
    CACTOS_TEST_RESEND_ENDPOINT: `http://127.0.0.1:${resend.address().port}/emails`,
    CACTOS_WEB_BASE_URL: 'https://app.exemplo.test',
  });
  t.after(async () => {
    resend.close();
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const registration = await registerUser(api, 'resend@example.test', 'senha-resend-123');
  assert.equal(registration.status, 201);
  assert.equal((await registration.json()).emailDeliveryConfigured, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].authorization, 'Bearer re_chave_secreta_de_teste');
  assert.deepEqual(received[0].body.to, ['resend@example.test']);
  assert.equal(received[0].body.from, 'Cactos <no-reply@exemplo.test>');
  assert.match(received[0].body.text, /https:\/\/app\.exemplo\.test\/verify\?token=/);
  assert.equal(api.output().includes('re_chave_secreta_de_teste'), false);
  // O token enviado por e-mail realmente verifica a conta.
  const token = new URL(
    received[0].body.text.match(/https:\/\/app\.exemplo\.test\/verify\?token=[^\s]+/)[0],
  ).searchParams.get('token');
  assert.equal(
    (await fetch(`${api.baseUrl}/api/auth/verify?token=${encodeURIComponent(token)}`)).status,
    200,
  );
});

test('CORS: origem de desenvolvimento só é tratada como desktop quando listada; origem estranha nunca recebe liberação', async (t) => {
  const api = await startApi('http://localhost:5173', {
    CACTOS_DESKTOP_EXTRA_ORIGINS: 'http://localhost:1420',
  });
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const preflight = (origin) =>
    fetch(`${api.baseUrl}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'POST' },
    });
  assert.equal(
    (await preflight('http://localhost:1420')).headers.get('access-control-allow-origin'),
    'http://localhost:1420',
  );
  assert.equal(
    (await preflight('tauri://localhost')).headers.get('access-control-allow-origin'),
    'tauri://localhost',
  );
  assert.equal(
    (await preflight('https://evil.example')).headers.get('access-control-allow-origin'),
    null,
  );
  // Do `tauri dev` (localhost:1420) o login devolve o token Bearer, como no app instalado.
  const login = await fetch(`${api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:1420',
      'x-cactos-client': 'desktop',
    },
    body: JSON.stringify({ email: 'admin@example.test', password: 'admin-password-123' }),
  });
  assert.equal(login.status, 200);
  assert.ok((await login.json()).sessionToken);
});

test('cabeçalhos de segurança: nosniff e referrer sempre; HSTS em produção', async (t) => {
  const dev = await startApi();
  const production = await startApi('http://localhost:5173', {
    NODE_ENV: 'production',
    CACTOS_ADMIN_MFA_ENCRYPTION_KEY: 'd'.repeat(64),
  });
  t.after(async () => {
    for (const api of [dev, production]) {
      await stopApi(api);
      await rm(api.temporaryDirectory, { recursive: true, force: true });
    }
  });
  const devHeaders = (await fetch(`${dev.baseUrl}/api/health`)).headers;
  assert.equal(devHeaders.get('x-content-type-options'), 'nosniff');
  assert.equal(devHeaders.get('referrer-policy'), 'no-referrer');
  assert.equal(devHeaders.get('strict-transport-security'), null);
  const productionHeaders = (await fetch(`${production.baseUrl}/api/health`)).headers;
  assert.match(productionHeaders.get('strict-transport-security') ?? '', /max-age=31536000/);
});

// ───────── Login social (Google/GitHub) da conta Cactos: web, desktop, vínculo e segurança ─────────
// Provedores FALSOS só existem aqui nos testes; o servidor usa os endpoints oficiais fora de NODE_ENV=test.

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sha256url = (value) => createHash('sha256').update(value).digest('base64url');

async function createProviders() {
  const good = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rogue = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...good.publicKey.export({ format: 'jwk' }),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  const state = {
    nonce: null,
    offline: false,
    github: {
      id: 7001,
      login: 'octo',
      name: 'Octo Pessoa',
      avatar_url: 'https://avatars.example/octo.png',
      emails: [{ email: 'octo@example.test', verified: true, primary: true }],
    },
    google: {
      sub: 'g-1001',
      email: 'google@example.test',
      email_verified: true,
      name: 'Pessoa Google',
      picture: 'https://lh3.example/p.png',
    },
    googleClaims: {},
    googleKey: good.privateKey,
  };
  const idToken = () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: 'https://accounts.google.com',
      aud: 'google-client-test',
      nonce: state.nonce,
      iat: now,
      exp: now + 600,
      ...state.google,
      ...state.googleClaims,
    };
    const input = `${b64({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })}.${b64(payload)}`;
    return `${input}.${createSign('RSA-SHA256').update(input).sign(state.googleKey).toString('base64url')}`;
  };
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://x').pathname;
    response.setHeader('content-type', 'application/json');
    if (state.offline) return request.destroy();
    request.resume();
    if (path === '/login/oauth/access_token')
      return response.end(JSON.stringify({ access_token: 'gho_fake' }));
    if (path === '/user')
      return response.end(
        JSON.stringify({
          id: state.github.id,
          login: state.github.login,
          name: state.github.name,
          avatar_url: state.github.avatar_url,
        }),
      );
    if (path === '/user/emails') return response.end(JSON.stringify(state.github.emails));
    if (path === '/token')
      return response.end(JSON.stringify({ access_token: 'ya29.fake', id_token: idToken() }));
    if (path === '/certs') return response.end(JSON.stringify({ keys: [jwk] }));
    response.statusCode = 404;
    response.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    state,
    rogueKey: rogue.privateKey,
    close: () => server.close(),
  };
}

async function oauthFixture(t, extraEnv = {}) {
  const providers = await createProviders();
  const api = await startApi('http://localhost:5173', {
    CACTOS_GITHUB_CLIENT_ID: 'login-github-client',
    CACTOS_GITHUB_CLIENT_SECRET: 'login-github-secret',
    CACTOS_GITHUB_REDIRECT_URI: 'http://127.0.0.1:19001/api/auth/oauth/callback/github',
    CACTOS_GOOGLE_CLIENT_ID: 'google-client-test',
    CACTOS_GOOGLE_CLIENT_SECRET: 'google-secret-test',
    CACTOS_GOOGLE_REDIRECT_URI: 'http://127.0.0.1:19001/api/auth/oauth/callback/google',
    CACTOS_TASKHUB_GITHUB_CLIENT_ID: 'taskhub-github-client',
    CACTOS_TASKHUB_GITHUB_CLIENT_SECRET: 'taskhub-github-secret',
    CACTOS_TASKHUB_GITHUB_REDIRECT_URI: 'http://127.0.0.1:19001/api/taskhub/oauth/callback/github',
    CACTOS_TASKHUB_TOKEN_KEY: 'e'.repeat(64),
    CACTOS_TEST_GITHUB_ORIGIN: providers.origin,
    CACTOS_TEST_GITHUB_API_ORIGIN: providers.origin,
    CACTOS_TEST_GOOGLE_ORIGIN: providers.origin,
    CACTOS_WEB_BASE_URL: 'https://app.exemplo.test',
    ...extraEnv,
  });
  t.after(async () => {
    providers.close();
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  return { api, providers, database: await testDb(api) };
}

const cookieHeader = (response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';', 1)[0])
    .filter((cookie) => !/=$/.test(cookie))
    .join('; ');

async function followWebOAuthContinuation(ctx, response, cookie = '') {
  const location = new URL(response.headers.get('location') ?? '', 'https://x');
  if (!location.pathname.startsWith('/api/auth/oauth/continue/')) return response;
  assert.equal(location.origin, 'https://app.exemplo.test');
  return fetch(`${ctx.api.baseUrl}${location.pathname}${location.search}`, {
    redirect: 'manual',
    headers: cookie ? { cookie } : {},
  });
}

/** Fluxo WEB completo: início na API (cookie de vínculo) → provedor falso → callback no mesmo navegador. */
async function webOAuth(
  ctx,
  provider,
  { cookie = '', mutate = (url) => url, extraQuery = '' } = {},
) {
  const start = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=${provider}`, {
    redirect: 'manual',
  });
  assert.equal(start.status, 302, `início do fluxo ${provider}`);
  const providerUrl = new URL(start.headers.get('location'));
  ctx.providers.state.nonce = providerUrl.searchParams.get('nonce');
  const binding = cookieHeader(start);
  const state = providerUrl.searchParams.get('state');
  const callbackUrl = mutate(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/${provider}?${extraQuery || `code=codigo-falso&state=${encodeURIComponent(state)}`}`,
  );
  const providerCallback = await fetch(callbackUrl, {
    redirect: 'manual',
    headers: { cookie: [binding, cookie].filter(Boolean).join('; ') },
  });
  const callback = await followWebOAuthContinuation(
    ctx,
    providerCallback,
    [binding, cookie].filter(Boolean).join('; '),
  );
  const location = callback.headers.get('location') ?? '';
  return {
    callback,
    location,
    reason: new URL(location, 'https://x').searchParams.get('reason'),
    session: cookieHeader(callback),
    state,
    binding,
    callbackUrl,
    providerCallback,
  };
}

/** Fluxo DESKTOP: o app gera o verificador PKCE; só ele troca o código por sessão. */
async function desktopOAuth(
  ctx,
  provider,
  { verifier = randomBytes(32).toString('base64url'), extraQuery = null } = {},
) {
  const redirectUri = 'http://127.0.0.1:53682/cactos/oauth/callback';
  const start = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/desktop/start`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ provider, redirectUri, codeChallenge: sha256url(verifier) }),
  });
  assert.equal(start.status, 200);
  const providerUrl = new URL((await start.json()).authorizationUrl);
  ctx.providers.state.nonce = providerUrl.searchParams.get('nonce');
  const state = providerUrl.searchParams.get('state');
  const callback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/${provider}?${extraQuery ?? `code=codigo-falso&state=${encodeURIComponent(state)}`}`,
    { redirect: 'manual' },
  );
  const back = new URL(callback.headers.get('location'));
  return {
    verifier,
    state,
    back,
    code: back.searchParams.get('code'),
    error: back.searchParams.get('error'),
    returnedState: back.searchParams.get('state'),
  };
}
const exchange = (ctx, body) =>
  fetch(`${ctx.api.baseUrl}/api/auth/oauth/desktop/exchange`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
const meVia = async (ctx, cookie) =>
  (await (await fetch(`${ctx.api.baseUrl}/api/auth/me`, { headers: { cookie } })).json()).user;
const countRows = async (ctx, sql, ...params) =>
  Number((await ctx.database.prepare(sql).get(...params)).count);

test('login social WEB: GitHub cria a conta no primeiro acesso e reentra na mesma conta depois', async (t) => {
  const ctx = await oauthFixture(t);
  const first = await webOAuth(ctx, 'github');
  assert.equal(first.location, 'https://app.exemplo.test/?oauth=success');
  const user = await meVia(ctx, first.session);
  assert.equal(user.email, 'octo@example.test');
  assert.equal(user.emailVerified, true);
  assert.equal(user.passwordSet, false, 'conta criada por provedor não tem senha conhecida');
  assert.equal(user.avatarUrl, 'https://avatars.example/octo.png');
  const account = await ctx.database
    .prepare("SELECT login, subject, email_verified FROM oauth_accounts WHERE provider='github'")
    .get();
  assert.deepEqual(
    { login: account.login, subject: account.subject },
    { login: 'octo', subject: '7001' },
  );

  // Mesma identidade, e-mail diferente no GitHub: continua sendo a MESMA conta (o ID estável manda, não o e-mail).
  ctx.providers.state.github.emails = [
    { email: 'octo-novo@example.test', verified: true, primary: true },
  ];
  ctx.providers.state.github.login = 'octo-renomeado';
  const again = await webOAuth(ctx, 'github');
  assert.equal(again.location, 'https://app.exemplo.test/?oauth=success');
  assert.equal((await meVia(ctx, again.session)).id, user.id);
  assert.equal(
    await countRows(ctx, "SELECT COUNT(*) AS count FROM users WHERE email LIKE 'octo%'"),
    1,
  );
  assert.equal(
    (await ctx.database.prepare("SELECT login FROM oauth_accounts WHERE provider='github'").get())
      .login,
    'octo-renomeado',
  );
  // E-mail do GitHub sem verificação: recusado.
  ctx.providers.state.github = {
    ...ctx.providers.state.github,
    id: 7002,
    emails: [{ email: 'x@example.test', verified: false, primary: true }],
  };
  assert.equal((await webOAuth(ctx, 'github')).reason, 'email_unverified');
});

test('login social WEB: Google valida o ID token (assinatura, emissor, audiência, expiração, nonce, e-mail verificado)', async (t) => {
  const ctx = await oauthFixture(t);
  const ok = await webOAuth(ctx, 'google');
  assert.equal(ok.location, 'https://app.exemplo.test/?oauth=success');
  const user = await meVia(ctx, ok.session);
  assert.equal(user.email, 'google@example.test');
  assert.equal(user.avatarUrl, 'https://lh3.example/p.png');
  assert.equal(
    (await ctx.database.prepare("SELECT subject FROM oauth_accounts WHERE provider='google'").get())
      .subject,
    'g-1001',
  );

  const cases = [
    ['nonce diferente', { nonce: 'outro' }, 'oauth_failed'],
    ['audiência de outro cliente', { aud: 'outro-client' }, 'oauth_failed'],
    ['emissor falso', { iss: 'https://evil.example' }, 'oauth_failed'],
    ['token expirado', { exp: Math.floor(Date.now() / 1000) - 3600 }, 'oauth_failed'],
    ['e-mail não verificado', { email_verified: false }, 'email_unverified'],
  ];
  for (const [label, claims, reason] of cases) {
    ctx.providers.state.googleClaims = { ...claims, sub: `g-${label}` };
    assert.equal((await webOAuth(ctx, 'google')).reason, reason, label);
  }
  ctx.providers.state.googleClaims = { sub: 'g-assinatura-falsa' };
  ctx.providers.state.googleKey = ctx.providers.rogueKey;
  assert.equal((await webOAuth(ctx, 'google')).reason, 'oauth_failed', 'assinatura de outra chave');
  assert.equal(
    await countRows(ctx, "SELECT COUNT(*) AS count FROM oauth_accounts WHERE provider='google'"),
    1,
    'nenhuma conta criada pelos tokens inválidos',
  );
});

test('contas existentes: e-mail igual NÃO vincula nem entra; conta não verificada é retomada pelo dono do e-mail', async (t) => {
  const ctx = await oauthFixture(t);
  // 1) Conta verificada com senha: o login social com o mesmo e-mail é recusado e nada é vinculado.
  assert.equal(
    (await registerUser(ctx.api, 'google@example.test', 'senha-original-123')).status,
    201,
  );
  await ctx.database
    .prepare("UPDATE users SET email_verified = 1 WHERE email='google@example.test'")
    .run();
  const blocked = await webOAuth(ctx, 'google');
  assert.equal(blocked.reason, 'account_exists');
  assert.equal(blocked.session, '', 'nenhuma sessão é criada');
  assert.equal(await countRows(ctx, 'SELECT COUNT(*) AS count FROM oauth_accounts'), 0);
  assert.equal(
    (await loginAdmin(ctx.api.baseUrl, 'google@example.test', 'senha-original-123')).status,
    200,
    'a senha original continua valendo',
  );

  // 2) Administrador: login social com o e-mail do admin nunca assume a conta.
  ctx.providers.state.google = {
    ...ctx.providers.state.google,
    sub: 'g-admin',
    email: 'admin@example.test',
  };
  assert.equal((await webOAuth(ctx, 'google')).reason, 'account_exists');

  // 3) Pré-sequestro: alguém cadastrou o e-mail do dono SEM verificá-lo. Quem prova o e-mail pelo Google assume a conta
  // e a senha do invasor deixa de funcionar.
  assert.equal(
    (await registerUser(ctx.api, 'vitima@example.test', 'senha-do-invasor-1')).status,
    201,
  );
  ctx.providers.state.google = {
    ...ctx.providers.state.google,
    sub: 'g-vitima',
    email: 'vitima@example.test',
  };
  const claimed = await webOAuth(ctx, 'google');
  assert.equal(claimed.location, 'https://app.exemplo.test/?oauth=success');
  assert.equal(
    (await loginAdmin(ctx.api.baseUrl, 'vitima@example.test', 'senha-do-invasor-1')).status,
    401,
    'senha do invasor invalidada',
  );
  assert.equal((await meVia(ctx, claimed.session)).email, 'vitima@example.test');
  assert.equal(
    await countRows(ctx, "SELECT COUNT(*) AS count FROM users WHERE email='vitima@example.test'"),
    1,
  );
});

test('state, binding ao navegador, cancelamento e reutilização no fluxo web', async (t) => {
  const ctx = await oauthFixture(t);
  assert.equal(
    (
      await webOAuth(ctx, 'github', {
        mutate: (url) => url.replace(/state=[^&]+/, 'state=inventado'),
      })
    ).reason,
    'invalid_state',
  );
  const done = await webOAuth(ctx, 'github');
  assert.equal(done.reason, null);
  const replay = await fetch(done.callbackUrl, {
    redirect: 'manual',
    headers: { cookie: done.binding },
  });
  assert.match(replay.headers.get('location'), /reason=invalid_state/, 'o state só vale uma vez');
  // Login CSRF: o callback aberto em OUTRO navegador (sem o cookie de vínculo) é recusado, mesmo com state e code válidos.
  const start = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=github`, {
    redirect: 'manual',
  });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const foreignCallback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/github?code=x&state=${encodeURIComponent(state)}`,
    { redirect: 'manual' },
  );
  const foreign = await followWebOAuthContinuation(ctx, foreignCallback);
  assert.match(foreign.headers.get('location'), /reason=invalid_state/);
  assert.equal(cookieHeader(foreign), '', 'sem sessão');
  // O usuário cancela no provedor.
  const start2 = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=google`, {
    redirect: 'manual',
  });
  const state2 = new URL(start2.headers.get('location')).searchParams.get('state');
  const deniedCallback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/google?error=access_denied&state=${encodeURIComponent(state2)}`,
    { redirect: 'manual', headers: { cookie: cookieHeader(start2) } },
  );
  const denied = await followWebOAuthContinuation(ctx, deniedCallback, cookieHeader(start2));
  assert.match(denied.headers.get('location'), /reason=cancelled/);
  // Código expirado: o state estourou o prazo.
  const start3 = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=github`, {
    redirect: 'manual',
  });
  const state3 = new URL(start3.headers.get('location')).searchParams.get('state');
  await ctx.database
    .prepare("UPDATE oauth_states SET expires_at = '2000-01-01T00:00:00.000Z'")
    .run();
  const expired = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/github?code=x&state=${encodeURIComponent(state3)}`,
    { redirect: 'manual', headers: { cookie: cookieHeader(start3) } },
  );
  assert.match(expired.headers.get('location'), /reason=invalid_state/);
});

test('desktop: PKCE próprio, código de uso único, cancelamento e instância errada', async (t) => {
  const ctx = await oauthFixture(t);
  const noChallenge = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/desktop/start`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      provider: 'github',
      redirectUri: 'http://127.0.0.1:53682/cactos/oauth/callback',
    }),
  });
  assert.equal(noChallenge.status, 400);
  const badRedirect = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/desktop/start`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      provider: 'github',
      redirectUri: 'https://evil.example/cactos/oauth/callback',
      codeChallenge: sha256url('x'),
    }),
  });
  assert.equal(badRedirect.status, 400, 'sem open redirect: só loopback local');

  const attempt = await desktopOAuth(ctx, 'github');
  assert.ok(attempt.code);
  assert.equal(attempt.returnedState, attempt.state);
  assert.equal(attempt.back.searchParams.get('access_token'), null, 'nenhum token na URL');
  assert.equal((await exchange(ctx, { code: attempt.code })).status, 400, 'sem verificador');
  assert.equal(
    (
      await exchange(ctx, {
        code: attempt.code,
        codeVerifier: randomBytes(32).toString('base64url'),
      })
    ).status,
    401,
    'outra instância (verificador errado)',
  );
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      exchange(ctx, { code: attempt.code, codeVerifier: attempt.verifier }),
    ),
  );
  assert.equal(
    results.filter((r) => r.status === 200).length,
    1,
    'só uma troca vence, mesmo em paralelo',
  );
  const won = await results.find((r) => r.status === 200).json();
  assert.ok(won.sessionToken);
  assert.equal(won.user.email, 'octo@example.test');
  const me = await (
    await fetch(`${ctx.api.baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${won.sessionToken}` },
    })
  ).json();
  assert.equal(me.user.id, won.user.id, 'a sessão desktop é a mesma conta (Bearer)');
});

test('desktop: cancelar no provedor devolve o erro ao app (sem deixá-lo esperando)', async (t) => {
  const ctx = await oauthFixture(t);
  const start = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/desktop/start`, {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({
      provider: 'google',
      redirectUri: 'http://127.0.0.1:53682/cactos/oauth/callback',
      codeChallenge: sha256url('v'),
    }),
  });
  const state = new URL((await start.json()).authorizationUrl).searchParams.get('state');
  const callback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/google?error=access_denied&state=${encodeURIComponent(state)}`,
    { redirect: 'manual' },
  );
  const back = new URL(callback.headers.get('location'));
  assert.equal(back.origin + back.pathname, 'http://127.0.0.1:53682/cactos/oauth/callback');
  assert.equal(back.searchParams.get('error'), 'cancelled');
  assert.equal(back.searchParams.get('state'), state);
  assert.equal(back.searchParams.get('code'), null);
  // Conta já existente com o mesmo e-mail no desktop: também volta como erro claro.
  assert.equal((await registerUser(ctx.api, 'google@example.test', 'senha-123456789')).status, 201);
  await ctx.database
    .prepare("UPDATE users SET email_verified = 1 WHERE email='google@example.test'")
    .run();
  const conflict = await desktopOAuth(ctx, 'google');
  assert.equal(conflict.error, 'account_exists');
});

test('vincular e desvincular provedores: sessão recente, identidade única e nunca o último método', async (t) => {
  const ctx = await oauthFixture(t);
  assert.equal((await registerUser(ctx.api, 'dono@example.test', 'senha-do-dono-123')).status, 201);
  await ctx.database
    .prepare("UPDATE users SET email_verified = 1 WHERE email='dono@example.test'")
    .run();
  const login = await fetch(`${ctx.api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://app.exemplo.test' },
    body: JSON.stringify({ email: 'dono@example.test', password: 'senha-do-dono-123' }),
  });
  const cookie = cookieHeader(login);
  assert.ok(cookie.includes('cactos_session='));

  const linkStart = (provider, extraHeaders = {}) =>
    fetch(`${ctx.api.baseUrl}/api/auth/oauth/link/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, ...extraHeaders },
      body: JSON.stringify({ provider }),
    });
  assert.equal(
    (
      await fetch(`${ctx.api.baseUrl}/api/auth/oauth/link/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'github' }),
      })
    ).status,
    401,
  );
  assert.equal(
    (await linkStart('github', { origin: 'https://evil.example' })).status,
    403,
    'CSRF: origem estranha com cookie',
  );

  const complete = async (provider, callbackCookie) => {
    const start = await linkStart(provider);
    assert.equal(start.status, 200);
    const providerUrl = new URL((await start.json()).authorizationUrl);
    ctx.providers.state.nonce = providerUrl.searchParams.get('nonce');
    const providerCallback = await fetch(
      `${ctx.api.baseUrl}/api/auth/oauth/callback/${provider}?code=ok&state=${encodeURIComponent(providerUrl.searchParams.get('state'))}`,
      { redirect: 'manual', headers: { cookie: callbackCookie } },
    );
    const response = await followWebOAuthContinuation(ctx, providerCallback, callbackCookie);
    return new URL(response.headers.get('location'));
  };
  // O e-mail do GitHub é OUTRO: vincular é permitido porque quem pede está autenticado (não é vínculo por e-mail).
  assert.equal((await complete('github', cookie)).searchParams.get('oauth'), 'linked');
  let identities = await (
    await fetch(`${ctx.api.baseUrl}/api/auth/identities`, { headers: { cookie } })
  ).json();
  assert.deepEqual(
    identities.identities.map((i) => i.provider),
    ['github'],
  );
  assert.equal(identities.passwordSet, true);
  assert.equal(identities.methods, 2);
  assert.equal(
    (await complete('github', cookie)).searchParams.get('reason'),
    null,
    'repetir o mesmo vínculo é idempotente',
  );

  // Outra conta não pode reivindicar a mesma identidade do GitHub.
  assert.equal(
    (await registerUser(ctx.api, 'outro@example.test', 'senha-do-outro-123')).status,
    201,
  );
  await ctx.database
    .prepare("UPDATE users SET email_verified = 1 WHERE email='outro@example.test'")
    .run();
  const otherLogin = await fetch(`${ctx.api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://app.exemplo.test' },
    body: JSON.stringify({ email: 'outro@example.test', password: 'senha-do-outro-123' }),
  });
  const otherCookie = cookieHeader(otherLogin);
  const hijack = await fetch(`${ctx.api.baseUrl}/api/auth/oauth/link/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: otherCookie },
    body: JSON.stringify({ provider: 'github' }),
  });
  const hijackUrl = new URL((await hijack.json()).authorizationUrl);
  const stolenCallback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/github?code=ok&state=${encodeURIComponent(hijackUrl.searchParams.get('state'))}`,
    { redirect: 'manual', headers: { cookie: otherCookie } },
  );
  const stolen = await followWebOAuthContinuation(ctx, stolenCallback, otherCookie);
  assert.match(stolen.headers.get('location'), /reason=identity_in_use/);
  // Callback de vínculo aberto SEM a sessão de quem iniciou (outro navegador) é recusado.
  const third = await linkStart('google');
  const thirdUrl = new URL((await third.json()).authorizationUrl);
  const noSessionCallback = await fetch(
    `${ctx.api.baseUrl}/api/auth/oauth/callback/google?code=ok&state=${encodeURIComponent(thirdUrl.searchParams.get('state'))}`,
    { redirect: 'manual' },
  );
  const noSession = await followWebOAuthContinuation(ctx, noSessionCallback);
  assert.match(noSession.headers.get('location'), /reason=session_mismatch/);
  // Um segundo GitHub na mesma conta é recusado.
  ctx.providers.state.github = { ...ctx.providers.state.github, id: 9999 };
  assert.equal(
    (await complete('github', cookie)).searchParams.get('reason'),
    'provider_already_linked',
  );
  ctx.providers.state.github = { ...ctx.providers.state.github, id: 7001 };

  // Sessão antiga não pode alterar métodos de acesso.
  await ctx.database
    .prepare(
      "UPDATE sessions SET created_at = ? WHERE user_id = (SELECT id FROM users WHERE email='dono@example.test')",
    )
    .run(new Date(Date.now() - 3_600_000).toISOString());
  assert.equal((await linkStart('google')).status, 403);
  assert.equal(
    (
      await fetch(`${ctx.api.baseUrl}/api/auth/identities/github`, {
        method: 'DELETE',
        headers: { cookie },
      })
    ).status,
    403,
  );
  const fresh = await fetch(`${ctx.api.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://app.exemplo.test' },
    body: JSON.stringify({ email: 'dono@example.test', password: 'senha-do-dono-123' }),
  });
  const freshCookie = cookieHeader(fresh);
  assert.equal(
    (
      await fetch(`${ctx.api.baseUrl}/api/auth/identities/github`, {
        method: 'DELETE',
        headers: { cookie: freshCookie },
      })
    ).status,
    200,
    'há senha como alternativa',
  );

  // Conta criada só por provedor: o último método não pode ser removido.
  const only = await webOAuth(ctx, 'github');
  const lastTry = await fetch(`${ctx.api.baseUrl}/api/auth/identities/github`, {
    method: 'DELETE',
    headers: { cookie: only.session },
  });
  assert.equal(lastTry.status, 409);
  assert.equal((await lastTry.json()).error, 'last_method');
});

test('MFA administrativo está removido e os endpoints legados não estão disponíveis', async (t) => {
  const api = await startApi('http://localhost:5173');
  t.after(async () => stopApi(api));
  const login = await loginAdmin(api.baseUrl, 'admin@example.test', 'admin-password-123');
  const headers = { authorization: `Bearer ${login.body.sessionToken}` };
  const status = await fetch(`${api.baseUrl}/api/admin/mfa/status`, { headers });
  assert.equal(status.status, 404);
  const metrics = await fetch(`${api.baseUrl}/api/admin/metrics`, { headers });
  assert.equal(metrics.status, 200, 'o acesso administrativo não exige MFA');
});

test('permissões: conta social nunca é administradora e o console admin segue protegido', async (t) => {
  const ctx = await oauthFixture(t);
  const social = await webOAuth(ctx, 'github');
  assert.equal((await meVia(ctx, social.session)).role, 'user');
  for (const route of ['/api/admin/metrics', '/api/admin/users', '/api/admin/sessions']) {
    const response = await fetch(`${ctx.api.baseUrl}${route}`, {
      headers: { cookie: social.session },
    });
    assert.ok([401, 403].includes(response.status), `${route} → ${response.status}`);
  }
  const admin = await loginAdmin(ctx.api.baseUrl, 'admin@example.test', 'admin-password-123');
  assert.equal(
    (
      await fetch(`${ctx.api.baseUrl}/api/admin/metrics`, {
        headers: { authorization: `Bearer ${admin.body.sessionToken}` },
      })
    ).status,
    200,
    'o administrador existente continua com acesso',
  );
});

test('sessões: logout, logout de todos os dispositivos e revogação', async (t) => {
  const ctx = await oauthFixture(t);
  const web = await webOAuth(ctx, 'github');
  const desktop = await desktopOAuth(ctx, 'github');
  const bearer = (
    await (await exchange(ctx, { code: desktop.code, codeVerifier: desktop.verifier })).json()
  ).sessionToken;
  const hasSession = async (headers) =>
    Boolean((await (await fetch(`${ctx.api.baseUrl}/api/auth/me`, { headers })).json()).user);
  assert.equal(await hasSession({ cookie: web.session }), true);
  assert.equal(await hasSession({ authorization: `Bearer ${bearer}` }), true);
  await fetch(`${ctx.api.baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie: web.session },
    body: '{}',
  });
  assert.equal(
    await hasSession({ cookie: web.session }),
    false,
    'logout web encerra só a sessão web',
  );
  assert.equal(await hasSession({ authorization: `Bearer ${bearer}` }), true);
  const again = await webOAuth(ctx, 'github');
  const all = await fetch(`${ctx.api.baseUrl}/api/auth/logout-all`, {
    method: 'POST',
    headers: { cookie: again.session },
    body: '{}',
  });
  assert.equal(all.status, 200);
  assert.equal(
    await hasSession({ authorization: `Bearer ${bearer}` }),
    false,
    'todos os dispositivos foram revogados',
  );
  assert.equal(await hasSession({ cookie: again.session }), false);
});

test('concorrência e falhas: callbacks simultâneos da mesma identidade, provedor fora do ar e limite de início', async (t) => {
  const ctx = await oauthFixture(t);
  const runs = await Promise.all(Array.from({ length: 8 }, () => webOAuth(ctx, 'github')));
  assert.ok(
    runs.every((run) => run.reason === null && run.location.endsWith('?oauth=success')),
    runs.map((r) => r.location).join(' | '),
  );
  assert.equal(
    await countRows(ctx, "SELECT COUNT(*) AS count FROM users WHERE email='octo@example.test'"),
    1,
  );
  assert.equal(
    await countRows(ctx, "SELECT COUNT(*) AS count FROM oauth_accounts WHERE provider='github'"),
    1,
  );

  ctx.providers.state.offline = true;
  const down = await webOAuth(ctx, 'github');
  assert.equal(down.reason, 'oauth_failed', 'provedor indisponível vira erro claro, não 500');
  ctx.providers.state.offline = false;
  assert.equal((await fetch(`${ctx.api.baseUrl}/api/health`)).status, 200, 'a API segue de pé');

  let limited = false;
  for (let attempt = 0; attempt < 60 && !limited; attempt += 1)
    limited =
      (
        await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=github`, {
          redirect: 'manual',
        })
      ).status === 429;
  assert.equal(limited, true, 'o início do OAuth tem rate limit próprio');
});

test('Task Hub e login são independentes: clientes GitHub distintos e sem reaproveitar tokens', async (t) => {
  const ctx = await oauthFixture(t);
  const login = await webOAuth(ctx, 'github');
  const loginUrl = new URL(
    (
      await fetch(`${ctx.api.baseUrl}/api/auth/oauth/start?provider=github`, { redirect: 'manual' })
    ).headers.get('location'),
  );
  assert.equal(loginUrl.searchParams.get('client_id'), 'login-github-client');
  assert.equal(loginUrl.searchParams.get('scope'), 'user:email', 'escopo mínimo do login');
  const taskhub = await fetch(`${ctx.api.baseUrl}/api/taskhub/oauth/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: login.session },
    body: JSON.stringify({ provider: 'github' }),
  });
  assert.equal(taskhub.status, 200);
  const taskhubUrl = new URL((await taskhub.json()).authorizationUrl);
  assert.equal(taskhubUrl.searchParams.get('client_id'), 'taskhub-github-client');
  assert.match(taskhubUrl.searchParams.get('scope') ?? '', /repo/);
  assert.equal(
    await countRows(ctx, 'SELECT COUNT(*) AS count FROM taskhub_connections'),
    0,
    'entrar no Cactos não cria conexão do Task Hub',
  );
});

test('organizações via HTTP: papéis aplicados no servidor e isolamento entre usuários', async (t) => {
  const api = await startApi('http://localhost:5173');
  t.after(async () => {
    await stopApi(api);
    await rm(api.temporaryDirectory, { recursive: true, force: true });
  });
  const database = await testDb(api);
  const login = async (email) => {
    assert.equal((await registerUser(api, email, 'senha-teste-1234')).status, 201);
    await database.prepare('UPDATE users SET email_verified = 1 WHERE email = ?').run(email);
    const res = await fetch(`${api.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ email, password: 'senha-teste-1234' }),
    });
    assert.equal(res.status, 200);
    const { sessionToken } = await res.json();
    assert.ok(sessionToken, 'login desktop devolve token Bearer');
    return jsonHeaders({ authorization: `Bearer ${sessionToken}` });
  };
  const call = async (headers, method, path, body) => {
    const res = await fetch(`${api.baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const alice = await login('alice-org@example.test');
  const eve = await login('eve-org@example.test');

  assert.equal((await fetch(`${api.baseUrl}/api/workspaces`)).status, 401);
  const created = await call(alice, 'POST', '/api/orgs', { name: 'Aja Sistemas' });
  assert.equal(created.status, 201);
  const orgId = created.body.organization.id;

  const aliceSpaces = await call(alice, 'GET', '/api/workspaces');
  assert.deepEqual(
    aliceSpaces.body.workspaces.map((w) => w.kind),
    ['personal', 'organization'],
  );
  const eveSpaces = await call(eve, 'GET', '/api/workspaces');
  assert.deepEqual(
    eveSpaces.body.workspaces.map((w) => w.kind),
    ['personal'],
  );

  // Cenário 12: quem não é membro não lê, não convida, não se autopromove.
  for (const [method, path, body] of [
    ['GET', `/api/orgs/${orgId}/members`],
    ['GET', `/api/orgs/${orgId}/audit`],
    ['GET', `/api/orgs/${orgId}/teams`],
    ['POST', `/api/orgs/${orgId}/invites`, { email: 'eve-org@example.test', role: 'OWNER' }],
  ]) {
    const res = await call(eve, method, path, body);
    assert.equal(res.status, 404, `${method} ${path}`);
  }

  // Convite → aceite pelo e-mail correto → papel aplicado no servidor.
  const invite = await call(alice, 'POST', `/api/orgs/${orgId}/invites`, {
    email: 'eve-org@example.test',
    role: 'VIEWER',
  });
  assert.equal(invite.status, 201);
  const accepted = await call(eve, 'POST', '/api/invites/accept', {
    token: invite.body.invite.token,
  });
  assert.equal(accepted.body.role, 'VIEWER');
  assert.equal((await call(eve, 'GET', `/api/orgs/${orgId}/members`)).status, 200);
  assert.equal((await call(eve, 'GET', `/api/orgs/${orgId}/audit`)).status, 403);
  assert.equal(
    (
      await call(eve, 'POST', `/api/orgs/${orgId}/invites`, {
        email: 'x@example.test',
        role: 'VIEWER',
      })
    ).status,
    403,
  );
  const members = (await call(alice, 'GET', `/api/orgs/${orgId}/members`)).body.members;
  const evesId = members.find((m) => m.email === 'eve-org@example.test').userId;
  assert.equal(
    (await call(eve, 'PATCH', `/api/orgs/${orgId}/members/${evesId}`, { role: 'OWNER' })).status,
    403,
  );
  const audit = await call(alice, 'GET', `/api/orgs/${orgId}/audit`);
  assert.ok(audit.body.entries.some((e) => e.action === 'member.joined'));

  // Revogação e exclusão via HTTP.
  const second = await call(alice, 'POST', `/api/orgs/${orgId}/invites`, {
    email: 'outro@example.test',
    role: 'VIEWER',
  });
  assert.equal(second.body.emailSent, false, 'sem provedor de e-mail o token volta ao convidante');
  assert.equal(
    (await call(alice, 'DELETE', `/api/orgs/${orgId}/invites/${second.body.invite.id}`)).status,
    200,
  );
  const invites = await call(alice, 'GET', `/api/orgs/${orgId}/invites`);
  assert.ok(invites.body.invites.every((i) => !('token' in i)));
  assert.equal(
    (await call(eve, 'DELETE', `/api/orgs/${orgId}`, { confirmName: 'Aja Sistemas' })).status,
    403,
  );
  assert.equal(
    (await call(alice, 'DELETE', `/api/orgs/${orgId}`, { confirmName: 'Aja Sistemas' })).status,
    200,
  );
  assert.equal((await call(eve, 'GET', `/api/orgs/${orgId}/members`)).status, 404);
});
