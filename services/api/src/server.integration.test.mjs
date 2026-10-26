import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHmac, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const apiDirectory = join(import.meta.dirname, '..');
let nextTestPort = 20_000 + (process.pid % 10_000);

async function startApi(
  allowedOrigins = 'http://localhost:5173',
  extraEnv = {},
  applyMigrations = true,
) {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'cactos-api-test-'));
  const port = nextTestPort++;
  const child = spawn(process.execPath, ['src/server.mjs'], {
    cwd: apiDirectory,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      CACTOS_API_HOST: '127.0.0.1',
      CACTOS_API_PORT: String(port),
      CACTOS_API_DATABASE: join(temporaryDirectory, 'cactos.sqlite3'),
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
        if (applyMigrations) {
          const database = new DatabaseSync(join(temporaryDirectory, 'cactos.sqlite3'));
          database.exec(
            await readFile(join(apiDirectory, 'migrations/001_admin_mfa_individual.sql'), 'utf8'),
          );
          database.close();
        }
        return { child, baseUrl, temporaryDirectory };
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
  const githubIdentityUrl = new URL(githubIdentityOAuth.body.authorizationUrl);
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
  assert.equal(jiraAuthUrl.searchParams.get('scope'), 'read:jira-work offline_access');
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
    'read:jira-work write:jira-work offline_access',
  );
  const stateDatabase = new DatabaseSync(join(api.temporaryDirectory, 'cactos.sqlite3'));
  assert.ok(
    stateDatabase
      .prepare("SELECT state_hash FROM taskhub_oauth_states WHERE provider = 'jira_write'")
      .get(),
  );
  const adminUserId = stateDatabase
    .prepare("SELECT id FROM users WHERE email = 'admin@example.test'")
    .get().id;
  const insertJiraConnection = stateDatabase.prepare(
    'INSERT INTO taskhub_connections (id, user_id, provider, label, external_account_id, scopes_json, access_token_ciphertext, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const timestamp = new Date().toISOString();
  insertJiraConnection.run(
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
  insertJiraConnection.run(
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
  stateDatabase.close();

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
    await fetch(`${api.baseUrl}/api/admin/users?q=admin%40example.test`, { headers: authHeaders }),
  );
  assert.equal(searchedUsers.status, 200);
  assert.equal(searchedUsers.body.query, 'admin@example.test');
  assert.equal(searchedUsers.body.users.length, 1);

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

  const database = new DatabaseSync(join(api.temporaryDirectory, 'cactos.sqlite3'));
  const sessionId = database
    .prepare('SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1')
    .get().id;
  const now = Date.now();
  const priorExpiry = new Date(now + 86_400_000).toISOString();
  database.prepare('UPDATE sessions SET expires_at=? WHERE id=?').run(priorExpiry, sessionId);

  const renewed = await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:5173' },
    body: '{}',
  });
  assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get('set-cookie') ?? '', /HttpOnly/);
  assert.match(renewed.headers.get('set-cookie') ?? '', /Max-Age=2[0-9]{6}/);
  const renewedExpiry = database
    .prepare('SELECT expires_at FROM sessions WHERE id=?')
    .get(sessionId).expires_at;
  assert.ok(Date.parse(renewedExpiry) > Date.parse(priorExpiry) + 20 * 86_400_000);

  const createdAt = new Date(Date.now() - 89 * 86_400_000).toISOString();
  database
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
    database.prepare('SELECT expires_at FROM sessions WHERE id=?').get(sessionId).expires_at,
  );
  assert.ok(cappedExpiry <= absoluteLimit);
  assert.ok(cappedExpiry > absoluteLimit - 2_000);

  database
    .prepare('UPDATE sessions SET created_at=? WHERE id=?')
    .run(new Date(Date.now() - 91 * 86_400_000).toISOString(), sessionId);
  const beyondAbsoluteLimit = await fetch(`${api.baseUrl}/api/auth/heartbeat`, {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:5173' },
    body: '{}',
  });
  assert.equal(beyondAbsoluteLimit.status, 401);
  database.close();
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

test('MFA administrativo é individual, cifrado, recuperável uma vez e protegido contra brute force', async (t) => {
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

  const database = new DatabaseSync(join(api.temporaryDirectory, 'cactos.sqlite3'));
  const secondAdminPassword = 'another-admin-password-123';
  const secondAdminSalt = randomBytes(16).toString('hex');
  const secondAdminHash = `scrypt$${secondAdminSalt}$${scryptSync(secondAdminPassword, secondAdminSalt, 64).toString('hex')}`;
  database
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
  const firstFactor = database
    .prepare(
      'SELECT secret_ciphertext FROM admin_mfa_factors WHERE user_id=(SELECT id FROM users WHERE email=?)',
    )
    .get('admin@example.test').secret_ciphertext;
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

  database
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
  database
    .prepare(
      'UPDATE admin_mfa_sessions SET verified_until=? WHERE user_id=(SELECT id FROM users WHERE email=?)',
    )
    .run(new Date(Date.now() - 60_000).toISOString(), 'admin@example.test');
  const reusedRecovery = await readResponse(
    await fetch(`${api.baseUrl}/api/admin/metrics`, { headers: recoveryHeaders }),
  );
  assert.equal(reusedRecovery.status, 401, 'código de recuperação só pode ser utilizado uma vez');
  database.prepare('DELETE FROM admin_mfa_attempts').run();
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
  database.close();
});

test('produção exige chave de cifragem MFA mesmo com flag desligada e ignora o antigo segredo global', async (t) => {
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

test('MFA individual falha fechado sem aplicar migração automaticamente', async (t) => {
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
  const database = new DatabaseSync(join(api.temporaryDirectory, 'cactos.sqlite3'));
  const factorTable = database
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='admin_mfa_factors'")
    .get();
  assert.equal(factorTable, undefined, 'o serviço não deve executar a migração no startup');
  database.close();
});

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
