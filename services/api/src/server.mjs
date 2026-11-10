import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isUniqueViolation, openDatabase } from './db.mjs';
import { createEmailDeliverer } from './email.mjs';
import { createJwksCache, verifyGoogleIdToken } from './oidc.mjs';
import { URL } from 'node:url';
import {
  readReleaseManifest,
  readTauriUpdaterManifest,
  validateReleaseManifest,
} from './release-manifest.mjs';
import { buildJiraAuthorizationUrl, buildTaskHubTokenRequest } from './taskhub-oauth.mjs';
import { githubOAuthProfile } from './oauth-profiles.mjs';
import {
  applyJiraTransition,
  jiraTransitionEndpoint,
  normalizeJiraTransitions,
  jiraRateLimitError,
  syncJiraTaskHub,
  verifyJiraIssueContainer,
} from './taskhub-jira.mjs';
import { buildTaskHubActionRequest } from './taskhub-actions.mjs';
import { artifactDownloadFilename, claimDownloadGrant } from './download-grants.mjs';
import { createGithubReleaseSource } from './github-releases.mjs';
import { createRateLimiter } from './rate-limit.mjs';
import {
  LINEAR_GRAPHQL_ENDPOINT,
  LINEAR_ISSUES_QUERY,
  LINEAR_PROJECTS_QUERY,
  LINEAR_TEAMS_QUERY,
  linearGraphqlError,
  linearIssuesFilter,
  normalizeLinearTask,
} from './taskhub-linear.mjs';
import {
  normalizeTrelloTasks,
  trelloBoardDetailsEndpoint,
  trelloMemberBoardsEndpoint,
} from './taskhub-trello.mjs';
import { ensureTenancySchema, handleTenancyRoute } from './tenancy.mjs';
import {
  decryptTaskHubSecret,
  encryptTaskHubSecret,
  reencryptTaskHubConnections,
  taskHubKeys,
} from './taskhub-crypto.mjs';

// Heroku (e similares) injeta PORT e exige escutar em todas as interfaces.
const port = Number(process.env.CACTOS_API_PORT ?? process.env.PORT ?? 8787);
const host = process.env.CACTOS_API_HOST ?? (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const trustProxy = process.env.CACTOS_TRUST_PROXY === 'true';
const publicReleaseSource = process.env.CACTOS_PUBLIC_RELEASE_REPO
  ? createGithubReleaseSource(process.env.CACTOS_PUBLIC_RELEASE_REPO)
  : null;
const allowedOrigins = new Set(
  (process.env.CACTOS_ALLOWED_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);
const emailDelivery = createEmailDeliverer();
const emailDeliveryConfigured = emailDelivery.configured;
const webBaseUrl = String(process.env.CACTOS_WEB_BASE_URL ?? 'http://localhost:5173').replace(
  /\/$/,
  '',
);
const sessionDays = 30;
const sessionAbsoluteDays = 90;
const verificationHours = 24;
const resetHours = 1;
const grantMinutes = 10;
const adminMfaRequired =
  process.env.CACTOS_ADMIN_MFA_REQUIRED === 'true' || process.env.NODE_ENV === 'production';
const rateLimiter = createRateLimiter();
const oauthLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30, maxEntries: 5_000 });
const RECENT_AUTH_MS = 15 * 60_000;
const loginAttemptLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  maxRequests: 10,
  maxEntries: 5_000,
});
const notionApiVersion = String(process.env.CACTOS_NOTION_API_VERSION ?? '2026-03-11').trim();
const termsVersion = '2026-10-24';
const privacyVersion = '2026-10-24';
const allowedEventTypes = new Set([
  'landing.viewed',
  'account.created',
  'auth.login',
  'auth.oauth.login',
  'download.authorized',
  'download.started',
  'download.completed',
  'download.failed',
  'app.first_open',
  'onboarding.completed',
  'usage.active',
  'auth.oauth.link',
  'auth.oauth.unlink',
  'auth.oauth.failed',
  'taskhub.connected',
  'taskhub.disconnected',
  'taskhub.sync',
  'taskhub.action',
  'session.heartbeat',
  'health.api',
  'error.sanitized',
]);

const db = await openDatabase();
await db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    email_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    blocked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS one_time_tokens (
    token_hash TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS telemetry_events (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL,
    platform TEXT,
    version TEXT,
    source TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS download_grants (
    token_hash TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    arch TEXT NOT NULL,
    version TEXT NOT NULL,
    artifact_url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS admin_actions (
    id TEXT PRIMARY KEY NOT NULL,
    admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    target_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_mfa_attempts (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_hash TEXT NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    window_started_at TEXT NOT NULL,
    locked_until TEXT,
    PRIMARY KEY (user_id, source_hash)
  );
  CREATE TABLE IF NOT EXISTS release_drafts (
    id TEXT PRIMARY KEY NOT NULL,
    version TEXT NOT NULL,
    changelog TEXT NOT NULL DEFAULT '',
    announcement TEXT NOT NULL DEFAULT '',
    manifest_json TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(provider, subject)
  );
  CREATE TABLE IF NOT EXISTS consent_records (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    consent_type TEXT NOT NULL,
    version TEXT NOT NULL,
    source TEXT NOT NULL,
    accepted_at TEXT NOT NULL,
    UNIQUE(user_id, consent_type, version)
  );
  CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS desktop_oauth_states (
    state_hash TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    return_to TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS desktop_auth_codes (
    code_hash TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS taskhub_connections (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    label TEXT NOT NULL,
    external_account_id TEXT,
    scopes_json TEXT NOT NULL DEFAULT '[]',
    access_token_ciphertext TEXT NOT NULL,
    refresh_token_ciphertext TEXT,
    token_expires_at TEXT,
    status TEXT NOT NULL DEFAULT 'connected',
    last_sync_at TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, provider, external_account_id)
  );
  CREATE TABLE IF NOT EXISTS taskhub_oauth_states (
    state_hash TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    code_verifier TEXT,
    redirect_uri TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_active ON sessions(expires_at, revoked_at, last_seen_at);
  CREATE INDEX IF NOT EXISTS idx_events_created ON telemetry_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_events_type ON telemetry_events(event_type, created_at);
  CREATE INDEX IF NOT EXISTS idx_taskhub_connections_user ON taskhub_connections(user_id, provider, status);
`);

await ensureTenancySchema(db);

// Acompanhamento do fluxo OAuth do Task Hub (cliente consulta o resultado real em vez de presumir).
async function ensureColumn(table, column, definition) {
  if (db.dialect === 'postgres') {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
    return;
  }
  const columns = (await db.prepare(`PRAGMA table_info(${table})`).all()).map((row) => row.name);
  if (!columns.includes(column))
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
await ensureColumn('taskhub_connections', 'account_name', 'TEXT');
await ensureColumn('taskhub_oauth_states', 'flow_id', 'TEXT');
await ensureColumn('taskhub_oauth_states', 'status', "TEXT NOT NULL DEFAULT 'pending'");
await ensureColumn('taskhub_oauth_states', 'error_code', 'TEXT');
await ensureColumn('taskhub_oauth_states', 'reconnect_connection_id', 'TEXT');
await ensureColumn('taskhub_oauth_states', 'expected_external_account_id', 'TEXT');
// Login social (conta Cactos): perfil do provedor, vínculo e proteção do retorno ao desktop.
await ensureColumn('users', 'password_set', 'INTEGER NOT NULL DEFAULT 1');
await ensureColumn('users', 'avatar_url', 'TEXT');
await ensureColumn('oauth_accounts', 'login', 'TEXT');
await ensureColumn('oauth_accounts', 'display_name', 'TEXT');
await ensureColumn('oauth_accounts', 'avatar_url', 'TEXT');
await ensureColumn('oauth_accounts', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
await ensureColumn('oauth_accounts', 'last_login_at', 'TEXT');
await ensureColumn('oauth_states', 'nonce', 'TEXT');
await ensureColumn('oauth_states', 'link_user_id', 'TEXT');
await ensureColumn('oauth_states', 'binding_hash', 'TEXT');
await ensureColumn('desktop_oauth_states', 'nonce', 'TEXT');
await ensureColumn('desktop_oauth_states', 'desktop_challenge', 'TEXT');
await ensureColumn('desktop_auth_codes', 'desktop_challenge', 'TEXT');
await db.exec(
  'CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id, provider)',
);
await db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_taskhub_oauth_flow ON taskhub_oauth_states(flow_id) WHERE flow_id IS NOT NULL',
);
// No Postgres o esquema do MFA administrativo é aplicado na subida (no SQLite continua sendo migração manual).
if (db.dialect === 'postgres') {
  const migration = await readFile(
    resolve(import.meta.dirname, '../migrations/001_admin_mfa_individual.sql'),
    'utf8',
  );
  await db.exec(migration.replace(/^PRAGMA .*$/gm, ''));
}

const now = () => new Date();
const iso = (date = now()) => date.toISOString();
const future = (milliseconds) => iso(new Date(Date.now() + milliseconds));
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const normalizeEmail = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const isPassword = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 256;
const json = (value) => JSON.stringify(value);

function googleEndpoints() {
  const override =
    process.env.NODE_ENV === 'test'
      ? String(process.env.CACTOS_TEST_GOOGLE_ORIGIN ?? '').trim()
      : '';
  return override
    ? {
        auth: `${override}/o/oauth2/v2/auth`,
        token: `${override}/token`,
        jwks: `${override}/certs`,
      }
    : {
        auth: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        jwks: 'https://www.googleapis.com/oauth2/v3/certs',
      };
}
const googleJwks = createJwksCache(() => fetchJson(googleEndpoints().jwks));

function oauthProviderConfig(provider) {
  if (provider === 'google') {
    const clientId = String(process.env.CACTOS_GOOGLE_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_GOOGLE_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_GOOGLE_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    const endpoints = googleEndpoints();
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: endpoints.auth,
      tokenEndpoint: endpoints.token,
      scope: 'openid email profile',
    };
  }
  if (provider === 'github') {
    const clientId = String(process.env.CACTOS_GITHUB_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_GITHUB_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_GITHUB_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: `${githubOrigin()}/login/oauth/authorize`,
      tokenEndpoint: `${githubOrigin()}/login/oauth/access_token`,
      // `/user` devolve o perfil público sem escopo; `user:email` basta para ler e-mails verificados.
      scope: 'user:email',
      userInfoEndpoint: `${githubApiOrigin()}/user`,
    };
  }
  return null;
}

function taskHubTokenKey() {
  return taskHubKeys().current;
}

/** Origem do GitHub; só em NODE_ENV=test pode apontar para um servidor falso. */
function githubOrigin() {
  const override =
    process.env.NODE_ENV === 'test'
      ? String(process.env.CACTOS_TEST_GITHUB_ORIGIN ?? '').trim()
      : '';
  return override || 'https://github.com';
}
function githubApiOrigin() {
  const override =
    process.env.NODE_ENV === 'test'
      ? String(process.env.CACTOS_TEST_GITHUB_API_ORIGIN ?? '').trim()
      : '';
  return override || 'https://api.github.com';
}

function taskHubProviderConfig(provider) {
  if (provider === 'github') {
    const clientId = String(process.env.CACTOS_TASKHUB_GITHUB_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_TASKHUB_GITHUB_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_TASKHUB_GITHUB_REDIRECT_URI ?? '').trim();
    const scope = String(
      process.env.CACTOS_TASKHUB_GITHUB_SCOPE ?? 'read:user user:email repo read:project',
    ).trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: 'https://github.com/login/oauth/authorize',
      tokenEndpoint: `${githubOrigin()}/login/oauth/access_token`,
      scope,
      pkce: true,
    };
  }
  if (provider === 'trello') {
    const clientId = String(process.env.CACTOS_TRELLO_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_TRELLO_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_TRELLO_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    const scope = String(
      process.env.CACTOS_TRELLO_SCOPE ?? 'read:board:trello read:member:trello offline_access',
    ).trim();
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: 'https://auth.atlassian.com/authorize',
      tokenEndpoint: 'https://auth.atlassian.com/oauth/token',
      scope,
      pkce: true,
    };
  }
  if (provider === 'notion') {
    const clientId = String(process.env.CACTOS_NOTION_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_NOTION_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_NOTION_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: 'https://api.notion.com/v1/oauth/authorize',
      tokenEndpoint: 'https://api.notion.com/v1/oauth/token',
      scope: '',
      pkce: false,
    };
  }
  if (provider === 'linear') {
    const clientId = String(process.env.CACTOS_TASKHUB_LINEAR_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_TASKHUB_LINEAR_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_TASKHUB_LINEAR_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: 'https://linear.app/oauth/authorize',
      tokenEndpoint: 'https://api.linear.app/oauth/token',
      scope: String(process.env.CACTOS_TASKHUB_LINEAR_SCOPE ?? 'read').trim() || 'read',
      pkce: true,
    };
  }
  if (provider === 'jira') {
    const clientId = String(process.env.CACTOS_TASKHUB_JIRA_CLIENT_ID ?? '').trim();
    const clientSecret = String(process.env.CACTOS_TASKHUB_JIRA_CLIENT_SECRET ?? '').trim();
    const redirectUri = String(process.env.CACTOS_TASKHUB_JIRA_REDIRECT_URI ?? '').trim();
    if (!clientId || !clientSecret || !redirectUri) return null;
    const writeAuthorizationAvailable = process.env.CACTOS_TASKHUB_JIRA_WRITE_ENABLED === 'true';
    return {
      provider,
      clientId,
      clientSecret,
      redirectUri,
      authorizationEndpoint: 'https://auth.atlassian.com/authorize',
      tokenEndpoint: 'https://auth.atlassian.com/oauth/token',
      scope: 'read:me read:jira-work offline_access',
      writeAuthorizationAvailable,
      writeScope: 'read:me read:jira-work write:jira-work offline_access',
      pkce: false,
    };
  }
  return null;
}

function taskHubProviderLabel(provider) {
  const labels = {
    github: 'GitHub Issues / Projects',
    trello: 'Trello',
    notion: 'Notion',
    linear: 'Linear',
    jira: 'Jira Cloud (leitura)',
  };
  return labels[provider] ?? provider;
}

async function taskHubAuthorizationUrl(
  config,
  userId,
  { jiraWriteAccess = false, reconnectConnectionId = null, expectedExternalAccountId = null } = {},
) {
  const state = newToken();
  const verifier = config.pkce ? newToken() : null;
  const stateProvider =
    config.provider === 'jira' && jiraWriteAccess ? 'jira_write' : config.provider;
  const flowId = randomUUID();
  const expiresAt = future(10 * 60_000);
  await db
    .prepare(
      'INSERT INTO taskhub_oauth_states (state_hash, user_id, provider, code_verifier, redirect_uri, created_at, expires_at, flow_id, reconnect_connection_id, expected_external_account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      hashToken(state),
      userId,
      stateProvider,
      verifier,
      config.redirectUri,
      iso(),
      expiresAt,
      flowId,
      reconnectConnectionId,
      expectedExternalAccountId,
    );
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    state,
  });
  if (config.provider === 'jira') {
    return {
      url: buildJiraAuthorizationUrl(config, state, { writeAccess: jiraWriteAccess }),
      flowId,
      expiresAt,
    };
  } else if (config.provider === 'trello') {
    params.set('scope', config.scope);
    params.set('prompt', 'consent');
    params.set('code_challenge', pkceChallenge(verifier));
    params.set('code_challenge_method', 'S256');
  } else if (config.provider === 'notion') {
    params.set('owner', 'user');
  } else if (config.provider === 'linear') {
    params.set('scope', config.scope);
    params.set('code_challenge', pkceChallenge(verifier));
    params.set('code_challenge_method', 'S256');
  } else {
    params.set('scope', config.scope);
    if (config.pkce) {
      params.set('code_challenge', pkceChallenge(verifier));
      params.set('code_challenge_method', 'S256');
    }
  }
  return { url: `${config.authorizationEndpoint}?${params}`, flowId, expiresAt };
}

async function exchangeTaskHubCode(config, code, stateRow) {
  const request = buildTaskHubTokenRequest(config, {
    grantType: 'authorization_code',
    code,
    redirectUri: config.redirectUri,
    codeVerifier: stateRow.code_verifier,
  });
  const token = await fetchJson(config.tokenEndpoint, { method: 'POST', ...request });
  if (!token.access_token) throw new Error('taskhub_missing_access_token');
  return token;
}

async function taskHubAccount(config, accessToken) {
  if (config.provider === 'github') {
    const profile = await fetchJson(`${githubApiOrigin()}/user`, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
        'user-agent': 'Cactos-IDE',
      },
    });
    return {
      id: String(profile.login ?? profile.id),
      label: String(profile.login ?? profile.name ?? profile.id),
      name: profile.name ? String(profile.name).slice(0, 120) : null,
      metadata: { login: String(profile.login ?? '') },
    };
  }
  if (config.provider === 'trello') {
    const profile = await fetchJson(
      'https://api.trello.com/1/members/me?fields=id,fullName,username,url',
      { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } },
    );
    return {
      id: String(profile.id),
      label: String(profile.fullName ?? profile.username ?? profile.id),
      metadata: { username: String(profile.username ?? '') },
    };
  }
  if (config.provider === 'linear') {
    const profile = await fetchJson(LINEAR_GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: 'query CactosViewer { viewer { id name email } }' }),
      signal: AbortSignal.timeout(15_000),
    });
    const error = linearGraphqlError(profile);
    if (error) throw error;
    const viewer = profile.data?.viewer;
    if (!viewer?.id) throw new Error('linear_viewer_missing');
    return {
      id: String(viewer.id),
      label: String(viewer.name ?? viewer.email ?? viewer.id),
      metadata: {},
    };
  }
  if (config.provider === 'jira') {
    const headers = { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
    const [profile, resources] = await Promise.all([
      fetchJson('https://api.atlassian.com/me', { headers }),
      fetchJson('https://api.atlassian.com/oauth/token/accessible-resources', { headers }),
    ]);
    if (!profile?.account_id) throw new Error('jira_account_identity_missing');
    const sites = Array.isArray(resources) ? resources : [];
    return {
      id: String(profile.account_id),
      label: String(
        profile.name ??
          profile.nickname ??
          (sites.length ? sites.map((site) => String(site.name ?? site.id)).join(', ') : profile.account_id),
      ),
      name: profile.name ? String(profile.name).slice(0, 120) : null,
      metadata: { siteCount: sites.length, accountType: String(profile.account_type ?? '') },
    };
  }
  const profile = await fetchJson('https://api.notion.com/v1/users/me', {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
      'Notion-Version': notionApiVersion,
    },
  });
  const name = profile.name ?? profile.person?.email ?? profile.id;
  return {
    id: String(profile.id),
    label: String(name),
    metadata: {
      workspaceId: String(profile.workspace_id ?? ''),
      workspaceName: String(profile.workspace_name ?? ''),
    },
  };
}

async function refreshTaskHubConnection(connection) {
  const config = taskHubProviderConfig(connection.provider);
  if (!config || !connection.refresh_token_ciphertext) return connection;
  const expiresAt = connection.token_expires_at ? Date.parse(connection.token_expires_at) : 0;
  if (expiresAt > Date.now() + 60_000) return connection;
  const refreshToken = decryptTaskHubSecret(connection.refresh_token_ciphertext);
  const request = buildTaskHubTokenRequest(config, { grantType: 'refresh_token', refreshToken });
  const token = await fetchJson(config.tokenEndpoint, { method: 'POST', ...request });
  if (!token.access_token) throw new Error('taskhub_refresh_missing_access_token');
  const nextRefresh = token.refresh_token ?? refreshToken;
  const expiresAtNext = token.expires_in ? future(Number(token.expires_in) * 1000) : null;
  await db
    .prepare(
      "UPDATE taskhub_connections SET access_token_ciphertext = ?, refresh_token_ciphertext = ?, token_expires_at = ?, status = 'connected', error = NULL, updated_at = ? WHERE id = ?",
    )
    .run(
      encryptTaskHubSecret(token.access_token),
      encryptTaskHubSecret(nextRefresh),
      expiresAtNext,
      iso(),
      connection.id,
    );
  return {
    ...connection,
    access_token_ciphertext: encryptTaskHubSecret(token.access_token),
    refresh_token_ciphertext: encryptTaskHubSecret(nextRefresh),
    token_expires_at: expiresAtNext,
  };
}

async function taskHubFetch(connection, url, options = {}) {
  const current = await refreshTaskHubConnection(connection);
  const accessToken = decryptTaskHubSecret(current.access_token_ciphertext);
  const response = await fetch(url, {
    ...options,
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: current.provider === 'github' ? 'application/vnd.github+json' : 'application/json',
      ...(options.headers ?? {}),
      ...(current.provider === 'github'
        ? { 'x-github-api-version': '2026-03-10', 'user-agent': 'Cactos-IDE' }
        : {}),
      ...(current.provider === 'notion' ? { 'Notion-Version': notionApiVersion } : {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const jiraError =
      current.provider === 'jira'
        ? jiraRateLimitError(response.status, response.headers, body)
        : null;
    if (jiraError) throw jiraError;
    if (current.provider === 'linear') {
      const linearError = linearGraphqlError(body, response.headers);
      if (linearError) throw linearError;
    }
    const error = new Error(
      `${current.provider}_${response.status}_${body.code ?? body.error ?? 'api_error'}`,
    );
    error.status = response.status;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  return { body, headers: response.headers, connection: current };
}

async function taskHubLinearGraphql(connection, query, variables) {
  const result = await taskHubFetch(connection, LINEAR_GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const error = linearGraphqlError(result.body, result.headers);
  if (error) throw error;
  if (!result.body?.data)
    throw Object.assign(new Error('linear_graphql_data_missing'), { status: 502 });
  return { data: result.body.data, connection: result.connection };
}

async function fetchLinearTaskHub(connection, selectedContainerId) {
  let currentConnection = connection;
  let paginationComplete = true;
  const warnings = [];
  const fetchConnection = async (query, field) => {
    const nodes = [];
    let after = null;
    for (let page = 0; page < 20; page += 1) {
      const result = await taskHubLinearGraphql(currentConnection, query, { after });
      currentConnection = result.connection;
      const connectionData = result.data?.[field];
      if (!connectionData || !Array.isArray(connectionData.nodes))
        throw Object.assign(new Error('linear_connection_shape_invalid'), { status: 502 });
      nodes.push(...connectionData.nodes);
      const pageInfo = connectionData.pageInfo;
      if (!pageInfo?.hasNextPage) return nodes;
      if (!pageInfo.endCursor) {
        paginationComplete = false;
        warnings.push({
          code: `linear_${field}_cursor_missing`,
          message:
            'Linear informou mais resultados sem cursor de continuação; a lista pode estar incompleta.',
        });
        return nodes;
      }
      after = String(pageInfo.endCursor);
      if (page === 19) {
        paginationComplete = false;
        warnings.push({
          code: `linear_${field}_limit_reached`,
          message:
            'A lista Linear excedeu o limite operacional de 1.000 itens por sincronização; refine a seleção ou sincronize novamente mais tarde.',
        });
      }
    }
    return nodes;
  };

  const teams = await fetchConnection(LINEAR_TEAMS_QUERY, 'teams');
  const projects = await fetchConnection(LINEAR_PROJECTS_QUERY, 'projects');
  const containers = [
    ...teams.map((team) => ({
      id: String(team.id),
      provider: 'linear',
      externalId: String(team.id),
      type: 'team',
      title: `${team.name ?? team.id} (${team.key ?? 'team'})`,
      externalUrl: null,
    })),
    ...projects.map((project) => ({
      id: String(project.id),
      provider: 'linear',
      externalId: String(project.id),
      type: 'project',
      title: String(project.name ?? project.id),
      externalUrl: project.url ?? null,
    })),
  ];

  const tasks = [];
  if (selectedContainerId) {
    const selected = containers.find((container) => container.id === selectedContainerId);
    if (!selected) throw Object.assign(new Error('linear_container_not_found'), { status: 404 });
    const filter = linearIssuesFilter({ id: selected.externalId, type: selected.type });
    let after = null;
    for (let page = 0; page < 20; page += 1) {
      const result = await taskHubLinearGraphql(currentConnection, LINEAR_ISSUES_QUERY, {
        filter,
        after,
      });
      currentConnection = result.connection;
      const issueConnection = result.data?.issues;
      if (!issueConnection || !Array.isArray(issueConnection.nodes))
        throw Object.assign(new Error('linear_issues_shape_invalid'), { status: 502 });
      tasks.push(
        ...issueConnection.nodes
          .map((issue) => normalizeLinearTask(issue, connection.id, selected.id))
          .filter(Boolean),
      );
      const pageInfo = issueConnection.pageInfo;
      if (!pageInfo?.hasNextPage) break;
      if (!pageInfo.endCursor) {
        paginationComplete = false;
        warnings.push({
          code: 'linear_issue_cursor_missing',
          message:
            'Linear informou mais issues sem cursor de continuação; a lista pode estar incompleta.',
        });
        break;
      }
      after = String(pageInfo.endCursor);
      if (page === 19) {
        paginationComplete = false;
        warnings.push({
          code: 'linear_issue_limit_reached',
          message:
            'A consulta de issues excedeu o limite operacional de 1.000 itens; os resultados podem estar incompletos.',
        });
      }
    }
  }

  return { connection: currentConnection, containers, tasks, paginationComplete, warnings };
}

function taskHubConnectionScopes(connection) {
  try {
    const scopes = JSON.parse(connection.scopes_json ?? '[]');
    return Array.isArray(scopes) ? scopes.map((scope) => String(scope)) : [];
  } catch {
    return [];
  }
}

function taskHubWriteScopeError(provider, scopes) {
  if (provider === 'jira' && !scopes.includes('write:jira-work'))
    return 'A conexão Jira não possui write:jira-work; reconecte explicitamente para autorizar transições de status.';
  if (provider === 'trello' && !scopes.includes('write:board:trello'))
    return 'A conexão Trello não possui write:board:trello; reconecte com esse escopo habilitado no cliente oficial.';
  if (
    provider === 'github' &&
    scopes.length > 0 &&
    !scopes.some((scope) => ['repo', 'public_repo'].includes(scope))
  )
    return 'A conexão GitHub não possui escopo de escrita em repositórios.';
  return null;
}

function githubProjectWriteScopeError(scopes) {
  if (scopes.length > 0 && !scopes.includes('project'))
    return 'A conexão GitHub não possui o escopo project, necessário para atualizar status do Projects v2; reconecte com esse escopo habilitado no cliente oficial.';
  return null;
}

function githubProjectIdFromContainer(value) {
  const containerId = String(value ?? '').trim();
  if (!containerId) return null;
  const projectId = containerId.startsWith('github-project:')
    ? containerId.split(':').at(-1)
    : containerId;
  return /^[A-Za-z0-9_:-]{8,200}$/.test(projectId ?? '') ? projectId : null;
}

function githubProjectStatusQuery() {
  return `query($projectId:ID!, $cursor:String) {
    node(id:$projectId) {
      ... on ProjectV2 {
        fields(first:100) {
          nodes {
            __typename
            id
            name
            ... on ProjectV2SingleSelectField { options { id name } }
          }
        }
        items(first:100, after:$cursor) {
          nodes {
            id
            content {
              ... on Issue { id }
              ... on PullRequest { id }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }`;
}

async function updateGithubProjectStatus(connection, projectId, contentId, requestedValue) {
  let cursor = null;
  let project = null;
  let item = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await taskHubGraphql(connection, githubProjectStatusQuery(), {
      projectId,
      cursor,
    });
    project = result.body.node;
    if (!project) throw Object.assign(new Error('github_project_not_found'), { status: 404 });
    item = (project.items?.nodes ?? []).find(
      (candidate) => String(candidate.content?.id ?? '') === String(contentId),
    );
    if (item) {
      connection = result.connection;
      break;
    }
    const pageInfo = project.items?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) {
      connection = result.connection;
      break;
    }
    cursor = pageInfo.endCursor;
    connection = result.connection;
    if (page === 19) throw Object.assign(new Error('github_project_items_limit'), { status: 400 });
  }
  if (!item) throw Object.assign(new Error('github_project_item_not_found'), { status: 404 });
  const statusField = (project.fields?.nodes ?? []).find(
    (field) =>
      ['status', 'state'].some((name) =>
        String(field.name ?? '')
          .toLowerCase()
          .includes(name),
      ) &&
      Array.isArray(field.options) &&
      field.options.length > 0,
  );
  if (!statusField)
    throw Object.assign(new Error('github_project_status_field_not_found'), { status: 400 });
  const value = String(requestedValue ?? '')
    .trim()
    .toLowerCase();
  const option = statusField.options.find(
    (candidate) =>
      String(candidate.name ?? '')
        .trim()
        .toLowerCase() === value,
  );
  if (!option)
    throw Object.assign(new Error('github_project_status_option_not_found'), { status: 400 });
  const mutation = `mutation($projectId:ID!, $itemId:ID!, $fieldId:ID!, $optionId:String!) {
    updateProjectV2ItemFieldValue(input:{projectId:$projectId, itemId:$itemId, fieldId:$fieldId, value:{singleSelectOptionId:$optionId}}) {
      projectV2Item { id }
    }
  }`;
  const result = await taskHubGraphql(connection, mutation, {
    projectId,
    itemId: item.id,
    fieldId: statusField.id,
    optionId: option.id,
  });
  if (!result.body.updateProjectV2ItemFieldValue?.projectV2Item)
    throw Object.assign(new Error('github_project_status_update_failed'), { status: 502 });
  return result.connection;
}

function notionWritableProperty(page, requestedName, requestedType) {
  const properties = page?.properties && typeof page.properties === 'object' ? page.properties : {};
  const entries = Object.entries(properties);
  const requested = String(requestedName ?? '')
    .trim()
    .toLowerCase();
  const candidate = entries.find(([name, property]) => {
    if (!['status', 'select'].includes(property?.type)) return false;
    if (requested) return name.toLowerCase() === requested;
    return name.toLowerCase().includes('status') || name.toLowerCase().includes('state');
  });
  if (!candidate) return null;
  if (requestedType && candidate[1]?.type !== requestedType) return null;
  return { name: candidate[0], type: candidate[1]?.type };
}

async function taskHubGraphql(connection, query, variables = {}) {
  const current = await refreshTaskHubConnection(connection);
  const accessToken = decryptTaskHubSecret(current.access_token_ciphertext);
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2026-03-10',
      'user-agent': 'Cactos-IDE',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`github_${response.status}_${body.message ?? 'api_error'}`);
    error.status = response.status;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    const error = new Error(
      `github_graphql_${body.errors.map((item) => item.message ?? 'api_error').join('; ')}`,
    );
    error.status = 403;
    throw error;
  }
  return { body: body.data ?? {}, connection: current };
}

const githubProjectItemSelection = `
  id
  content {
    __typename
    ... on Issue { id number title body url state updatedAt assignees(first: 20) { nodes { login } } }
    ... on PullRequest { id number title body url state updatedAt assignees(first: 20) { nodes { login } } }
  }
  fieldValues(first: 30) {
    nodes {
      ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
      ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
      ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2Field { name } ... on ProjectV2SingleSelectField { name } ... on ProjectV2IterationField { name } ... on ProjectV2MultiSelectField { name } } }
    }
  }`;

function githubProjectsPageQuery() {
  return `query($cursor:String) {
    viewer {
      login
      projectsV2(first: 50, after: $cursor) {
        nodes {
          id number title url
          items(first: 100) {
            nodes { ${githubProjectItemSelection} }
            pageInfo { hasNextPage endCursor }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;
}

function githubProjectItemsPageQuery() {
  return `query($projectId:ID!, $cursor:String) {
    node(id: $projectId) {
      ... on ProjectV2 {
        items(first: 100, after: $cursor) {
          nodes { ${githubProjectItemSelection} }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }`;
}

async function fetchGithubRepositories(connection) {
  let current = connection;
  const repositories = [];
  let complete = true;
  for (let page = 1; page <= 20; page += 1) {
    const result = await taskHubFetch(
      current,
      `https://api.github.com/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`,
    );
    current = result.connection;
    const items = Array.isArray(result.body) ? result.body : [];
    repositories.push(...items);
    if (items.length < 100) break;
    if (page === 20) complete = false;
  }
  return { repositories, complete, connection: current };
}

async function fetchGithubProjects(connection) {
  let current = connection;
  let cursor = null;
  let account = null;
  let complete = true;
  const projects = [];
  for (let page = 0; page < 20; page += 1) {
    const result = await taskHubGraphql(current, githubProjectsPageQuery(), { cursor });
    current = result.connection;
    const projectsConnection = result.body?.viewer?.projectsV2;
    account = String(result.body?.viewer?.login ?? account ?? '');
    for (const source of Array.isArray(projectsConnection?.nodes) ? projectsConnection.nodes : []) {
      const items = { nodes: [...(source.items?.nodes ?? [])] };
      let itemCursor = source.items?.pageInfo?.endCursor ?? null;
      let itemHasNext = Boolean(source.items?.pageInfo?.hasNextPage);
      for (let itemPage = 0; itemHasNext && itemPage < 20; itemPage += 1) {
        if (!itemCursor) {
          complete = false;
          break;
        }
        const next = await taskHubGraphql(current, githubProjectItemsPageQuery(), {
          projectId: source.id,
          cursor: itemCursor,
        });
        current = next.connection;
        const nextItems = next.body?.node?.items;
        items.nodes.push(...(nextItems?.nodes ?? []));
        itemHasNext = Boolean(nextItems?.pageInfo?.hasNextPage);
        itemCursor = nextItems?.pageInfo?.endCursor ?? null;
        if (itemHasNext && itemPage === 19) complete = false;
      }
      projects.push({ ...source, items });
    }
    const hasNext = Boolean(projectsConnection?.pageInfo?.hasNextPage);
    if (!hasNext) break;
    cursor = projectsConnection?.pageInfo?.endCursor ?? null;
    if (!cursor) {
      complete = false;
      break;
    }
    if (page === 19) complete = false;
  }
  return { account, projects, complete, connection: current };
}

function githubTaskPriority(issue) {
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  return (
    labels.find((label) =>
      String(label?.name ?? '')
        .toLowerCase()
        .includes('priority'),
    )?.name ?? null
  );
}

function taskHubGithubIssueTasks(payload, connectionId, containerId) {
  return (Array.isArray(payload) ? payload : [])
    .filter((issue) => !issue.pull_request)
    .map((issue) => ({
      provider: 'github',
      connectionId,
      externalId: containerId.includes('/')
        ? `${containerId}#${issue.number}`
        : String(issue.number),
      externalUrl: issue.html_url ?? null,
      containerId,
      title: String(issue.title ?? `Issue #${issue.number}`),
      description: issue.body ? String(issue.body) : null,
      status: issue.state === 'closed' ? 'closed' : 'open',
      priority: githubTaskPriority(issue),
      assignees: Array.isArray(issue.assignees)
        ? issue.assignees
            .map((assignee) => String(assignee.login ?? assignee.id ?? ''))
            .filter(Boolean)
        : [],
      dueAt: issue.milestone?.due_on ?? null,
      updatedAt: String(issue.updated_at ?? new Date(0).toISOString()),
      capabilities: ['read', 'assignees', ...(issue.milestone?.due_on ? ['due-date'] : [])],
    }));
}

function githubProjectFieldValue(fields, names) {
  return (
    (Array.isArray(fields) ? fields : []).find((field) =>
      names.some((name) =>
        String(field?.field?.name ?? '')
          .toLowerCase()
          .includes(name),
      ),
    )?.name ??
    (Array.isArray(fields) ? fields : []).find((field) =>
      names.some((name) =>
        String(field?.field?.name ?? '')
          .toLowerCase()
          .includes(name),
      ),
    )?.date ??
    (Array.isArray(fields) ? fields : []).find((field) =>
      names.some((name) =>
        String(field?.field?.name ?? '')
          .toLowerCase()
          .includes(name),
      ),
    )?.text ??
    null
  );
}

function taskHubGithubProjectTasks(project, connectionId) {
  const containerId = String(project.id);
  return (project.items?.nodes ?? []).flatMap((item) => {
    const content = item?.content;
    if (!content || !['Issue', 'PullRequest'].includes(String(content.__typename ?? ''))) return [];
    const statusValue = githubProjectFieldValue(item.fieldValues?.nodes, ['status', 'state']);
    const priority = githubProjectFieldValue(item.fieldValues?.nodes, ['priority']);
    const dueAt = githubProjectFieldValue(item.fieldValues?.nodes, ['due', 'date']);
    const normalized = String(statusValue ?? content.state ?? '').toLowerCase();
    const status =
      normalized.includes('done') ||
      normalized.includes('complete') ||
      normalized.includes('closed')
        ? 'done'
        : normalized.includes('progress') || normalized.includes('review')
          ? 'in_progress'
          : normalized.includes('block')
            ? 'blocked'
            : normalized
              ? 'open'
              : 'unknown';
    return [
      {
        provider: 'github',
        connectionId,
        externalId: String(content.id),
        externalUrl: content.url ?? null,
        containerId,
        title: `#${content.number} ${String(content.title ?? 'Item do projeto')}`,
        description: content.body ? String(content.body) : null,
        status,
        priority: priority == null ? null : String(priority),
        assignees: Array.isArray(content.assignees?.nodes)
          ? content.assignees.nodes.map((assignee) => String(assignee.login ?? '')).filter(Boolean)
          : [],
        dueAt: dueAt == null ? null : String(dueAt),
        updatedAt: String(content.updatedAt ?? new Date(0).toISOString()),
        capabilities: ['read', 'projects', 'status', 'assignees', ...(dueAt ? ['due-date'] : [])],
      },
    ];
  });
}

function notionPropertyValue(property) {
  if (!property || typeof property !== 'object') return null;
  if (property.type === 'title')
    return (
      property.title
        ?.map((item) => item.plain_text ?? '')
        .join('')
        .trim() || null
    );
  if (property.type === 'rich_text')
    return (
      property.rich_text
        ?.map((item) => item.plain_text ?? '')
        .join('')
        .trim() || null
    );
  if (property.type === 'select') return property.select?.name ?? null;
  if (property.type === 'status') return property.status?.name ?? null;
  if (property.type === 'date') return property.date?.start ?? null;
  if (property.type === 'people')
    return Array.isArray(property.people)
      ? property.people.map((person) => person.name ?? person.id).filter(Boolean)
      : [];
  if (property.type === 'number') return property.number == null ? null : String(property.number);
  return null;
}

function notionPageTask(page, connectionId, containerId) {
  const properties = page?.properties && typeof page.properties === 'object' ? page.properties : {};
  const entries = Object.entries(properties);
  const find = (types, names = []) => {
    const match = entries.find(
      ([name, property]) =>
        types.includes(property?.type) &&
        (names.length === 0 || names.some((candidate) => name.toLowerCase().includes(candidate))),
    );
    return match ? notionPropertyValue(match[1]) : null;
  };
  const title = find(['title']) ?? find(['rich_text'], ['title', 'name']) ?? 'Página sem título';
  const statusValue = find(['status', 'select'], ['status', 'state']);
  const statusNormalized = String(statusValue ?? '').toLowerCase();
  const status =
    statusNormalized.includes('done') || statusNormalized.includes('complete')
      ? 'done'
      : statusNormalized.includes('progress')
        ? 'in_progress'
        : statusNormalized.includes('block')
          ? 'blocked'
          : statusValue
            ? 'open'
            : 'unknown';
  const priority = find(['select', 'number'], ['priority', 'prioridade']);
  const dueAt = find(['date'], ['due', 'date', 'prazo']);
  const assignees = find(['people'], ['assignee', 'owner', 'respons']);
  return {
    provider: 'notion',
    connectionId,
    externalId: String(page.id),
    externalUrl: page.url ?? null,
    containerId,
    title: String(title),
    description: find(['rich_text'], ['description', 'desc', 'details']),
    status,
    priority: priority == null ? null : String(priority),
    assignees: Array.isArray(assignees) ? assignees.map(String) : [],
    dueAt: dueAt ?? null,
    updatedAt: String(page.last_edited_time ?? new Date(0).toISOString()),
    capabilities: [
      'read',
      ...(statusValue ? ['status'] : []),
      ...(priority != null ? ['projects'] : []),
      ...(dueAt ? ['due-date'] : []),
      ...(Array.isArray(assignees) && assignees.length ? ['assignees'] : []),
    ],
  };
}

function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function passwordMatches(password, stored) {
  const [, salt, expected] = String(stored).split('$');
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const DUMMY_LOGIN_PASSWORD_HASH = passwordHash(randomBytes(32).toString('base64url'));

function safeMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const allowed = new Set([
    'os',
    'arch',
    'version',
    'source',
    'provider',
    'result',
    'durationMs',
    'statusCode',
    'endpoint',
    'errorCode',
    'sampled',
  ]);
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, item]) => allowed.has(key) && ['string', 'number', 'boolean'].includes(typeof item),
      )
      .map(([key, item]) => [key, typeof item === 'string' ? item.slice(0, 120) : item])
      .slice(0, 12),
  );
}

function loadManifest() {
  const path = process.env.CACTOS_RELEASE_MANIFEST;
  if (!path) return null;
  return readReleaseManifest(resolve(path), { production: process.env.NODE_ENV === 'production' });
}

function loadUpdaterManifest() {
  const path = process.env.CACTOS_UPDATER_MANIFEST;
  if (!path) return null;
  return readTauriUpdaterManifest(resolve(path), {
    production: process.env.NODE_ENV === 'production',
  });
}

function parseCookies(request) {
  return Object.fromEntries(
    String(request.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim().split('=').map(decodeURIComponent))
      .filter(([key, value]) => key && value),
  );
}

function setCookie(response, name, value, options = {}) {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.maxAge !== undefined) attributes.push(`Max-Age=${options.maxAge}`);
  if (options.secure) attributes.push('Secure');
  const existing = response.getHeader('Set-Cookie');
  const list = existing ? (Array.isArray(existing) ? existing : [String(existing)]) : [];
  response.setHeader('Set-Cookie', [...list, attributes.join('; ')]);
}

function cors(request, response) {
  const origin = request.headers.origin;
  const tauriOrigin = isDesktopOrigin(request);
  // Cookies/sessões exigem uma origem explícita; nunca combine o wildcard
  // com Access-Control-Allow-Credentials.
  if (origin && (allowedOrigins.has(origin) || tauriOrigin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  response.setHeader('Vary', 'Origin');
  response.setHeader(
    'Access-Control-Allow-Headers',
    'content-type, authorization, x-cactos-client',
  );
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

// Origens extras tratadas como o app desktop (ex.: http://localhost:1420 no `tauri dev` contra o staging).
const desktopExtraOrigins = new Set(
  (process.env.CACTOS_DESKTOP_EXTRA_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);

function isDesktopOrigin(request) {
  const origin = request.headers.origin;
  return (
    origin === 'tauri://localhost' ||
    origin === 'https://tauri.localhost' ||
    origin === 'http://tauri.localhost' ||
    (origin !== undefined && desktopExtraOrigins.has(origin))
  );
}

function send(response, status, body, headers = {}) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  for (const [key, value] of Object.entries(headers)) response.setHeader(key, value);
  response.end(json(body));
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('payload_too_large');
  }
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('invalid_json');
  }
}

/** IP do cliente. Atrás do roteador do Heroku usa a última entrada de X-Forwarded-For (a que o roteador acrescentou). */
function clientAddress(request) {
  if (trustProxy) {
    const forwarded = String(request.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return request.socket.remoteAddress ?? 'unknown';
}

function rateLimit(request, response) {
  const address = clientAddress(request);
  const decision = rateLimiter(address);
  if (!decision.allowed) {
    response.setHeader('retry-after', String(decision.retryAfterSeconds));
    send(response, 429, {
      error: 'rate_limited',
      message: 'Muitas solicitações. Tente novamente em instantes.',
    });
    return false;
  }
  return true;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    emailVerified: Boolean(user.email_verified),
    createdAt: user.created_at,
    avatarUrl: user.avatar_url ?? null,
    passwordSet: user.password_set === undefined ? true : Number(user.password_set) !== 0,
  };
}

async function getSession(request) {
  const bearer = String(request.headers.authorization ?? '').match(/^Bearer\s+(.+)$/i)?.[1];
  const token = bearer ?? parseCookies(request).cactos_session;
  if (!token) return null;
  const session = await db
    .prepare(
      `SELECT sessions.*, users.name, users.email, users.role, users.email_verified, users.blocked_at FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.revoked_at IS NULL AND sessions.expires_at > ? AND sessions.created_at > ?`,
    )
    .get(
      hashToken(token),
      iso(),
      new Date(Date.now() - sessionAbsoluteDays * 86_400_000).toISOString(),
    );
  if (!session || session.blocked_at) return null;
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(iso(), session.id);
  return {
    token,
    session,
    user: {
      id: session.user_id,
      name: session.name,
      email: session.email,
      role: session.role,
      email_verified: session.email_verified,
    },
  };
}

/** Pedidos que mudam estado e autenticam por COOKIE só valem com Origin permitida (defesa em profundidade além do SameSite). */
function csrfBlocked(request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method ?? 'GET')) return false;
  if (/^Bearer\s+/i.test(String(request.headers.authorization ?? ''))) return false;
  const origin = request.headers.origin;
  if (!origin) return false;
  return !(allowedOrigins.has(origin) || isDesktopOrigin(request));
}

async function requireAuth(request, response) {
  const auth = await getSession(request);
  if (!auth) {
    send(response, 401, { error: 'unauthorized', message: 'Faça login para continuar.' });
    return null;
  }
  if (csrfBlocked(request)) {
    send(response, 403, {
      error: 'csrf_blocked',
      message: 'Origem não autorizada para esta ação.',
    });
    return null;
  }
  return auth;
}

/** Ações sensíveis (vincular/desvincular) exigem autenticação recente da sessão atual. */
function requireRecentAuth(auth, response) {
  if (Date.now() - Date.parse(auth.session.created_at) > RECENT_AUTH_MS) {
    send(response, 403, {
      error: 'reauth_required',
      message: 'Por segurança, entre novamente para alterar os métodos de acesso.',
    });
    return false;
  }
  return true;
}

async function requireAdminIdentity(request, response) {
  const auth = await requireAuth(request, response);
  if (!auth) return null;
  if (auth.user.role !== 'admin' || !auth.user.email_verified) {
    send(response, 403, { error: 'forbidden', message: 'Acesso administrativo negado.' });
    return null;
  }
  return auth;
}

function adminMfaEncryptionKey() {
  const value = String(process.env.CACTOS_ADMIN_MFA_ENCRYPTION_KEY ?? '').trim();
  if (!value) return null;
  const key = /^[0-9a-f]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : Buffer.from(value, 'base64url');
  return key.length === 32 ? key : null;
}

async function adminMfaSchemaAvailable() {
  const requiredTables = ['admin_mfa_factors', 'admin_mfa_recovery_codes', 'admin_mfa_sessions'];
  const available = new Set(
    (
      await db
        .prepare(
          db.dialect === 'postgres'
            ? "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE 'admin_mfa_%'"
            : "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'admin_mfa_%'",
        )
        .all()
    ).map((row) => row.name),
  );
  return requiredTables.every((table) => available.has(table));
}

function encryptAdminMfaSecret(userId, secret) {
  const key = adminMfaEncryptionKey();
  if (!key) throw new Error('admin_mfa_encryption_key_not_configured');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return JSON.stringify({
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: ciphertext.toString('base64url'),
  });
}

function decryptAdminMfaSecret(userId, encrypted) {
  const key = adminMfaEncryptionKey();
  if (!key) throw new Error('admin_mfa_encryption_key_not_configured');
  const payload = JSON.parse(encrypted);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64url'));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function base32Encode(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const byte of value) bits += byte.toString(2).padStart(8, '0');
  let result = '';
  for (let offset = 0; offset < bits.length; offset += 5) {
    result += alphabet[parseInt(bits.slice(offset, offset + 5).padEnd(5, '0'), 2)];
  }
  return result;
}

function constantTimeStringEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function matchingTotpCounter(secret, candidate, now = Date.now()) {
  if (!/^\d{6}$/.test(candidate)) return null;
  const currentCounter = Math.floor(now / 30_000);
  for (const offset of [-1, 0, 1]) {
    const counter = currentCounter + offset;
    if (constantTimeStringEqual(totpCode(secret, counter) ?? '', candidate)) return counter;
  }
  return null;
}

function mfaSourceHash(auth, request) {
  return createHash('sha256')
    .update(`${auth.user.id}:${clientAddress(request)}`)
    .digest('hex');
}

const MFA_MAX_ATTEMPTS = 5;
const MFA_WINDOW_MS = 15 * 60_000;

async function reserveMfaAttempt(auth, sourceHash) {
  const now = Date.now();
  const timestamp = iso(new Date(now));
  const windowStart = iso(new Date(now - MFA_WINDOW_MS));
  const expired =
    'admin_mfa_attempts.window_started_at <= ? OR (admin_mfa_attempts.locked_until IS NOT NULL AND admin_mfa_attempts.locked_until <= ?)';
  // O número da tentativa vem da PRÓPRIA instrução (RETURNING): não dá para ler o incremento de outra requisição.
  const row = await db
    .prepare(
      `INSERT INTO admin_mfa_attempts (user_id, source_hash, failures, window_started_at, locked_until)
      VALUES (?, ?, 1, ?, NULL)
      ON CONFLICT(user_id, source_hash) DO UPDATE SET
        failures = CASE WHEN ${expired} THEN 1 ELSE admin_mfa_attempts.failures + 1 END,
        window_started_at = CASE WHEN ${expired} THEN excluded.window_started_at ELSE admin_mfa_attempts.window_started_at END,
        locked_until = CASE WHEN ${expired} THEN NULL ELSE admin_mfa_attempts.locked_until END
      RETURNING failures, locked_until`,
    )
    .get(
      auth.user.id,
      sourceHash,
      timestamp,
      windowStart,
      timestamp,
      windowStart,
      timestamp,
      windowStart,
      timestamp,
    );
  const attempt = row?.failures ?? 1;
  const lockedNow = row?.locked_until && Date.parse(row.locked_until) > now;
  if (lockedNow || attempt > MFA_MAX_ATTEMPTS) {
    if (!lockedNow)
      await db
        .prepare('UPDATE admin_mfa_attempts SET locked_until=? WHERE user_id=? AND source_hash=?')
        .run(iso(new Date(now + MFA_WINDOW_MS)), auth.user.id, sourceHash);
    return { locked: true, attempt };
  }
  return { locked: false, attempt };
}

async function lockMfaIfExhausted(auth, attempt, sourceHash) {
  if (attempt < MFA_MAX_ATTEMPTS) return false;
  await db
    .prepare('UPDATE admin_mfa_attempts SET locked_until=? WHERE user_id=? AND source_hash=?')
    .run(iso(new Date(Date.now() + MFA_WINDOW_MS)), auth.user.id, sourceHash);
  return true;
}

async function recordMfaFailure(auth, request) {
  const sourceHash = mfaSourceHash(auth, request);
  const now = Date.now();
  const timestamp = iso(new Date(now));
  const existing = await db
    .prepare(
      'SELECT failures, window_started_at, locked_until FROM admin_mfa_attempts WHERE user_id = ? AND source_hash = ?',
    )
    .get(auth.user.id, sourceHash);
  const reset =
    !existing ||
    Date.parse(existing.window_started_at) <= now - 15 * 60_000 ||
    (existing.locked_until && Date.parse(existing.locked_until) <= now);
  if (reset) {
    await db
      .prepare(
        'DELETE FROM admin_mfa_attempts WHERE window_started_at < ? AND (locked_until IS NULL OR locked_until <= ?)',
      )
      .run(iso(new Date(now - 30 * 24 * 60 * 60_000)), timestamp);
    await db
      .prepare(
        `INSERT INTO admin_mfa_attempts (user_id, source_hash, failures, window_started_at, locked_until)
      VALUES (?, ?, 1, ?, NULL)
      ON CONFLICT(user_id, source_hash) DO UPDATE SET failures=1, window_started_at=excluded.window_started_at, locked_until=NULL`,
      )
      .run(auth.user.id, sourceHash, timestamp);
  } else {
    await db
      .prepare(
        'UPDATE admin_mfa_attempts SET failures=failures+1 WHERE user_id=? AND source_hash=?',
      )
      .run(auth.user.id, sourceHash);
  }
  const failures =
    (
      await db
        .prepare('SELECT failures FROM admin_mfa_attempts WHERE user_id=? AND source_hash=?')
        .get(auth.user.id, sourceHash)
    )?.failures ?? 0;
  if (failures >= 5) {
    await db
      .prepare('UPDATE admin_mfa_attempts SET locked_until=? WHERE user_id=? AND source_hash=?')
      .run(iso(new Date(now + 15 * 60_000)), auth.user.id, sourceHash);
    return true;
  }
  return false;
}

async function verifyAdminFactor(auth, request, candidate) {
  const sourceHash = mfaSourceHash(auth, request);
  // A tentativa é reservada ANTES de verificar (incremento atômico no banco): uma rajada de pedidos
  // simultâneos recebe números de tentativa distintos e só as 5 primeiras chegam a testar o código.
  const reserved = await reserveMfaAttempt(auth, sourceHash);
  if (reserved.locked) return { ok: false, locked: true };
  const attemptNumber = reserved.attempt;
  const factor = await db
    .prepare('SELECT * FROM admin_mfa_factors WHERE user_id=? AND enabled_at IS NOT NULL')
    .get(auth.user.id);
  if (!factor) return { ok: false, missing: true };
  let usedRecoveryCode = false;
  let counter = null;
  if (/^\d{6}$/.test(candidate)) {
    try {
      counter = matchingTotpCounter(
        decryptAdminMfaSecret(auth.user.id, factor.secret_ciphertext),
        candidate,
      );
    } catch {
      return { ok: false, keyUnavailable: true };
    }
    if (counter === null || counter <= factor.last_counter) counter = null;
  } else {
    const normalized = String(candidate)
      .replace(/[^a-f\d]/gi, '')
      .toLowerCase();
    if (/^[a-f\d]{24}$/.test(normalized)) {
      const candidateHash = createHash('sha256').update(normalized).digest('hex');
      const recovery = await db
        .prepare(
          'SELECT code_hash FROM admin_mfa_recovery_codes WHERE user_id=? AND used_at IS NULL',
        )
        .all(auth.user.id);
      const matched = recovery.find((row) => constantTimeStringEqual(row.code_hash, candidateHash));
      if (matched) {
        const consumed = await db
          .prepare(
            'UPDATE admin_mfa_recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL',
          )
          .run(iso(), auth.user.id, matched.code_hash);
        usedRecoveryCode = consumed.changes === 1;
      }
    }
  }
  if (counter !== null) {
    // Condicional: dois pedidos simultâneos com o mesmo código TOTP não passam ambos (anti-replay).
    const advanced = await db
      .prepare(
        'UPDATE admin_mfa_factors SET last_counter=?, updated_at=? WHERE user_id=? AND last_counter < ?',
      )
      .run(counter, iso(), auth.user.id, counter);
    if (advanced.changes !== 1) counter = null;
  }
  if (counter === null && !usedRecoveryCode) {
    return { ok: false, locked: await lockMfaIfExhausted(auth, attemptNumber, sourceHash) };
  }
  await db
    .prepare('DELETE FROM admin_mfa_attempts WHERE user_id=? AND source_hash=?')
    .run(auth.user.id, sourceHash);
  await db
    .prepare(
      `INSERT INTO admin_mfa_sessions (session_id, user_id, verified_until, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET user_id=excluded.user_id, verified_until=excluded.verified_until, created_at=excluded.created_at`,
    )
    .run(auth.session.id, auth.user.id, iso(new Date(Date.now() + 5 * 60_000)), iso());
  return { ok: true };
}

async function requireAdmin(request, response) {
  const auth = await requireAdminIdentity(request, response);
  if (!auth || !adminMfaRequired) return auth;
  if (!(await adminMfaSchemaAvailable())) {
    send(response, 503, {
      error: 'admin_mfa_migration_required',
      message: 'O esquema de MFA individual ainda não foi aplicado pelo mantenedor.',
    });
    return null;
  }
  if (!adminMfaEncryptionKey()) {
    send(response, 503, {
      error: 'admin_mfa_key_unavailable',
      message: 'A chave de criptografia MFA individual não está configurada no servidor.',
    });
    return null;
  }
  const factor = await db
    .prepare('SELECT enabled_at FROM admin_mfa_factors WHERE user_id=?')
    .get(auth.user.id);
  if (!factor?.enabled_at) {
    send(response, 403, {
      error: 'admin_mfa_enrollment_required',
      message: 'Configure seu fator MFA individual para acessar o console administrativo.',
    });
    return null;
  }
  const elevated = await db
    .prepare('SELECT verified_until FROM admin_mfa_sessions WHERE session_id=? AND user_id=?')
    .get(auth.session.id, auth.user.id);
  if (elevated && Date.parse(elevated.verified_until) > Date.now()) return auth;
  const candidate = String(request.headers['x-cactos-admin-otp'] ?? '');
  const verified = await verifyAdminFactor(auth, request, candidate);
  if (!verified.ok) {
    send(response, verified.locked ? 429 : verified.keyUnavailable ? 503 : 401, {
      error: verified.locked
        ? 'admin_mfa_rate_limited'
        : verified.keyUnavailable
          ? 'admin_mfa_key_unavailable'
          : 'admin_mfa_required',
      message: verified.locked
        ? 'Muitas tentativas MFA. Aguarde 15 minutos antes de tentar novamente.'
        : verified.keyUnavailable
          ? 'O fator MFA não pôde ser descriptografado; solicite recuperação administrativa.'
          : 'Informe um código MFA válido ou um código de recuperação ainda não utilizado.',
    });
    return null;
  }
  return auth;
}

function base32Decode(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of value.replace(/=+$/, '')) {
    const index = alphabet.indexOf(character);
    if (index < 0) return null;
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let index = 0; index + 8 <= bits.length; index += 8)
    bytes.push(parseInt(bits.slice(index, index + 8), 2));
  return Buffer.from(bytes);
}

function totpCode(secret, counter) {
  const key = base32Decode(secret);
  if (!key) return null;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(value % 1_000_000).padStart(6, '0');
}

function totpMatches(secret, candidate) {
  if (!/^\d{6}$/.test(candidate)) return false;
  const counter = Math.floor(Date.now() / 30_000);
  return [-1, 0, 1].some((offset) => totpCode(secret, counter + offset) === candidate);
}

async function createSession(user, request, response) {
  const token = newToken();
  const createdAt = iso();
  await db
    .prepare(
      'INSERT INTO sessions (id, token_hash, user_id, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      randomUUID(),
      hashToken(token),
      user.id,
      String(request.headers['user-agent'] ?? '').slice(0, 300),
      createdAt,
      createdAt,
      future(sessionDays * 86_400_000),
    );
  setCookie(response, 'cactos_session', token, {
    maxAge: sessionDays * 86_400,
    secure: process.env.NODE_ENV === 'production',
  });
  return token;
}

function pkceChallenge(verifier) {
  return createHash('sha256').update(verifier).digest('base64url');
}

/**
 * Cria uma tentativa de login/cadastro/vínculo. `state`, `nonce` (Google) e verificador PKCE são aleatórios e guardados
 * só como hash/valor no servidor. Web: o navegador recebe um cookie de vínculo (`binding`) — o callback só vale no mesmo navegador.
 * Desktop: o retorno só é trocado por quem apresentar o verificador PKCE do próprio desktop (`desktopChallenge`).
 */
async function createOAuthAttempt(config, { desktop = null, linkUserId = null } = {}) {
  const state = newToken();
  const verifier = newToken();
  const nonce = config.provider === 'google' ? newToken() : null;
  const binding = desktop ? null : newToken();
  if (desktop) {
    await db
      .prepare(
        'INSERT INTO desktop_oauth_states (state_hash, provider, code_verifier, redirect_uri, return_to, created_at, expires_at, nonce, desktop_challenge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        hashToken(state),
        config.provider,
        verifier,
        config.redirectUri,
        desktop.returnTo,
        iso(),
        future(10 * 60_000),
        nonce,
        desktop.challenge,
      );
  } else {
    await db
      .prepare(
        'INSERT INTO oauth_states (state_hash, provider, code_verifier, redirect_uri, created_at, expires_at, nonce, link_user_id, binding_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        hashToken(state),
        config.provider,
        verifier,
        config.redirectUri,
        iso(),
        future(10 * 60_000),
        nonce,
        linkUserId,
        hashToken(binding),
      );
  }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: config.scope,
    state,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: 'S256',
  });
  if (nonce) params.set('nonce', nonce);
  if (config.provider === 'google') {
    params.set('access_type', 'online');
    params.set('prompt', 'select_account');
  }
  return { url: `${config.authorizationEndpoint}?${params}`, binding };
}

function isLoopbackRedirect(value) {
  try {
    const parsed = new URL(String(value));
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      Number(parsed.port) > 0 &&
      Number(parsed.port) <= 65_535 &&
      parsed.pathname === '/cactos/oauth/callback' &&
      !parsed.search &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

async function desktopOAuthAuthorizationUrl(config, returnTo, challenge) {
  return (await createOAuthAttempt(config, { desktop: { returnTo, challenge } })).url;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`oauth_provider_${response.status}`);
  return body;
}

async function exchangeOAuthCode(config, code, verifier, nonce) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  });
  const token = await fetchJson(config.tokenEndpoint, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!token.access_token && !token.id_token) throw new Error('oauth_missing_access_token');
  if (config.provider === 'google') {
    // OIDC: valida assinatura, emissor, audiência, expiração e nonce; o `sub` é a identidade estável.
    if (!token.id_token) throw new Error('oidc_missing_id_token');
    let keys = await googleJwks();
    try {
      return verifyGoogleIdToken(token.id_token, { clientId: config.clientId, nonce, jwks: keys });
    } catch (error) {
      if (error.message !== 'oidc_unknown_key') throw error;
      keys = await googleJwks(true); // as chaves do Google rodam: busca de novo uma vez
      return verifyGoogleIdToken(token.id_token, { clientId: config.clientId, nonce, jwks: keys });
    }
  }
  if (!token.access_token) throw new Error('oauth_missing_access_token');
  const profile = await fetchJson(config.userInfoEndpoint, {
    headers: {
      authorization: `Bearer ${token.access_token}`,
      accept: 'application/json',
      'user-agent': 'Cactos-IDE',
    },
  });
  const emails = await fetchJson(`${githubApiOrigin()}/user/emails`, {
    headers: {
      authorization: `Bearer ${token.access_token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'Cactos-IDE',
      'x-github-api-version': '2026-03-10',
    },
  });
  const resolved = githubOAuthProfile(profile, emails);
  if (!resolved || !isEmail(resolved.email)) throw new Error('oauth_unverified_email');
  // Os tokens do provedor são descartados aqui: o login da conta Cactos não guarda nenhum.
  return {
    ...resolved,
    login: typeof profile.login === 'string' ? profile.login.slice(0, 80) : null,
    avatarUrl:
      typeof profile.avatar_url === 'string' && profile.avatar_url.startsWith('https://')
        ? profile.avatar_url.slice(0, 500)
        : null,
  };
}

const OAUTH_ACCOUNT_COLUMNS =
  'id, user_id, provider, subject, email, created_at, updated_at, login, display_name, avatar_url, email_verified, last_login_at';

async function touchOAuthAccount(account, profile) {
  await db
    .prepare(
      'UPDATE oauth_accounts SET email = ?, login = ?, display_name = ?, avatar_url = ?, last_login_at = ?, updated_at = ? WHERE id = ?',
    )
    .run(
      profile.email,
      profile.login ?? null,
      profile.name ?? null,
      profile.avatarUrl ?? null,
      iso(),
      iso(),
      account.id,
    );
}

function insertOAuthAccountSql() {
  return `INSERT INTO oauth_accounts (${OAUTH_ACCOUNT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`;
}
function oauthAccountParams(userId, provider, profile) {
  const timestamp = iso();
  return [
    randomUUID(),
    userId,
    provider,
    profile.subject,
    profile.email,
    timestamp,
    timestamp,
    profile.login ?? null,
    profile.name ?? null,
    profile.avatarUrl ?? null,
    timestamp,
  ];
}

/**
 * Decide o que fazer com uma identidade validada do provedor. Regras:
 * - identidade já vinculada → entra na conta vinculada (ou, no fluxo de vínculo, só se for a mesma conta);
 * - identidade nova + mesmo e-mail de conta VERIFICADA → NÃO vincula (account_exists): a pessoa entra pelo método original e vincula nas configurações;
 * - identidade nova + mesmo e-mail de conta NÃO verificada → quem prova o e-mail pelo provedor é o dono: a senha cadastrada por terceiros é invalidada e as sessões revogadas (mitigação de pré-sequestro);
 * - identidade nova + e-mail livre → cria a conta (cadastro automático).
 */
async function resolveOAuthIdentity(profile, provider, { linkUserId = null, retry = true } = {}) {
  const account = await db
    .prepare(
      `SELECT ${OAUTH_ACCOUNT_COLUMNS} FROM oauth_accounts WHERE provider = ? AND subject = ?`,
    )
    .get(provider, profile.subject);
  if (account) {
    if (linkUserId && account.user_id !== linkUserId) return { conflict: 'identity_in_use' };
    await touchOAuthAccount(account, profile);
    return {
      user: await db.prepare('SELECT * FROM users WHERE id = ?').get(account.user_id),
      created: false,
    };
  }
  if (linkUserId) {
    const sameProvider = await db
      .prepare('SELECT id FROM oauth_accounts WHERE user_id = ? AND provider = ?')
      .get(linkUserId, provider);
    if (sameProvider) return { conflict: 'provider_already_linked' };
    try {
      await db
        .prepare(insertOAuthAccountSql())
        .run(...oauthAccountParams(linkUserId, provider, profile));
    } catch (error) {
      if (isUniqueViolation(error) && retry)
        return resolveOAuthIdentity(profile, provider, { linkUserId, retry: false });
      throw error;
    }
    return {
      user: await db.prepare('SELECT * FROM users WHERE id = ?').get(linkUserId),
      created: false,
      linked: true,
    };
  }
  const existingUser = await db.prepare('SELECT * FROM users WHERE email = ?').get(profile.email);
  if (existingUser && existingUser.email_verified) {
    // Pode ser a conta que um callback simultâneo da MESMA identidade acabou de criar: reconsulta o vínculo antes de recusar.
    if (retry) {
      const created = await db
        .prepare('SELECT id FROM oauth_accounts WHERE provider = ? AND subject = ?')
        .get(provider, profile.subject);
      if (created) return resolveOAuthIdentity(profile, provider, { linkUserId, retry: false });
    }
    return { conflict: 'account_exists' };
  }
  try {
    const userId = await db.transaction(async (tx) => {
      let id = existingUser?.id;
      if (existingUser) {
        await tx
          .prepare(
            'UPDATE users SET password_hash = ?, password_set = 0, email_verified = 1 WHERE id = ?',
          )
          .run(passwordHash(newToken()), id);
        await tx
          .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
          .run(iso(), id);
        await tx
          .prepare(
            'UPDATE one_time_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL',
          )
          .run(iso(), id);
      } else {
        id = randomUUID();
        await tx
          .prepare(
            'INSERT INTO users (id, name, email, password_hash, email_verified, created_at, password_set, avatar_url) VALUES (?, ?, ?, ?, 1, ?, 0, ?)',
          )
          .run(
            id,
            profile.name || profile.email,
            profile.email,
            passwordHash(newToken()),
            iso(),
            profile.avatarUrl ?? null,
          );
      }
      await tx.prepare(insertOAuthAccountSql()).run(...oauthAccountParams(id, provider, profile));
      return id;
    });
    return {
      user: await db.prepare('SELECT * FROM users WHERE id = ?').get(userId),
      created: !existingUser,
    };
  } catch (error) {
    // Dois callbacks simultâneos da mesma identidade: o UNIQUE decide e o perdedor reaproveita o resultado do vencedor.
    if (isUniqueViolation(error) && retry)
      return resolveOAuthIdentity(profile, provider, { linkUserId, retry: false });
    throw error;
  }
}

function redirectDesktopOAuthError(response, returnTo, state, code) {
  response.statusCode = 302;
  response.setHeader(
    'Location',
    `${returnTo}?${new URLSearchParams({ error: code, state }).toString()}`,
  );
  response.end();
}

function redirectOAuthError(response, code) {
  response.statusCode = 302;
  response.setHeader('Location', `${webBaseUrl}/?oauth=error&reason=${encodeURIComponent(code)}`);
  response.end();
}

async function createOneTimeToken(userId, kind, hours) {
  const token = newToken();
  await db
    .prepare(
      'INSERT INTO one_time_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(hashToken(token), userId, kind, iso(), future(hours * 3_600_000));
  return token;
}

const deliverEmail = (message) => emailDelivery.deliver(message);

async function sendVerificationEmail(user, token) {
  return await deliverEmail({
    to: user.email,
    subject: 'Confirme sua conta Cactos',
    text: `Olá, ${user.name}.\n\nConfirme sua conta Cactos neste link:\n${webBaseUrl}/verify?token=${encodeURIComponent(token)}\n\nEste link expira em ${verificationHours} horas.`,
  });
}

async function sendInviteEmail({ to, token, role, inviter }) {
  return await deliverEmail({
    to,
    subject: 'Convite para uma organização na Cactos IDE',
    text: `${inviter} convidou você para uma organização na Cactos IDE com o papel ${role}.\n\nNo app, abra o seletor de Workspace > "Entrar com convite" e cole este código (válido por 7 dias, uso único):\n\n${token}`,
  });
}

async function sendPasswordResetEmail(user, token) {
  return await deliverEmail({
    to: user.email,
    subject: 'Recuperação de senha Cactos',
    text: `Solicitação de recuperação de senha para sua conta Cactos.\n\nUse este link:\n${webBaseUrl}/reset-password?token=${encodeURIComponent(token)}\n\nEste link expira em ${resetHours} hora.`,
  });
}

async function recordEvent(userId, payload) {
  const eventType = String(payload.eventType ?? '').trim();
  if (!allowedEventTypes.has(eventType)) throw new Error('invalid_event_type');
  await db
    .prepare(
      'INSERT INTO telemetry_events (id, user_id, event_type, platform, version, source, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      randomUUID(),
      userId ?? null,
      eventType,
      String(payload.platform ?? '').slice(0, 40) || null,
      String(payload.version ?? '').slice(0, 40) || null,
      String(payload.source ?? '').slice(0, 40) || null,
      json(safeMetadata(payload.metadata)),
      iso(),
    );
}

async function recordAdminAction(auth, action, targetId = null, metadata = {}) {
  await db
    .prepare(
      'INSERT INTO admin_actions (id, admin_user_id, action, target_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(randomUUID(), auth.user.id, action, targetId, json(safeMetadata(metadata)), iso());
}

function releaseDraftPayload(row) {
  if (!row) return null;
  let manifest;
  try {
    manifest = JSON.parse(row.manifest_json);
  } catch {
    manifest = null;
  }
  return {
    id: row.id,
    version: row.version,
    changelog: row.changelog,
    announcement: row.announcement,
    manifest,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateReleaseDraft(body) {
  const manifest =
    body?.manifest && typeof body.manifest === 'object'
      ? body.manifest
      : { version: body?.version, artifacts: body?.artifacts };
  const result = validateReleaseManifest(manifest, {
    production: process.env.NODE_ENV === 'production',
  });
  if (!result.valid) return { valid: false, errors: result.errors };
  const changelog = String(body?.changelog ?? '').trim();
  const announcement = String(body?.announcement ?? '').trim();
  if (changelog.length > 12_000)
    return { valid: false, errors: ['changelog exceeds 12000 characters'] };
  if (announcement.length > 2_000)
    return { valid: false, errors: ['announcement exceeds 2000 characters'] };
  return { valid: true, manifest: result.manifest, changelog, announcement };
}

/**
 * Cria o administrador inicial quando as variáveis estão definidas. Seguro para reinícios:
 * - nunca altera a senha de uma conta existente;
 * - nunca promove uma conta existente que não seja administradora (quem cadastrasse o e-mail antes do
 *   primeiro boot viraria admin). A promoção só ocorre com CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING=true.
 */
async function bootstrapAdmin() {
  const email = normalizeEmail(process.env.CACTOS_BOOTSTRAP_ADMIN_EMAIL);
  const password = process.env.CACTOS_BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !isEmail(email) || !isPassword(password)) return;
  const existing = await db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);
  if (existing) {
    if (existing.role !== 'admin') {
      if (process.env.CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING === 'true')
        await db
          .prepare("UPDATE users SET role = 'admin', email_verified = 1 WHERE id = ?")
          .run(existing.id);
      else
        console.warn(
          'bootstrap admin: já existe uma conta com este e-mail que não é administradora; nada foi alterado (use CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING=true para promovê-la conscientemente).',
        );
    }
    return;
  }
  await db
    .prepare(
      "INSERT INTO users (id, name, email, password_hash, role, email_verified, created_at) VALUES (?, ?, ?, ?, 'admin', 1, ?)",
    )
    .run(randomUUID(), 'Cactos Admin', email, passwordHash(password), iso());
}

function adminMetricFilters(searchParams = new URLSearchParams()) {
  const requestedPeriod = Number(searchParams.get('periodDays'));
  const periodDays = [1, 7, 30, 90].includes(requestedPeriod) ? requestedPeriod : 30;
  const platform = String(searchParams.get('platform') ?? '')
    .trim()
    .slice(0, 40);
  const version = String(searchParams.get('version') ?? '')
    .trim()
    .slice(0, 40);
  return { periodDays, platform, version };
}

const daysAgo = (days) => iso(new Date(Date.now() - days * 86_400_000));
const minutesAgo = (minutes) => iso(new Date(Date.now() - minutes * 60_000));
/** Campo do JSON de `metadata_json` (TEXT), no dialeto do banco em uso. */
const metadataField = (key) =>
  db.dialect === 'postgres'
    ? `(metadata_json::json ->> '${key}')`
    : `json_extract(metadata_json, '$.${key}')`;

function telemetryScope(filters, days) {
  const clauses = ['created_at >= ?'];
  const params = [daysAgo(days)];
  if (filters.platform) {
    clauses.push('platform = ?');
    params.push(filters.platform);
  }
  if (filters.version) {
    clauses.push('version = ?');
    params.push(filters.version);
  }
  return { sql: clauses.join(' AND '), params };
}

async function metrics(filters = adminMetricFilters()) {
  const periodScope = telemetryScope(filters, filters.periodDays);
  const dauScope = telemetryScope(filters, 1);
  const mauScope = telemetryScope(filters, 30);
  const accounts = (await db.prepare('SELECT COUNT(*) AS count FROM users').get()).count;
  const newAccounts = (
    await db
      .prepare('SELECT COUNT(*) AS count FROM users WHERE created_at >= ?')
      .get(daysAgo(filters.periodDays))
  ).count;
  const dau = (
    await db
      .prepare(
        `SELECT COUNT(DISTINCT user_id) AS count FROM telemetry_events WHERE user_id IS NOT NULL AND ${dauScope.sql}`,
      )
      .get(...dauScope.params)
  ).count;
  const mau = (
    await db
      .prepare(
        `SELECT COUNT(DISTINCT user_id) AS count FROM telemetry_events WHERE user_id IS NOT NULL AND ${mauScope.sql}`,
      )
      .get(...mauScope.params)
  ).count;
  const online = (
    await db
      .prepare(
        'SELECT COUNT(*) AS count FROM sessions WHERE revoked_at IS NULL AND expires_at > ? AND last_seen_at >= ?',
      )
      .get(iso(), minutesAgo(5))
  ).count;
  const downloads = await db
    .prepare(
      `SELECT ${metadataField('os')} AS platform, ${metadataField('arch')} AS arch, version, event_type AS stage, COUNT(*) AS count FROM telemetry_events WHERE event_type IN ('download.authorized','download.started','download.completed','download.failed') AND ${periodScope.sql} GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4 LIMIT 100`,
    )
    .all(...periodScope.params);
  const funnel = await db
    .prepare(
      `SELECT event_type, COUNT(DISTINCT user_id) AS users, COUNT(*) AS events FROM telemetry_events WHERE user_id IS NOT NULL AND event_type IN ('landing.viewed','account.created','auth.login','download.authorized','download.started','download.completed','app.first_open','onboarding.completed','usage.active') AND ${periodScope.sql} GROUP BY event_type`,
    )
    .all(...periodScope.params);
  const sessions = await db
    .prepare(
      'SELECT COUNT(*) AS active, COUNT(DISTINCT user_id) AS users FROM sessions WHERE revoked_at IS NULL AND expires_at > ?',
    )
    .get(iso());
  return {
    generatedAt: iso(),
    filters,
    onlineEstimate: {
      count: online,
      timeoutMinutes: 5,
      note: 'Estimativa baseada em heartbeat/sessão recente.',
    },
    accounts: { total: accounts, newLast30Days: newAccounts },
    activity: { dau, mau },
    sessions: { active: sessions.active, users: sessions.users },
    downloads,
    funnel,
  };
}

async function healthMetrics(filters = adminMetricFilters()) {
  const windowHours = filters.periodDays * 24;
  const scope = telemetryScope(filters, filters.periodDays);
  const services = await db
    .prepare(
      `SELECT source, platform, version, COUNT(*) AS samples, ROUND(CAST(AVG(CAST(${metadataField('durationMs')} AS DOUBLE PRECISION)) AS NUMERIC), 2) AS "averageDurationMs", MAX(created_at) AS "lastSeenAt" FROM telemetry_events WHERE event_type = 'health.api' AND ${scope.sql} GROUP BY source, platform, version ORDER BY "lastSeenAt" DESC LIMIT 100`,
    )
    .all(...scope.params);
  const errors = await db
    .prepare(
      `SELECT ${metadataField('errorCode')} AS "errorCode", source, platform, version, COUNT(*) AS count, MAX(created_at) AS "lastSeenAt" FROM telemetry_events WHERE event_type = 'error.sanitized' AND ${scope.sql} GROUP BY 1, 2, 3, 4 ORDER BY count DESC, "lastSeenAt" DESC LIMIT 100`,
    )
    .all(...scope.params);
  return {
    generatedAt: iso(),
    windowHours,
    filters,
    services,
    errors,
    note: 'Saúde baseada em sinais sanitizados enviados com consentimento; ausência de sinal não prova indisponibilidade.',
  };
}

async function handle(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (process.env.NODE_ENV === 'production')
    response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  cors(request, response);
  if (request.method === 'OPTIONS') {
    response.statusCode = 204;
    response.end();
    return;
  }
  if (!rateLimit(request, response)) return;
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? host}`);
  const path = url.pathname;

  if (request.method === 'GET' && path === '/api/health')
    return send(response, 200, { status: 'ok', service: 'cactos-api', time: iso() });
  if (request.method === 'GET' && path === '/api/legal/versions')
    return send(response, 200, { termsVersion, privacyVersion });

  try {
    if (
      await handleTenancyRoute({
        request,
        response,
        path,
        db,
        send,
        readBody,
        requireAuth,
        sendInviteEmail: emailDelivery.configured ? sendInviteEmail : null,
      })
    )
      return;

    if (request.method === 'POST' && path === '/api/auth/register') {
      const body = await readBody(request);
      const name = String(body.name ?? '')
        .trim()
        .slice(0, 120);
      const email = normalizeEmail(body.email);
      if (name.length < 2 || !isEmail(email) || !isPassword(body.password))
        return send(response, 400, {
          error: 'invalid_registration',
          message: 'Informe nome, e-mail válido e senha com pelo menos 8 caracteres.',
        });
      if (
        body.termsAccepted !== true ||
        body.privacyAccepted !== true ||
        body.termsVersion !== termsVersion ||
        body.privacyVersion !== privacyVersion
      )
        return send(response, 400, {
          error: 'consent_required',
          message:
            'Aceite os Termos de Uso e a Política de Privacidade vigentes para criar a conta.',
        });
      if (await db.prepare('SELECT id FROM users WHERE email = ?').get(email))
        return send(response, 409, {
          error: 'email_exists',
          message: 'Este e-mail já está cadastrado.',
        });
      const id = randomUUID();
      try {
        await db
          .prepare(
            'INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, name, email, passwordHash(body.password), iso());
      } catch (error) {
        // Cadastros simultâneos com o mesmo e-mail: o UNIQUE do banco decide, sem virar erro 500.
        if (isUniqueViolation(error))
          return send(response, 409, {
            error: 'email_exists',
            message: 'Este e-mail já está cadastrado.',
          });
        throw error;
      }
      const consentSource =
        request.headers['x-cactos-client'] === 'desktop' ? 'desktop' : 'landing';
      await db
        .prepare(
          'INSERT INTO consent_records (id, user_id, consent_type, version, source, accepted_at) VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)',
        )
        .run(
          randomUUID(),
          id,
          'terms',
          termsVersion,
          consentSource,
          iso(),
          randomUUID(),
          id,
          'privacy',
          privacyVersion,
          consentSource,
          iso(),
        );
      const deliveryConfigured = emailDeliveryConfigured;
      let deliverySucceeded = false;
      if (deliveryConfigured) {
        const token = await createOneTimeToken(id, 'email_verification', verificationHours);
        try {
          deliverySucceeded = await sendVerificationEmail({ id, name, email }, token);
        } catch (error) {
          console.error('[cactos-api] falha na entrega de e-mail', error?.message ?? error);
        }
      }
      await recordEvent(id, { eventType: 'account.created', source: 'landing' });
      if (deliveryConfigured && !deliverySucceeded)
        return send(response, 503, {
          error: 'email_delivery_failed',
          user: { id, name, email },
          verificationRequired: true,
          emailDeliveryConfigured: true,
          message:
            'Cadastro criado, mas não foi possível entregar o e-mail de verificação. Tente reenviar mais tarde.',
        });
      return send(response, 201, {
        user: { id, name, email },
        verificationRequired: true,
        emailDeliveryConfigured: deliveryConfigured,
        message: deliveryConfigured
          ? 'Verifique seu e-mail para ativar a conta.'
          : 'Cadastro criado, mas o envio de e-mail ainda não está configurado neste ambiente.',
      });
    }

    if (request.method === 'POST' && path === '/api/auth/verification/resend') {
      const body = await readBody(request);
      const email = normalizeEmail(body.email);
      const user = await db
        .prepare('SELECT id, name, email, email_verified FROM users WHERE email = ?')
        .get(email);
      if (user && !user.email_verified && emailDeliveryConfigured) {
        const token = await createOneTimeToken(user.id, 'email_verification', verificationHours);
        try {
          await sendVerificationEmail(user, token);
        } catch (error) {
          console.error('[cactos-api] falha na entrega de e-mail', error?.message ?? error);
        }
      }
      return send(response, 202, {
        accepted: true,
        emailDeliveryConfigured,
        message:
          'Se a conta existir e a entrega estiver configurada, novas instruções serão enviadas.',
      });
    }

    if (request.method === 'GET' && path === '/api/auth/verify') {
      const token = url.searchParams.get('token') ?? '';
      const row = await db
        .prepare(
          "SELECT * FROM one_time_tokens WHERE token_hash = ? AND kind = 'email_verification' AND consumed_at IS NULL AND expires_at > ?",
        )
        .get(hashToken(token), iso());
      if (!row)
        return send(response, 400, {
          error: 'invalid_token',
          message: 'Token de verificação inválido ou expirado.',
        });
      // Consumo atômico: só uma requisição vence a disputa pelo mesmo token.
      const claimed = await db
        .prepare(
          'UPDATE one_time_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL',
        )
        .run(iso(), row.token_hash);
      if (claimed.changes !== 1)
        return send(response, 400, {
          error: 'invalid_token',
          message: 'Token de verificação inválido ou expirado.',
        });
      await db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(row.user_id);
      return send(response, 200, { verified: true });
    }

    if (request.method === 'POST' && path === '/api/auth/login') {
      const body = await readBody(request);
      const email = normalizeEmail(body.email);
      const address = clientAddress(request);
      const loginDecision = loginAttemptLimiter(`${address}:${hashToken(email)}`);
      if (!loginDecision.allowed) {
        response.setHeader('retry-after', String(loginDecision.retryAfterSeconds));
        return send(response, 429, {
          error: 'login_rate_limited',
          message: 'Muitas tentativas de login. Aguarde antes de tentar novamente.',
        });
      }
      const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const candidatePassword = typeof body.password === 'string' ? body.password : '';
      const passwordValid =
        candidatePassword.length <= 256 &&
        passwordMatches(candidatePassword, user?.password_hash ?? DUMMY_LOGIN_PASSWORD_HASH);
      if (!user || !passwordValid)
        return send(response, 401, {
          error: 'invalid_credentials',
          message: 'E-mail ou senha inválidos.',
        });
      if (user.blocked_at)
        return send(response, 403, { error: 'blocked', message: 'Esta conta está bloqueada.' });
      if (!user.email_verified)
        return send(response, 403, {
          error: 'email_unverified',
          message: 'Confirme seu e-mail antes de entrar.',
        });
      await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(iso(), user.id);
      const sessionToken = await createSession(user, request, response);
      await recordEvent(user.id, {
        eventType: 'auth.login',
        source: request.headers['x-cactos-client'] === 'desktop' ? 'desktop' : 'landing',
      });
      return send(response, 200, {
        user: publicUser(user),
        ...(isDesktopOrigin(request) && request.headers['x-cactos-client'] === 'desktop'
          ? { sessionToken }
          : {}),
      });
    }

    if (request.method === 'POST' && path === '/api/auth/logout') {
      const auth = await getSession(request);
      if (auth)
        await db
          .prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
          .run(iso(), hashToken(auth.token));
      setCookie(response, 'cactos_session', '', {
        maxAge: 0,
        secure: process.env.NODE_ENV === 'production',
      });
      return send(response, 200, { loggedOut: true });
    }

    if (request.method === 'GET' && path === '/api/auth/me') {
      const auth = await getSession(request);
      return send(response, 200, {
        user: auth
          ? publicUser(await db.prepare('SELECT * FROM users WHERE id = ?').get(auth.user.id))
          : null,
      });
    }

    if (request.method === 'POST' && path === '/api/auth/heartbeat') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const now = Date.now();
      const absoluteExpiry = Date.parse(auth.session.created_at) + sessionAbsoluteDays * 86_400_000;
      const expiresAt = new Date(Math.min(now + sessionDays * 86_400_000, absoluteExpiry));
      const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - now) / 1000));
      await db
        .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
        .run(expiresAt.toISOString(), auth.session.id);
      if (!request.headers.authorization) {
        setCookie(response, 'cactos_session', auth.token, {
          maxAge,
          secure: process.env.NODE_ENV === 'production',
        });
      }
      return send(response, 200, {
        acknowledged: true,
        time: iso(),
        expiresAt: expiresAt.toISOString(),
      });
    }

    if (request.method === 'POST' && path === '/api/auth/password-reset/request') {
      const body = await readBody(request);
      const email = normalizeEmail(body.email);
      const user = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      const deliveryConfigured = emailDeliveryConfigured;
      if (user && deliveryConfigured) {
        const token = await createOneTimeToken(user.id, 'password_reset', resetHours);
        try {
          await sendPasswordResetEmail(user, token);
        } catch (error) {
          console.error('[cactos-api] falha na entrega de e-mail', error?.message ?? error);
        }
      }
      return send(response, 200, {
        accepted: true,
        emailDeliveryConfigured: deliveryConfigured,
        message:
          'Se o e-mail existir, você receberá instruções quando o envio estiver configurado.',
      });
    }

    if (request.method === 'POST' && path === '/api/auth/password-reset/complete') {
      const body = await readBody(request);
      const token = String(body.token ?? '').trim();
      if (!token || !isPassword(body.password))
        return send(response, 400, {
          error: 'invalid_reset',
          message: 'Token ou senha inválidos.',
        });
      const row = await db
        .prepare(
          "SELECT * FROM one_time_tokens WHERE token_hash = ? AND kind = 'password_reset' AND consumed_at IS NULL AND expires_at > ?",
        )
        .get(hashToken(token), iso());
      if (!row)
        return send(response, 400, {
          error: 'invalid_token',
          message: 'Token de recuperação inválido ou expirado.',
        });
      const claimed = await db
        .prepare(
          'UPDATE one_time_tokens SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL',
        )
        .run(iso(), row.token_hash);
      if (claimed.changes !== 1)
        return send(response, 400, {
          error: 'invalid_token',
          message: 'Token de recuperação inválido ou expirado.',
        });
      await db
        .prepare('UPDATE users SET password_hash = ?, password_set = 1 WHERE id = ?')
        .run(passwordHash(body.password), row.user_id);
      await db
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(iso(), row.user_id);
      return send(response, 200, {
        passwordReset: true,
        message: 'Senha alterada. Faça login novamente.',
      });
    }

    if (request.method === 'POST' && path === '/api/auth/password/change') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      if (!requireRecentAuth(auth, response)) return;
      const body = await readBody(request);
      const currentPassword = String(body.currentPassword ?? '');
      const newPassword = body.newPassword;
      if (!isPassword(newPassword) || currentPassword.length > 256)
        return send(response, 400, {
          error: 'invalid_password',
          message: 'A nova senha deve ter entre 8 e 256 caracteres.',
        });
      const account = await db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(auth.user.id);
      if (!account || !passwordMatches(currentPassword, account.password_hash))
        return send(response, 401, {
          error: 'reauthentication_required',
          message: 'A senha atual não confere.',
        });
      const timestamp = iso();
      await db.transaction(async (tx) => {
        await tx
          .prepare('UPDATE users SET password_hash = ?, password_set = 1 WHERE id = ?')
          .run(passwordHash(newPassword), auth.user.id);
        await tx
          .prepare(
            'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
          )
          .run(timestamp, auth.user.id);
        if (auth.user.role === 'admin')
          await tx
            .prepare(
              'INSERT INTO admin_actions (id, admin_user_id, action, target_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(
              randomUUID(),
              auth.user.id,
              'admin.password.changed',
              auth.user.id,
              '{}',
              timestamp,
            );
      });
      setCookie(response, 'cactos_session', '', {
        maxAge: 0,
        secure: process.env.NODE_ENV === 'production',
      });
      return send(response, 200, {
        passwordChanged: true,
        sessionsRevoked: true,
        message: 'Senha alterada. Faça login novamente.',
      });
    }

    const oauthRateLimited = () => {
      const decision = oauthLimiter(clientAddress(request));
      if (decision.allowed) return false;
      response.setHeader('retry-after', String(decision.retryAfterSeconds));
      send(response, 429, {
        error: 'rate_limited',
        message: 'Muitas tentativas de login. Aguarde um instante e tente novamente.',
      });
      return true;
    };

    // Web: devolve a URL de INÍCIO na própria API (é ela que prende o fluxo a este navegador antes de ir ao provedor).
    if (request.method === 'POST' && path === '/api/auth/oauth') {
      if (oauthRateLimited()) return;
      const body = await readBody(request);
      const provider =
        body.provider === 'google' || body.provider === 'github' ? body.provider : null;
      if (!provider)
        return send(response, 400, {
          error: 'invalid_provider',
          message: 'Provedor OAuth inválido.',
        });
      const config = oauthProviderConfig(provider);
      if (!config)
        return send(response, 503, {
          error: 'oauth_not_configured',
          message: `OAuth ${provider} ainda não está configurado neste ambiente; nenhum login foi simulado.`,
        });
      return send(response, 200, {
        provider,
        // O fluxo web começa na origem pública da landing. Em produção, /api é
        // encaminhado ao Heroku pela Vercel e o cookie de vínculo permanece
        // first-party no navegador.
        authorizationUrl: `${webBaseUrl}/api/auth/oauth/start?provider=${provider}`,
      });
    }

    if (request.method === 'POST' && path === '/api/auth/oauth/desktop/start') {
      if (oauthRateLimited()) return;
      const body = await readBody(request);
      const provider =
        body.provider === 'google' || body.provider === 'github' ? body.provider : null;
      const returnTo = String(body.redirectUri ?? '').trim();
      const challenge = String(body.codeChallenge ?? '').trim();
      if (!provider || !isLoopbackRedirect(returnTo))
        return send(response, 400, {
          error: 'invalid_desktop_redirect',
          message: 'Callback local do desktop inválido.',
        });
      if (!/^[A-Za-z0-9_-]{43}$/.test(challenge))
        return send(response, 400, {
          error: 'invalid_code_challenge',
          message: 'A solicitação de login do desktop está incompleta (PKCE).',
        });
      const config = oauthProviderConfig(provider);
      if (!config)
        return send(response, 503, {
          error: 'oauth_not_configured',
          message: `OAuth ${provider} ainda não está configurado neste ambiente; nenhum login foi simulado.`,
        });
      return send(response, 200, {
        provider,
        authorizationUrl: await desktopOAuthAuthorizationUrl(config, returnTo, challenge),
      });
    }

    if (request.method === 'POST' && path === '/api/auth/oauth/desktop/exchange') {
      if (oauthRateLimited()) return;
      const body = await readBody(request);
      const code = String(body.code ?? '').trim();
      const verifier = String(body.codeVerifier ?? '').trim();
      if (!code || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier))
        return send(response, 400, {
          error: 'invalid_desktop_code',
          message: 'Código de autenticação desktop ausente.',
        });
      const row = await db
        .prepare(
          'SELECT * FROM desktop_auth_codes WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?',
        )
        .get(hashToken(code), iso());
      // Só a instância do desktop que iniciou o login conhece o verificador: outra instância (ou um código
      // interceptado) não consegue trocar. Verificador errado NÃO consome o código (evita negar o login ao dono).
      if (
        !row ||
        !row.desktop_challenge ||
        !constantTimeStringEqual(pkceChallenge(verifier), row.desktop_challenge)
      )
        return send(response, 401, {
          error: 'invalid_desktop_code',
          message: 'Código de autenticação desktop inválido ou expirado.',
        });
      const consumed = await db
        .prepare(
          'UPDATE desktop_auth_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL',
        )
        .run(iso(), row.code_hash);
      if (consumed.changes !== 1)
        return send(response, 401, {
          error: 'invalid_desktop_code',
          message: 'Código de autenticação desktop já utilizado.',
        });
      const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
      if (!user || user.blocked_at || !user.email_verified)
        return send(response, 403, {
          error: 'account_unavailable',
          message: 'A conta Cactos não está disponível para o desktop.',
        });
      await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(iso(), user.id);
      const sessionToken = await createSession(user, request, response);
      await recordEvent(user.id, {
        eventType: 'auth.oauth.login',
        source: 'desktop',
        metadata: { result: 'success' },
      });
      return send(response, 200, { user: publicUser(user), sessionToken });
    }

    if (request.method === 'GET' && path === '/api/auth/oauth/start') {
      if (oauthRateLimited()) return;
      const provider = url.searchParams.get('provider');
      if (provider !== 'google' && provider !== 'github')
        return send(response, 400, {
          error: 'invalid_provider',
          message: 'Provedor OAuth inválido.',
        });
      const config = oauthProviderConfig(provider);
      if (!config)
        return send(response, 503, {
          error: 'oauth_not_configured',
          message: `OAuth ${provider} ainda não está configurado neste ambiente; nenhum login foi simulado.`,
        });
      const attempt = await createOAuthAttempt(config);
      setCookie(response, 'cactos_oauth_binding', attempt.binding, {
        maxAge: 600,
        path: '/api/auth/oauth',
        secure: process.env.NODE_ENV === 'production',
      });
      response.statusCode = 302;
      response.setHeader('Location', attempt.url);
      response.end();
      return;
    }

    // Vincular outro provedor à conta ATUAL (sessão recente obrigatória). Não existe vínculo automático por e-mail.
    if (request.method === 'POST' && path === '/api/auth/oauth/link/start') {
      if (oauthRateLimited()) return;
      const auth = await requireAuth(request, response);
      if (!auth || !requireRecentAuth(auth, response)) return;
      const body = await readBody(request);
      const provider =
        body.provider === 'google' || body.provider === 'github' ? body.provider : null;
      const config = provider ? oauthProviderConfig(provider) : null;
      if (!provider)
        return send(response, 400, {
          error: 'invalid_provider',
          message: 'Provedor OAuth inválido.',
        });
      if (!config)
        return send(response, 503, {
          error: 'oauth_not_configured',
          message: `OAuth ${provider} ainda não está configurado neste ambiente.`,
        });
      const attempt = await createOAuthAttempt(config, { linkUserId: auth.user.id });
      return send(response, 200, { provider, authorizationUrl: attempt.url });
    }

    const callbackMatch = path.match(
      /^\/api\/auth\/oauth\/(callback|continue)\/(google|github)$/,
    );
    if (request.method === 'GET' && callbackMatch) {
      if (oauthRateLimited()) return;
      const continuation = callbackMatch[1] === 'continue';
      const provider = callbackMatch[2];
      const config = oauthProviderConfig(provider);
      if (!config) return redirectOAuthError(response, 'oauth_not_configured');
      const state = String(url.searchParams.get('state') ?? '');
      const code = String(url.searchParams.get('code') ?? '');
      const providerError = String(url.searchParams.get('error') ?? '');
      if (!state) return redirectOAuthError(response, 'invalid_callback');
      const desktopStateRow = await db
        .prepare(
          'SELECT * FROM desktop_oauth_states WHERE state_hash = ? AND provider = ? AND consumed_at IS NULL AND expires_at > ?',
        )
        .get(hashToken(state), provider, iso());
      const stateRow =
        desktopStateRow ??
        (await db
          .prepare(
            'SELECT * FROM oauth_states WHERE state_hash = ? AND provider = ? AND consumed_at IS NULL AND expires_at > ?',
          )
          .get(hashToken(state), provider, iso()));
      if (!stateRow || stateRow.redirect_uri !== config.redirectUri)
        return redirectOAuthError(response, 'invalid_state');
      const isDesktop = Boolean(desktopStateRow);
      if (isDesktop && continuation) return redirectOAuthError(response, 'invalid_state');
      if (!isDesktop && !continuation) {
        // Os provedores continuam chamando o callback já cadastrado no Heroku.
        // O processamento final volta para a origem da landing, onde o cookie
        // cactos_oauth_binding foi criado pelo proxy /api. O código OAuth ainda
        // é trocado usando config.redirectUri, como exigido pelo provedor.
        const params = new URLSearchParams({ state });
        if (code) params.set('code', code);
        if (providerError) params.set('error', providerError);
        response.statusCode = 302;
        response.setHeader(
          'Location',
          `${webBaseUrl}/api/auth/oauth/continue/${provider}?${params.toString()}`,
        );
        response.end();
        return;
      }
      const consumed = await db
        .prepare(
          `UPDATE ${desktopStateRow ? 'desktop_oauth_states' : 'oauth_states'} SET consumed_at = ? WHERE state_hash = ? AND consumed_at IS NULL`,
        )
        .run(iso(), stateRow.state_hash);
      if (consumed.changes !== 1) return redirectOAuthError(response, 'invalid_state');
      const fail = (reason) => {
        console.warn(`[cactos-api] oauth recusado provider=${provider} motivo=${reason}`);
        return isDesktop
          ? redirectDesktopOAuthError(response, stateRow.return_to, state, reason)
          : redirectOAuthError(response, reason);
      };
      if (providerError)
        return fail(providerError === 'access_denied' ? 'cancelled' : 'provider_error');
      if (!code) return fail('invalid_callback');
      const linkUserId = isDesktop ? null : (stateRow.link_user_id ?? null);
      if (!isDesktop) {
        if (linkUserId) {
          const current = await getSession(request);
          if (!current || current.user.id !== linkUserId) return fail('session_mismatch');
        } else {
          // Anti login-CSRF: o callback só vale no navegador que iniciou o fluxo.
          const binding = parseCookies(request).cactos_oauth_binding;
          if (!binding || hashToken(binding) !== stateRow.binding_hash)
            return fail('invalid_state');
        }
      }
      let profile;
      try {
        profile = await exchangeOAuthCode(config, code, stateRow.code_verifier, stateRow.nonce);
      } catch (error) {
        console.warn(
          `[cactos-api] falha ao validar identidade provider=${provider}: ${error?.message}`,
        );
        return fail(
          error?.message === 'oauth_unverified_email' ? 'email_unverified' : 'oauth_failed',
        );
      }
      let resolution;
      try {
        resolution = await resolveOAuthIdentity(profile, provider, { linkUserId });
      } catch (error) {
        console.error('[cactos-api] falha ao resolver identidade OAuth', error?.message ?? error);
        return fail('oauth_failed');
      }
      if (resolution.conflict) return fail(resolution.conflict);
      const user = resolution.user;
      if (!user || user.blocked_at) return fail('account_blocked');
      const clearBinding = () =>
        setCookie(response, 'cactos_oauth_binding', '', {
          maxAge: 0,
          path: '/api/auth/oauth',
          secure: process.env.NODE_ENV === 'production',
        });
      if (linkUserId) {
        await recordEvent(user.id, {
          eventType: 'auth.oauth.link',
          source: provider,
          metadata: { provider },
        });
        clearBinding();
        response.statusCode = 302;
        response.setHeader('Location', `${webBaseUrl}/?oauth=linked`);
        response.end();
        return;
      }
      await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(iso(), user.id);
      if (isDesktop) {
        const handoffCode = newToken();
        await db
          .prepare(
            'INSERT INTO desktop_auth_codes (code_hash, user_id, created_at, expires_at, desktop_challenge) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            hashToken(handoffCode),
            user.id,
            iso(),
            future(5 * 60_000),
            stateRow.desktop_challenge,
          );
        response.statusCode = 302;
        response.setHeader(
          'Location',
          `${stateRow.return_to}?${new URLSearchParams({ code: handoffCode, state }).toString()}`,
        );
        response.end();
        return;
      }
      await createSession(user, request, response);
      clearBinding();
      await recordEvent(user.id, {
        eventType: 'auth.oauth.login',
        source: provider,
        metadata: { provider, created: resolution.created },
      });
      response.statusCode = 302;
      response.setHeader('Location', `${webBaseUrl}/?oauth=success`);
      response.end();
      return;
    }

    // Métodos de acesso da conta: senha + provedores vinculados.
    if (request.method === 'GET' && path === '/api/auth/identities') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const identities = await db
        .prepare(
          'SELECT provider, login, display_name, email, avatar_url, created_at, last_login_at FROM oauth_accounts WHERE user_id = ? ORDER BY created_at',
        )
        .all(auth.user.id);
      const account = await db
        .prepare('SELECT password_set FROM users WHERE id = ?')
        .get(auth.user.id);
      const passwordSet = Number(account?.password_set ?? 1) !== 0;
      return send(response, 200, {
        passwordSet,
        methods: identities.length + (passwordSet ? 1 : 0),
        identities: identities.map((row) => ({
          provider: row.provider,
          login: row.login ?? null,
          name: row.display_name ?? null,
          email: row.email ?? null,
          avatarUrl: row.avatar_url ?? null,
          linkedAt: row.created_at,
          lastLoginAt: row.last_login_at ?? null,
        })),
      });
    }

    const identityMatch = path.match(/^\/api\/auth\/identities\/(google|github)$/);
    if (request.method === 'DELETE' && identityMatch) {
      const auth = await requireAuth(request, response);
      if (!auth || !requireRecentAuth(auth, response)) return;
      const provider = identityMatch[1];
      const identities = await db
        .prepare('SELECT id, provider FROM oauth_accounts WHERE user_id = ?')
        .all(auth.user.id);
      const target = identities.find((row) => row.provider === provider);
      if (!target)
        return send(response, 404, {
          error: 'identity_not_found',
          message: 'Este método não está vinculado.',
        });
      const account = await db
        .prepare('SELECT password_set FROM users WHERE id = ?')
        .get(auth.user.id);
      const methods = identities.length + (Number(account?.password_set ?? 1) !== 0 ? 1 : 0);
      if (methods <= 1)
        return send(response, 409, {
          error: 'last_method',
          message:
            'Este é o único método de acesso da conta. Defina uma senha (recuperação de senha) ou vincule outro provedor antes de remover.',
        });
      await db
        .prepare('DELETE FROM oauth_accounts WHERE id = ? AND user_id = ?')
        .run(target.id, auth.user.id);
      await recordEvent(auth.user.id, {
        eventType: 'auth.oauth.unlink',
        source: provider,
        metadata: { provider },
      });
      return send(response, 200, { unlinked: provider });
    }

    // Encerra TODAS as sessões da conta (todos os dispositivos).
    if (request.method === 'POST' && path === '/api/auth/logout-all') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const result = await db
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(iso(), auth.user.id);
      setCookie(response, 'cactos_session', '', {
        maxAge: 0,
        secure: process.env.NODE_ENV === 'production',
      });
      return send(response, 200, { loggedOut: true, revoked: result.changes });
    }

    if (request.method === 'POST' && path === '/api/taskhub/oauth/start') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const body = await readBody(request);
      const provider = ['github', 'trello', 'notion', 'linear', 'jira'].includes(body.provider)
        ? body.provider
        : null;
      if (!provider)
        return send(response, 400, {
          error: 'invalid_taskhub_provider',
          message: 'Conector de tarefas inválido.',
        });
      if (!taskHubTokenKey())
        return send(response, 503, {
          error: 'taskhub_token_key_not_configured',
          message: 'O cofre do Task Hub ainda não está configurado neste ambiente.',
        });
      const config = taskHubProviderConfig(provider);
      if (!config)
        return send(response, 503, {
          error: 'taskhub_not_configured',
          message: `OAuth ${taskHubProviderLabel(provider)} ainda não está configurado neste ambiente.`,
        });
      const reconnectConnectionId = String(body.connectionId ?? '').trim() || null;
      let expectedExternalAccountId = null;
      if (reconnectConnectionId) {
        const existing = await db
          .prepare(
            'SELECT id, provider, external_account_id FROM taskhub_connections WHERE id = ? AND user_id = ?',
          )
          .get(reconnectConnectionId, auth.user.id);
        if (!existing || existing.provider !== provider)
          return send(response, 404, {
            error: 'taskhub_connection_not_found',
            message: 'A conexão não pertence à sua conta ou não existe.',
          });
        if (!existing.external_account_id)
          return send(response, 409, {
            error: 'taskhub_connection_identity_missing',
            message: 'A conexão não possui uma identidade externa confirmada para reconexão.',
          });
        expectedExternalAccountId = existing.external_account_id;
      }
      const jiraWriteAccess = provider === 'jira' && body.writeAccess === true;
      if (jiraWriteAccess && !config.writeAuthorizationAvailable)
        return send(response, 403, {
          error: 'jira_write_authorization_disabled',
          message:
            'A autorização de gravação Jira está desabilitada neste ambiente. A conexão de leitura continua disponível.',
        });
      const flow = await taskHubAuthorizationUrl(config, auth.user.id, {
        jiraWriteAccess,
        reconnectConnectionId,
        expectedExternalAccountId,
      });
      return send(response, 200, {
        provider,
        authorizationUrl: flow.url,
        flowId: flow.flowId,
        expiresAt: flow.expiresAt,
      });
    }

    const taskHubCallbackMatch = path.match(
      /^\/api\/taskhub\/oauth\/callback\/(github|trello|notion|linear|jira)$/,
    );
    if (request.method === 'GET' && taskHubCallbackMatch) {
      const provider = taskHubCallbackMatch[1];
      const config = taskHubProviderConfig(provider);
      if (!config || !taskHubTokenKey())
        return redirectOAuthError(response, 'taskhub_not_configured');
      const state = String(url.searchParams.get('state') ?? '');
      const code = String(url.searchParams.get('code') ?? '');
      const providerError = String(url.searchParams.get('error') ?? '');
      if (!state || (!code && !providerError))
        return redirectOAuthError(response, 'taskhub_invalid_callback');
      const stateRow = await db
        .prepare(
          'SELECT * FROM taskhub_oauth_states WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > ?',
        )
        .get(hashToken(state), iso());
      const acceptedStateProviders = provider === 'jira' ? ['jira', 'jira_write'] : [provider];
      const jiraWriteAccess = provider === 'jira' && stateRow?.provider === 'jira_write';
      if (
        !stateRow ||
        !acceptedStateProviders.includes(stateRow.provider) ||
        stateRow.redirect_uri !== config.redirectUri
      )
        return redirectOAuthError(response, 'taskhub_invalid_state');
      // O retorno precisa chegar com a mesma sessão Cactos que iniciou o vínculo.
      // Isso impede login CSRF, em que outra pessoa autoriza a conta externa em um state do atacante.
      const callbackSession = await getSession(request);
      if (!callbackSession || callbackSession.user.id !== stateRow.user_id)
        return redirectOAuthError(response, 'taskhub_session_mismatch');
      const consumed = await db
        .prepare(
          'UPDATE taskhub_oauth_states SET consumed_at = ? WHERE state_hash = ? AND consumed_at IS NULL',
        )
        .run(iso(), stateRow.state_hash);
      if (consumed.changes !== 1) return redirectOAuthError(response, 'taskhub_invalid_state');
      if (providerError) {
        const denied = providerError === 'access_denied';
        await db
          .prepare(
            'UPDATE taskhub_oauth_states SET status = ?, error_code = ? WHERE state_hash = ?',
          )
          .run(
            denied ? 'cancelled' : 'failed',
            denied ? 'access_denied' : 'provider_error',
            stateRow.state_hash,
          );
        return redirectOAuthError(
          response,
          denied ? 'taskhub_access_denied' : 'taskhub_oauth_failed',
        );
      }
      try {
        const token = await exchangeTaskHubCode(config, code, stateRow);
        const account = await taskHubAccount(config, token.access_token);
        if (
          stateRow.reconnect_connection_id &&
          account.id !== stateRow.expected_external_account_id
        ) {
          await db
            .prepare(
              "UPDATE taskhub_oauth_states SET status = 'failed', error_code = 'external_account_mismatch' WHERE state_hash = ?",
            )
            .run(stateRow.state_hash);
          return redirectOAuthError(response, 'taskhub_external_account_mismatch');
        }
        const expectedScope = jiraWriteAccess ? config.writeScope : config.scope;
        const scopes = String(token.scope ?? expectedScope)
          .split(/[ ,]+/)
          .map((value) => value.trim())
          .filter(Boolean);
        const timestamp = iso();
        await db
          .prepare(
            "INSERT INTO taskhub_connections (id, user_id, provider, label, external_account_id, scopes_json, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, status, last_sync_at, error, created_at, updated_at, account_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?) ON CONFLICT(user_id, provider, external_account_id) DO UPDATE SET account_name=excluded.account_name, label=excluded.label, scopes_json=excluded.scopes_json, access_token_ciphertext=excluded.access_token_ciphertext, refresh_token_ciphertext=excluded.refresh_token_ciphertext, token_expires_at=excluded.token_expires_at, status='connected', error=NULL, updated_at=excluded.updated_at",
          )
          .run(
            randomUUID(),
            stateRow.user_id,
            provider,
            account.label,
            account.id,
            json(scopes),
            encryptTaskHubSecret(token.access_token),
            token.refresh_token ? encryptTaskHubSecret(token.refresh_token) : null,
            token.expires_in ? future(Number(token.expires_in) * 1000) : null,
            'connected',
            timestamp,
            timestamp,
            account.name ?? null,
          );
        await db
          .prepare("UPDATE taskhub_oauth_states SET status = 'connected' WHERE state_hash = ?")
          .run(stateRow.state_hash);
        await recordEvent(stateRow.user_id, {
          eventType: 'taskhub.connected',
          source: provider,
          metadata: { provider, result: 'connected' },
        });
        response.statusCode = 302;
        response.setHeader(
          'Location',
          `${webBaseUrl}/?taskhub=connected&provider=${encodeURIComponent(provider)}`,
        );
        response.end();
      } catch (error) {
        console.error('[cactos-api] falha no callback do Task Hub', error?.message ?? error);
        await db
          .prepare(
            "UPDATE taskhub_oauth_states SET status = 'failed', error_code = 'exchange_failed' WHERE state_hash = ?",
          )
          .run(stateRow.state_hash);
        return redirectOAuthError(response, 'taskhub_oauth_failed');
      }
      return;
    }

    const taskHubFlowMatch = path.match(/^\/api\/taskhub\/oauth\/flows\/([0-9a-f-]{36})$/);
    if (taskHubFlowMatch && (request.method === 'GET' || request.method === 'DELETE')) {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const row = await db
        .prepare('SELECT * FROM taskhub_oauth_states WHERE flow_id = ? AND user_id = ?')
        .get(taskHubFlowMatch[1], auth.user.id);
      if (!row)
        return send(response, 404, {
          error: 'taskhub_flow_not_found',
          message: 'Fluxo de autorização não encontrado.',
        });
      if (request.method === 'DELETE' && row.status === 'pending') {
        await db
          .prepare(
            "UPDATE taskhub_oauth_states SET consumed_at = COALESCE(consumed_at, ?), status = 'cancelled', error_code = 'cancelled_by_user' WHERE flow_id = ?",
          )
          .run(iso(), row.flow_id);
        row.status = 'cancelled';
        row.error_code = 'cancelled_by_user';
      }
      const expired = row.status === 'pending' && row.expires_at <= iso();
      return send(response, 200, {
        flowId: row.flow_id,
        provider: row.provider === 'jira_write' ? 'jira' : row.provider,
        status: expired ? 'expired' : row.status,
        error: expired ? 'expired' : row.error_code,
        expiresAt: row.expires_at,
      });
    }

    if (request.method === 'GET' && path === '/api/taskhub/providers') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      return send(response, 200, {
        providers: ['github', 'trello', 'notion', 'linear', 'jira'].map((provider) => ({
          provider,
          configured: Boolean(taskHubProviderConfig(provider) && taskHubTokenKey()),
          ...(provider === 'jira'
            ? {
                writeAuthorizationAvailable: Boolean(
                  taskHubProviderConfig(provider)?.writeAuthorizationAvailable,
                ),
              }
            : {}),
          label: taskHubProviderLabel(provider),
        })),
      });
    }

    if (request.method === 'GET' && path === '/api/taskhub/connections') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const connections = (
        await db
          .prepare(
            'SELECT id, provider, label, account_name, external_account_id, scopes_json, status, token_expires_at, last_sync_at, error, created_at, updated_at FROM taskhub_connections WHERE user_id = ? ORDER BY provider, label',
          )
          .all(auth.user.id)
      ).map((connection) => ({
        id: connection.id,
        provider: connection.provider,
        label: connection.label,
        accountName: connection.account_name,
        externalAccountId: connection.external_account_id,
        scopes: JSON.parse(connection.scopes_json),
        status: connection.status,
        tokenExpiresAt: connection.token_expires_at,
        lastSyncAt: connection.last_sync_at,
        error: connection.error,
        createdAt: connection.created_at,
        updatedAt: connection.updated_at,
      }));
      return send(response, 200, { connections });
    }

    const taskHubConnectionMatch = path.match(/^\/api\/taskhub\/connections\/([^/]+)$/);
    if (request.method === 'DELETE' && taskHubConnectionMatch) {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const result = await db
        .prepare('DELETE FROM taskhub_connections WHERE id = ? AND user_id = ?')
        .run(taskHubConnectionMatch[1], auth.user.id);
      if (result.changes !== 1)
        return send(response, 404, {
          error: 'taskhub_connection_not_found',
          message: 'Conexão do Task Hub não encontrada.',
        });
      await recordEvent(auth.user.id, {
        eventType: 'taskhub.disconnected',
        source: 'desktop',
        metadata: { result: 'disconnected' },
      });
      return send(response, 200, { disconnected: true });
    }

    const taskHubSyncMatch = path.match(
      /^\/api\/taskhub\/sync\/(github|trello|notion|linear|jira)$/,
    );
    if (request.method === 'GET' && taskHubSyncMatch) {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const provider = taskHubSyncMatch[1];
      const connectionId = String(url.searchParams.get('connectionId') ?? '');
      const containerId = String(url.searchParams.get('containerId') ?? '').trim();
      let connection = await db
        .prepare('SELECT * FROM taskhub_connections WHERE id = ? AND user_id = ? AND provider = ?')
        .get(connectionId, auth.user.id, provider);
      if (!connection)
        return send(response, 404, {
          error: 'taskhub_connection_not_found',
          message: 'Conexão do Task Hub não encontrada.',
        });
      try {
        let tasks = [];
        let containers = [];
        let paginationComplete = true;
        const warnings = [];
        let selectionStep = null;
        if (provider === 'github') {
          const repositoriesResult = await fetchGithubRepositories(connection);
          connection = repositoriesResult.connection;
          const repositories = repositoriesResult.repositories;
          paginationComplete = repositoriesResult.complete;
          containers = repositories.map((repository) => ({
            id: String(repository.full_name),
            provider,
            externalId: String(repository.full_name),
            type: 'repository',
            title: String(repository.full_name),
            externalUrl: repository.html_url ?? null,
          }));
          let projectsResult = { account: null, projects: [], complete: true, connection };
          try {
            projectsResult = await fetchGithubProjects(connection);
            connection = projectsResult.connection;
          } catch (error) {
            if (Number(error?.status) !== 403) throw error;
            warnings.push({
              code: 'github_projects_scope_missing',
              message:
                'GitHub Issues foram sincronizadas, mas Projects v2 exige o escopo read:project.',
            });
          }
          const projects = projectsResult.projects;
          paginationComplete = paginationComplete && projectsResult.complete;
          containers.push(
            ...projects.map((project) => ({
              id: String(project.id),
              provider,
              externalId: String(project.id),
              type: 'project',
              title: String(project.title ?? project.id),
              externalUrl: project.url ?? null,
            })),
          );
          if (containerId) {
            const repository = repositories.find((item) => String(item.full_name) === containerId);
            if (repository) {
              const [owner, name] = containerId.split('/');
              for (let page = 1; page <= 20; page += 1) {
                const result = await taskHubFetch(
                  connection,
                  `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=all&per_page=100&page=${page}&sort=updated`,
                );
                connection = result.connection;
                const pageTasks = taskHubGithubIssueTasks(result.body, connection.id, containerId);
                tasks.push(...pageTasks);
                if (!Array.isArray(result.body) || result.body.length < 100) break;
                if (page === 20) paginationComplete = false;
              }
            } else {
              const project = projects.find((item) => String(item.id) === containerId);
              if (!project)
                throw Object.assign(new Error('github_container_not_found'), { status: 404 });
              tasks = taskHubGithubProjectTasks(project, connection.id);
            }
          }
        } else if (provider === 'trello') {
          const result = await taskHubFetch(connection, trelloMemberBoardsEndpoint());
          connection = result.connection;
          const boards = Array.isArray(result.body) ? result.body : [];
          containers = boards.map((board) => ({
            id: String(board.id),
            provider,
            externalId: String(board.id),
            type: 'board',
            title: String(board.name ?? board.id),
            externalUrl: board.url ?? null,
          }));
          let selectedBoard = null;
          if (containerId) {
            if (!boards.some((board) => String(board.id) === containerId))
              throw Object.assign(new Error('trello_board_not_accessible'), { status: 404 });
            const boardResult = await taskHubFetch(
              connection,
              trelloBoardDetailsEndpoint(containerId),
            );
            connection = boardResult.connection;
            if (!boardResult.body || String(boardResult.body.id) !== containerId)
              throw Object.assign(new Error('trello_board_response_invalid'), { status: 502 });
            selectedBoard = boardResult.body;
            tasks = normalizeTrelloTasks([selectedBoard], connection.id, containerId);
          }
          // Trello caps long lists at 1,000 objects. The nested board response
          // does not expose a continuation cursor, so never claim completeness
          // when a returned board/list reaches that boundary.
          const selectedBoards = selectedBoard ? [selectedBoard] : [];
          const hitTrelloLimit =
            boards.length >= 1000 ||
            selectedBoards.some(
              (board) =>
                (Array.isArray(board.cards) && board.cards.length >= 1000) ||
                (Array.isArray(board.lists) ? board.lists : []).some(
                  (list) => Array.isArray(list.cards) && list.cards.length >= 1000,
                ),
            );
          if (hitTrelloLimit) {
            paginationComplete = false;
            warnings.push({
              code: 'trello_result_limit_reached',
              message:
                'O Trello limita listas longas a 1.000 itens e não forneceu cursor nesta resposta. Os resultados podem estar incompletos; refine a seleção ou sincronize novamente mais tarde.',
            });
          }
        } else if (provider === 'jira') {
          const result = await syncJiraTaskHub(connection, containerId, taskHubFetch);
          connection = result.connection;
          containers = result.containers;
          tasks = result.tasks;
          paginationComplete = result.paginationComplete;
          warnings.push(...result.warnings);
          selectionStep = result.selectionStep;
        } else if (provider === 'linear') {
          const result = await fetchLinearTaskHub(connection, containerId);
          connection = result.connection;
          containers = result.containers;
          tasks = result.tasks;
          paginationComplete = result.paginationComplete;
          warnings.push(...result.warnings);
        } else {
          const searchableContainers = [];
          let searchCursor = null;
          for (let page = 0; page < 20; page += 1) {
            const searchResult = await taskHubFetch(
              connection,
              'https://api.notion.com/v1/search',
              {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  page_size: 100,
                  ...(searchCursor ? { start_cursor: searchCursor } : {}),
                }),
              },
            );
            connection = searchResult.connection;
            searchableContainers.push(
              ...(Array.isArray(searchResult.body?.results) ? searchResult.body.results : []),
            );
            if (!searchResult.body?.has_more || !searchResult.body?.next_cursor) break;
            searchCursor = searchResult.body.next_cursor;
            if (page === 19) {
              paginationComplete = false;
              warnings.push({
                code: 'notion_container_limit_reached',
                message:
                  'A busca do Notion excedeu o limite operacional de 2.000 resultados; alguns data sources podem não aparecer.',
              });
            }
          }
          const dataSources = searchableContainers.filter(
            (item) => item.object === 'data_source' || item.object === 'database',
          );
          containers = dataSources.map((item) => ({
            id: String(item.id),
            provider,
            externalId: String(item.id),
            type: item.object,
            title: String(item.title?.map((part) => part.plain_text ?? '').join('') || item.id),
            externalUrl: item.url ?? null,
          }));
          if (containerId) {
            let cursor = null;
            for (let page = 0; page < 20; page += 1) {
              const result = await taskHubFetch(
                connection,
                `https://api.notion.com/v1/data_sources/${encodeURIComponent(containerId)}/query`,
                {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    page_size: 100,
                    ...(cursor ? { start_cursor: cursor } : {}),
                  }),
                },
              );
              tasks.push(
                ...(Array.isArray(result.body?.results)
                  ? result.body.results.map((item) =>
                      notionPageTask(item, connection.id, containerId),
                    )
                  : []),
              );
              if (!result.body?.has_more || !result.body?.next_cursor) break;
              cursor = result.body.next_cursor;
              if (page === 19) paginationComplete = false;
            }
          }
        }
        await db
          .prepare(
            "UPDATE taskhub_connections SET last_sync_at = ?, status = 'connected', error = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
          )
          .run(iso(), iso(), connection.id, auth.user.id);
        await recordEvent(auth.user.id, {
          eventType: 'taskhub.sync',
          source: provider,
          metadata: { provider, result: 'success' },
        });
        return send(response, 200, {
          provider,
          connectionId: connection.id,
          containers,
          tasks,
          syncedAt: iso(),
          pagination: { complete: paginationComplete },
          ...(selectionStep ? { selectionStep } : {}),
          warnings,
        });
      } catch (error) {
        const status = Number(error?.status ?? 502);
        const safeStatus = [401, 403, 404, 429].includes(status)
          ? status
          : status === 529
            ? 503
            : 502;
        const retryAfterRaw = error?.retryAfter;
        const retryAfterValue =
          retryAfterRaw == null || String(retryAfterRaw).trim() === ''
            ? Number.NaN
            : Number(retryAfterRaw);
        const retryAfterSeconds =
          (safeStatus === 429 || status === 529) &&
          Number.isFinite(retryAfterValue) &&
          retryAfterValue >= 0
            ? Math.min(Math.floor(retryAfterValue), 3600)
            : null;
        const baseMessage =
          safeStatus === 429
            ? 'O provedor limitou as chamadas. Aguarde antes de sincronizar novamente.'
            : status === 529
              ? 'O provedor está temporariamente sobrecarregado. Tente novamente mais tarde.'
              : safeStatus === 401
                ? 'A autorização expirou. Reconecte o provedor.'
                : safeStatus === 403
                  ? 'A integração não possui permissão para este recurso.'
                  : 'Não foi possível sincronizar este provedor.';
        const message =
          retryAfterSeconds === null
            ? baseMessage
            : `${baseMessage} O provedor recomenda aguardar ${retryAfterSeconds} segundo(s).`;
        await db
          .prepare(
            'UPDATE taskhub_connections SET status = ?, error = ?, updated_at = ? WHERE id = ? AND user_id = ?',
          )
          .run(
            safeStatus === 401 ? 'expired' : 'error',
            `${provider}_${safeStatus}`,
            iso(),
            connection.id,
            auth.user.id,
          );
        return send(
          response,
          safeStatus,
          {
            error: `taskhub_sync_${safeStatus}`,
            message,
            retryAfterSeconds,
          },
          retryAfterSeconds === null ? {} : { 'Retry-After': String(retryAfterSeconds) },
        );
      }
    }

    if (request.method === 'GET' && path === '/api/taskhub/jira/transitions') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const connectionId = String(url.searchParams.get('connectionId') ?? '');
      const containerId = String(url.searchParams.get('containerId') ?? '');
      const issueId = String(url.searchParams.get('issueId') ?? '');
      const connection = await db
        .prepare('SELECT * FROM taskhub_connections WHERE id = ? AND user_id = ? AND provider = ?')
        .get(connectionId, auth.user.id, 'jira');
      if (!connection)
        return send(response, 404, {
          error: 'taskhub_connection_not_found',
          message: 'Conexão Jira não encontrada.',
        });
      const scopes = taskHubConnectionScopes(connection);
      if (!scopes.includes('read:jira-work'))
        return send(response, 403, {
          error: 'jira_read_scope_missing',
          message: 'A conexão Jira não possui o escopo de leitura de issues.',
        });
      try {
        const endpoint = jiraTransitionEndpoint(containerId, issueId);
        const current = await verifyJiraIssueContainer(
          connection,
          containerId,
          issueId,
          taskHubFetch,
        );
        const result = await taskHubFetch(current, endpoint);
        return send(response, 200, {
          transitions: normalizeJiraTransitions(result.body),
        });
      } catch (error) {
        const status = Number(error?.status ?? 502);
        const safeStatus = [400, 401, 403, 404, 429].includes(status) ? status : 502;
        return send(response, safeStatus, {
          error: `jira_transitions_${safeStatus}`,
          message:
            safeStatus === 429
              ? 'O Jira limitou as chamadas. Aguarde antes de consultar as transições novamente.'
              : safeStatus === 401
                ? 'A autorização Jira expirou. Reconecte a conta.'
                : safeStatus === 403
                  ? 'A conta não tem permissão Jira para ver as transições desta issue.'
                  : safeStatus === 404
                    ? 'A issue não está acessível nesta conexão.'
                    : 'Não foi possível consultar as transições Jira disponíveis.',
          retryAfter: error?.retryAfter ?? null,
        });
      }
    }

    if (request.method === 'POST' && path === '/api/taskhub/action') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const body = await readBody(request);
      const provider = ['github', 'trello', 'notion', 'jira'].includes(body.provider)
        ? body.provider
        : null;
      const action = ['comment', 'status'].includes(body.action) ? body.action : null;
      const connectionId = String(body.connectionId ?? '').trim();
      const externalId = String(body.externalId ?? '').trim();
      if (!provider || !action || !connectionId || !externalId)
        return send(response, 400, {
          error: 'invalid_taskhub_action',
          message: 'Ação, provedor, conexão e tarefa são obrigatórios.',
        });
      if (provider === 'jira' && action !== 'status')
        return send(response, 400, {
          error: 'jira_action_not_supported',
          message: 'O conector Jira permite somente transições de status nesta versão.',
        });
      const connection = await db
        .prepare('SELECT * FROM taskhub_connections WHERE id = ? AND user_id = ? AND provider = ?')
        .get(connectionId, auth.user.id, provider);
      if (!connection)
        return send(response, 404, {
          error: 'taskhub_connection_not_found',
          message: 'Conexão do Task Hub não encontrada.',
        });
      const scopes = taskHubConnectionScopes(connection);
      const githubProjectId =
        provider === 'github' && action === 'status'
          ? githubProjectIdFromContainer(body.containerId)
          : null;
      const scopeError =
        githubProjectId && provider === 'github'
          ? githubProjectWriteScopeError(scopes)
          : taskHubWriteScopeError(provider, scopes);
      if (scopeError)
        return send(response, 403, { error: 'taskhub_write_scope_missing', message: scopeError });
      try {
        let propertyName = String(body.propertyName ?? '').trim();
        let propertyType =
          body.propertyType === 'select' || body.propertyType === 'status'
            ? body.propertyType
            : null;
        if (provider === 'notion' && action === 'status' && (!propertyName || !propertyType)) {
          const page = await taskHubFetch(
            connection,
            `https://api.notion.com/v1/pages/${encodeURIComponent(externalId)}`,
          );
          const property = notionWritableProperty(page.body, propertyName, propertyType);
          if (!property)
            return send(response, 400, {
              error: 'notion_status_property_required',
              message:
                'Informe uma propriedade Status/Select compartilhada e compatível no Notion.',
            });
          propertyName = property.name;
          propertyType = property.type;
        }
        let jiraCurrentStatus = null;
        if (provider === 'jira') {
          if (!scopes.includes('read:jira-work'))
            throw Object.assign(new Error('jira_read_scope_missing'), { status: 403 });
          const result = await applyJiraTransition(
            connection,
            body.containerId,
            externalId,
            body.transitionId,
            taskHubFetch,
          );
          jiraCurrentStatus = result.status;
        } else if (githubProjectId && provider === 'github' && action === 'status') {
          await updateGithubProjectStatus(connection, githubProjectId, externalId, body.value);
        } else {
          const taskRequest = buildTaskHubActionRequest(provider, {
            ...body,
            action,
            externalId,
            propertyName,
            propertyType,
          });
          await taskHubFetch(connection, taskRequest.url, taskRequest);
        }
        await recordEvent(auth.user.id, {
          eventType: 'taskhub.action',
          source: provider,
          metadata: { provider, result: 'success', statusCode: 200 },
        });
        return send(response, 200, {
          provider,
          connectionId,
          externalId,
          action,
          ...(jiraCurrentStatus ? { status: jiraCurrentStatus } : {}),
          updatedAt: iso(),
        });
      } catch (error) {
        const status = Number(error?.status ?? 400);
        const safeStatus = [400, 401, 403, 404, 409, 429].includes(status) ? status : 502;
        const message =
          safeStatus === 429
            ? 'O provedor limitou as chamadas. Aguarde antes de tentar novamente.'
            : safeStatus === 401
              ? 'A autorização expirou. Reconecte o provedor.'
              : safeStatus === 403
                ? 'A integração não possui permissão para esta ação.'
                : safeStatus === 404
                  ? 'A tarefa não foi encontrada no provedor.'
                  : safeStatus === 409
                    ? 'O provedor recusou a alteração por conflito.'
                    : error?.message === 'notion_status_property_required'
                      ? 'Informe uma propriedade Status/Select válida do Notion.'
                      : error?.message === 'jira_transition_unavailable'
                        ? 'A transição deixou de estar disponível para o estado atual da issue. Consulte novamente e escolha outra opção.'
                        : error?.message === 'github_project_status_field_not_found'
                          ? 'Este Project não possui um campo Status/State de seleção disponível.'
                          : error?.message === 'github_project_status_option_not_found'
                            ? 'O status informado não existe entre as opções disponíveis deste Project.'
                            : error?.message === 'github_project_item_not_found'
                              ? 'O item não foi encontrado neste Project v2.'
                              : error?.message === 'github_project_items_limit'
                                ? 'O Project excedeu o limite seguro de paginação para localizar este item.'
                                : error?.message === 'github_project_not_found'
                                  ? 'O Project v2 não foi encontrado ou não está acessível.'
                                  : 'Não foi possível executar a ação no provedor.';
        await recordEvent(auth.user.id, {
          eventType: 'taskhub.action',
          source: provider,
          metadata: { provider, result: 'error', statusCode: safeStatus },
        });
        return send(response, safeStatus, {
          error: `taskhub_action_${safeStatus}`,
          message,
          retryAfter: error?.retryAfter ?? null,
        });
      }
    }

    if (request.method === 'POST' && path === '/api/events') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const body = await readBody(request);
      await recordEvent(auth.user.id, body);
      return send(response, 202, { accepted: true });
    }

    if (request.method === 'GET' && /^\/api\/releases\/(alpha|beta|production)$/.test(path)) {
      const channel = path.split('/').at(-1);
      const release = await publicReleaseSource?.(channel).catch(() => null);
      if (!release)
        return send(response, 503, {
          error: 'release_unavailable',
          message: 'Nenhuma release completa está disponível neste canal.',
        });
      return send(response, 200, release.catalog);
    }

    if (request.method === 'GET' && /^\/api\/updates\/(alpha|beta|production)$/.test(path)) {
      const channel = path.split('/').at(-1);
      const release = await publicReleaseSource?.(channel).catch(() => null);
      if (!release)
        return send(response, 404, {
          error: 'updater_manifest_unavailable',
          message: 'Nenhuma atualização assinada e completa está disponível neste canal.',
        });
      return send(response, 200, release.updater);
    }

    if (request.method === 'GET' && path === '/api/updates') {
      const manifest = loadUpdaterManifest();
      if (!manifest)
        return send(response, 404, {
          error: 'updater_manifest_unavailable',
          message: 'Atualizações assinadas ainda não estão configuradas neste ambiente.',
        });
      return send(response, 200, manifest);
    }

    if (request.method === 'GET' && path === '/api/downloads') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const manifest = loadManifest();
      if (!manifest)
        return send(response, 503, {
          error: 'release_manifest_unavailable',
          message: 'Downloads ainda não estão configurados neste ambiente.',
        });
      return send(response, 200, {
        version: manifest.version,
        artifacts: manifest.artifacts.map(({ platform, arch, kind, sha256, size }) => ({
          platform,
          arch,
          kind: kind ?? null,
          sha256,
          size: size ?? null,
        })),
      });
    }

    if (request.method === 'POST' && path === '/api/downloads/grant') {
      const auth = await requireAuth(request, response);
      if (!auth) return;
      const body = await readBody(request);
      const manifest = loadManifest();
      let artifact = manifest?.artifacts.find(
        (item) =>
          item.platform === body.platform &&
          item.arch === body.arch &&
          (!body.kind || item.kind?.toLowerCase() === String(body.kind).toLowerCase()) &&
          item.version === (body.version ?? manifest?.version),
      );
      if (!artifact && publicReleaseSource) {
        for (const channel of ['production', 'beta', 'alpha']) {
          const release = await publicReleaseSource(channel).catch(() => null);
          if (!release || (body.version && release.catalog.version !== body.version)) continue;
          artifact = release.catalog.artifacts.find(
            (item) =>
              item.platform === body.platform &&
              item.arch === body.arch &&
              (!body.kind || item.kind?.toLowerCase() === String(body.kind).toLowerCase()),
          );
          if (artifact) break;
        }
      }
      if (!artifact)
        return send(response, 404, {
          error: 'artifact_not_found',
          message: 'Instalador não encontrado para esta plataforma/arquitetura.',
        });
      const version = artifact.version ?? manifest?.version;
      if (!version)
        return send(response, 404, {
          error: 'artifact_not_found',
          message: 'A versão deste instalador não foi identificada.',
        });
      const token = newToken();
      await db
        .prepare(
          'INSERT INTO download_grants (token_hash, user_id, platform, arch, version, artifact_url, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          hashToken(token),
          auth.user.id,
          artifact.platform,
          artifact.arch,
          version,
          artifact.url,
          iso(),
          future(grantMinutes * 60_000),
        );
      await recordEvent(auth.user.id, {
        eventType: 'download.authorized',
        platform: artifact.platform,
        version,
        source: 'landing',
        metadata: {
          os: artifact.platform,
          arch: artifact.arch,
          version,
        },
      });
      return send(response, 200, {
        downloadUrl: `/api/downloads/artifact?grant=${encodeURIComponent(token)}`,
        expiresInSeconds: grantMinutes * 60,
      });
    }

    if (request.method === 'GET' && path === '/api/downloads/artifact') {
      const token = url.searchParams.get('grant') ?? '';
      const grant = await db
        .prepare(
          'SELECT * FROM download_grants WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?',
        )
        .get(hashToken(token), iso());
      if (!grant)
        return send(response, 401, {
          error: 'invalid_grant',
          message: 'Link de download expirado ou inválido.',
        });
      const claimedAt = iso();
      if (!(await claimDownloadGrant(db, grant.token_hash, claimedAt)))
        return send(response, 401, {
          error: 'invalid_grant',
          message: 'Este link já foi utilizado ou expirou. Solicite um novo link autenticado.',
        });
      await recordEvent(grant.user_id, {
        eventType: 'download.started',
        platform: grant.platform,
        version: grant.version,
        source: 'landing',
        metadata: { os: grant.platform, arch: grant.arch, version: grant.version },
      });
      let upstream;
      try {
        upstream = await fetch(grant.artifact_url, {
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        await recordEvent(grant.user_id, {
          eventType: 'download.failed',
          platform: grant.platform,
          version: grant.version,
          source: 'landing',
          metadata: {
            os: grant.platform,
            arch: grant.arch,
            version: grant.version,
            stage: 'upstream',
          },
        });
        return send(response, 502, {
          error: 'artifact_unavailable',
          message: 'O artefato configurado não respondeu. Gere um novo link e tente novamente.',
        });
      }
      if (!upstream.ok || upstream.status >= 300) {
        await recordEvent(grant.user_id, {
          eventType: 'download.failed',
          platform: grant.platform,
          version: grant.version,
          source: 'landing',
          metadata: {
            os: grant.platform,
            arch: grant.arch,
            version: grant.version,
            stage: 'upstream',
          },
        });
        return send(response, 502, {
          error: 'artifact_unavailable',
          message: 'O artefato configurado não está disponível.',
        });
      }
      response.statusCode = 200;
      response.setHeader(
        'Content-Type',
        upstream.headers.get('content-type') ?? 'application/octet-stream',
      );
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="${artifactDownloadFilename(grant)}"`,
      );
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.once('finish', async () => {
        await recordEvent(grant.user_id, {
          eventType: 'download.completed',
          platform: grant.platform,
          version: grant.version,
          source: 'landing',
          metadata: { os: grant.platform, arch: grant.arch, version: grant.version },
        });
      });
      try {
        if (!upstream.body) throw new Error('artifact_stream_missing');
        await pipeline(Readable.fromWeb(upstream.body), response);
      } catch {
        await recordEvent(grant.user_id, {
          eventType: 'download.failed',
          platform: grant.platform,
          version: grant.version,
          source: 'landing',
          metadata: {
            os: grant.platform,
            arch: grant.arch,
            version: grant.version,
            stage: 'client-transfer',
          },
        });
        if (!response.destroyed && !response.headersSent)
          return send(response, 502, {
            error: 'artifact_transfer_failed',
            message: 'A transferência foi interrompida. Solicite um novo link autenticado.',
          });
        if (!response.destroyed) response.destroy();
      }
      return;
    }

    if (request.method === 'GET' && path === '/api/admin/metrics') {
      if (!(await requireAdmin(request, response))) return;
      return send(response, 200, await metrics(adminMetricFilters(url.searchParams)));
    }

    if (request.method === 'POST' && path === '/api/admin/taskhub/reencrypt') {
      const auth = await requireAdminIdentity(request, response);
      if (!auth) return;
      if (!requireRecentAuth(auth, response)) return;
      const body = await readBody(request);
      const account = await db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(auth.user.id);
      if (!account || !passwordMatches(String(body.currentPassword ?? ''), account.password_hash))
        return send(response, 401, {
          error: 'reauthentication_required',
          message: 'Confirme sua senha para migrar o cofre do Task Hub.',
        });
      if (!taskHubKeys().current || !taskHubKeys().old)
        return send(response, 503, {
          error: 'taskhub_dual_key_configuration_required',
          message: 'Configure temporariamente as chaves atual e anterior antes da migração.',
        });
      try {
        const result = await reencryptTaskHubConnections(db, process.env, async (tx, summary) => {
          await tx
            .prepare(
              'INSERT INTO admin_actions (id, admin_user_id, action, target_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(
              randomUUID(),
              auth.user.id,
              'admin.taskhub.keys.reencrypted',
              null,
              json(safeMetadata(summary)),
              iso(),
            );
        });
        return send(response, 200, result);
      } catch (error) {
        console.error(
          '[cactos-api] migração do cofre Task Hub falhou:',
          error?.code ?? error?.message ?? 'unknown_error',
        );
        return send(response, 500, {
          error: 'taskhub_reencryption_failed',
          message: 'A migração não foi concluída; nenhuma alteração parcial foi mantida.',
        });
      }
    }

    if (request.method === 'GET' && path === '/api/admin/mfa/status') {
      const auth = await requireAdminIdentity(request, response);
      if (!auth) return;
      response.setHeader('Cache-Control', 'no-store');
      if (!(await adminMfaSchemaAvailable()))
        return send(response, 503, {
          error: 'admin_mfa_migration_required',
          message: 'O mantenedor precisa aplicar a migração de MFA individual.',
        });
      const factor = await db
        .prepare('SELECT enabled_at FROM admin_mfa_factors WHERE user_id=?')
        .get(auth.user.id);
      const recovery = await db
        .prepare(
          'SELECT COUNT(*) AS count FROM admin_mfa_recovery_codes WHERE user_id=? AND used_at IS NULL',
        )
        .get(auth.user.id);
      return send(response, 200, {
        required: adminMfaRequired,
        enabled: Boolean(factor?.enabled_at),
        encryptionAvailable: Boolean(adminMfaEncryptionKey()),
        recoveryCodesRemaining: recovery?.count ?? 0,
      });
    }

    if (request.method === 'POST' && path === '/api/admin/mfa/enroll') {
      const auth = await requireAdminIdentity(request, response);
      if (!auth) return;
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Pragma', 'no-cache');
      if (!(await adminMfaSchemaAvailable()))
        return send(response, 503, {
          error: 'admin_mfa_migration_required',
          message: 'O mantenedor precisa aplicar a migração de MFA individual.',
        });
      const body = await readBody(request);
      if (!adminMfaEncryptionKey())
        return send(response, 503, {
          error: 'admin_mfa_key_unavailable',
          message: 'O servidor não tem uma chave segura para armazenar fatores MFA.',
        });
      const account = await db
        .prepare('SELECT password_hash FROM users WHERE id=?')
        .get(auth.user.id);
      if (!account || !passwordMatches(String(body.password ?? ''), account.password_hash))
        return send(response, 401, {
          error: 'reauthentication_required',
          message: 'Confirme sua senha para configurar o MFA.',
        });
      const current = await db
        .prepare('SELECT enabled_at FROM admin_mfa_factors WHERE user_id=?')
        .get(auth.user.id);
      if (current?.enabled_at)
        return send(response, 409, {
          error: 'admin_mfa_already_enabled',
          message: 'O MFA já está ativo nesta conta.',
        });
      const secret = base32Encode(randomBytes(20));
      const encrypted = encryptAdminMfaSecret(auth.user.id, secret);
      const now = iso();
      await db
        .prepare(
          `INSERT INTO admin_mfa_factors (user_id, secret_ciphertext, enabled_at, pending_expires_at, last_counter, created_at, updated_at)
        VALUES (?, ?, NULL, ?, -1, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext=excluded.secret_ciphertext, enabled_at=NULL,
          pending_expires_at=excluded.pending_expires_at, last_counter=-1, updated_at=excluded.updated_at`,
        )
        .run(auth.user.id, encrypted, future(10 * 60_000), now, now);
      await recordAdminAction(auth, 'admin.mfa.enrollment_started');
      const issuer = encodeURIComponent('Cactos');
      const otpauthUrl = `otpauth://totp/Cactos:${encodeURIComponent(auth.user.email)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
      return send(response, 200, { secret, otpauthUrl, expiresInSeconds: 600 });
    }

    if (request.method === 'POST' && path === '/api/admin/mfa/confirm') {
      const auth = await requireAdminIdentity(request, response);
      if (!auth) return;
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Pragma', 'no-cache');
      if (!(await adminMfaSchemaAvailable()))
        return send(response, 503, {
          error: 'admin_mfa_migration_required',
          message: 'O mantenedor precisa aplicar a migração de MFA individual.',
        });
      const body = await readBody(request);
      const factor = await db
        .prepare('SELECT * FROM admin_mfa_factors WHERE user_id=? AND enabled_at IS NULL')
        .get(auth.user.id);
      if (
        !factor ||
        !factor.pending_expires_at ||
        Date.parse(factor.pending_expires_at) <= Date.now()
      )
        return send(response, 410, {
          error: 'admin_mfa_enrollment_expired',
          message: 'A configuração expirou. Inicie novamente.',
        });
      if (!adminMfaEncryptionKey())
        return send(response, 503, {
          error: 'admin_mfa_key_unavailable',
          message: 'A chave de criptografia MFA não está disponível.',
        });
      const sourceHash = mfaSourceHash(auth, request);
      const lock = await db
        .prepare('SELECT locked_until FROM admin_mfa_attempts WHERE user_id=? AND source_hash=?')
        .get(auth.user.id, sourceHash);
      if (lock?.locked_until && Date.parse(lock.locked_until) > Date.now())
        return send(response, 429, {
          error: 'admin_mfa_rate_limited',
          message: 'Muitas tentativas MFA. Aguarde 15 minutos.',
        });
      const secret = decryptAdminMfaSecret(auth.user.id, factor.secret_ciphertext);
      const counter = matchingTotpCounter(secret, String(body.code ?? ''));
      if (counter === null || counter <= factor.last_counter) {
        const locked = await recordMfaFailure(auth, request);
        return send(response, locked ? 429 : 401, {
          error: locked ? 'admin_mfa_rate_limited' : 'admin_mfa_invalid_code',
          message: locked
            ? 'Muitas tentativas MFA. Aguarde 15 minutos.'
            : 'O código TOTP não é válido. Confira o relógio e tente novamente.',
        });
      }
      const recoveryCodes = Array.from({ length: 10 }, () =>
        randomBytes(12).toString('hex').toUpperCase(),
      );
      await db.transaction(async (tx) => {
        await tx
          .prepare(
            'UPDATE admin_mfa_factors SET enabled_at=?, pending_expires_at=NULL, last_counter=?, updated_at=? WHERE user_id=?',
          )
          .run(iso(), counter, iso(), auth.user.id);
        await tx.prepare('DELETE FROM admin_mfa_recovery_codes WHERE user_id=?').run(auth.user.id);
        const insertCode = tx.prepare(
          'INSERT INTO admin_mfa_recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)',
        );
        for (const code of recoveryCodes)
          await insertCode.run(
            auth.user.id,
            createHash('sha256').update(code.toLowerCase()).digest('hex'),
            iso(),
          );
        await tx
          .prepare(
            `INSERT INTO admin_mfa_sessions (session_id, user_id, verified_until, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(session_id) DO UPDATE SET user_id=excluded.user_id, verified_until=excluded.verified_until, created_at=excluded.created_at`,
          )
          .run(auth.session.id, auth.user.id, iso(new Date(Date.now() + 5 * 60_000)), iso());
        await tx
          .prepare('DELETE FROM admin_mfa_attempts WHERE user_id=? AND source_hash=?')
          .run(auth.user.id, mfaSourceHash(auth, request));
      });
      await recordAdminAction(auth, 'admin.mfa.enabled');
      return send(response, 200, { enabled: true, recoveryCodes });
    }

    if (request.method === 'POST' && path === '/api/admin/mfa/disable') {
      const auth = await requireAdminIdentity(request, response);
      if (!auth) return;
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Pragma', 'no-cache');
      if (!(await adminMfaSchemaAvailable()))
        return send(response, 503, {
          error: 'admin_mfa_migration_required',
          message: 'O mantenedor precisa aplicar a migração de MFA individual.',
        });
      if (adminMfaRequired)
        return send(response, 409, {
          error: 'admin_mfa_required_by_policy',
          message: 'A política deste servidor exige MFA para administradores.',
        });
      const body = await readBody(request);
      const account = await db
        .prepare('SELECT password_hash FROM users WHERE id=?')
        .get(auth.user.id);
      if (!account || !passwordMatches(String(body.password ?? ''), account.password_hash))
        return send(response, 401, {
          error: 'reauthentication_required',
          message: 'Confirme sua senha para desativar o MFA.',
        });
      const verified = await verifyAdminFactor(auth, request, String(body.code ?? ''));
      if (!verified.ok)
        return send(response, verified.locked ? 429 : 401, {
          error: verified.locked ? 'admin_mfa_rate_limited' : 'admin_mfa_required',
          message: verified.locked
            ? 'Muitas tentativas MFA. Aguarde 15 minutos.'
            : 'Informe um fator MFA válido para desativá-lo.',
        });
      await db.prepare('DELETE FROM admin_mfa_factors WHERE user_id=?').run(auth.user.id);
      await db.prepare('DELETE FROM admin_mfa_recovery_codes WHERE user_id=?').run(auth.user.id);
      await db.prepare('DELETE FROM admin_mfa_sessions WHERE session_id=?').run(auth.session.id);
      await recordAdminAction(auth, 'admin.mfa.disabled');
      return send(response, 200, { enabled: false });
    }

    if (request.method === 'GET' && path === '/api/admin/health') {
      if (!(await requireAdmin(request, response))) return;
      return send(response, 200, await healthMetrics(adminMetricFilters(url.searchParams)));
    }

    if (request.method === 'GET' && path === '/api/admin/releases') {
      if (!(await requireAdmin(request, response))) return;
      const manifest = loadManifest();
      const draft = await db
        .prepare('SELECT * FROM release_drafts ORDER BY updated_at DESC LIMIT 1')
        .get();
      return send(response, 200, {
        configured: manifest
          ? {
              version: manifest.version,
              artifacts: manifest.artifacts.map(
                ({ platform, arch, kind, version, sha256, size, url }) => ({
                  platform,
                  arch,
                  kind,
                  version,
                  sha256,
                  size: size ?? null,
                  url,
                }),
              ),
            }
          : null,
        draft: releaseDraftPayload(draft),
        publication: {
          enabled: false,
          message:
            'O console salva rascunhos auditáveis. Publicação continua sendo uma etapa externa aprovada pelo mantenedor.',
        },
      });
    }

    if (request.method === 'POST' && path === '/api/admin/release-drafts') {
      const auth = await requireAdmin(request, response);
      if (!auth) return;
      const result = validateReleaseDraft(await await readBody(request));
      if (!result.valid)
        return send(response, 400, {
          error: 'invalid_release_draft',
          message: 'Rascunho de release inválido.',
          details: result.errors,
        });
      const timestamp = iso();
      const current = await db
        .prepare('SELECT id FROM release_drafts ORDER BY updated_at DESC LIMIT 1')
        .get();
      const id = current?.id ?? randomUUID();
      if (current) {
        await db
          .prepare(
            'UPDATE release_drafts SET version = ?, changelog = ?, announcement = ?, manifest_json = ?, created_by = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            result.manifest.version,
            result.changelog,
            result.announcement,
            json(result.manifest),
            auth.user.id,
            timestamp,
            id,
          );
      } else {
        await db
          .prepare(
            'INSERT INTO release_drafts (id, version, changelog, announcement, manifest_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            id,
            result.manifest.version,
            result.changelog,
            result.announcement,
            json(result.manifest),
            auth.user.id,
            timestamp,
            timestamp,
          );
      }
      await recordAdminAction(auth, 'release.draft.save', id, { version: result.manifest.version });
      return send(response, 200, {
        draft: releaseDraftPayload(
          await db.prepare('SELECT * FROM release_drafts WHERE id = ?').get(id),
        ),
        publication: {
          enabled: false,
          message: 'Rascunho salvo. Nenhum download, artefato ou release foi publicado.',
        },
      });
    }

    if (request.method === 'GET' && path === '/api/admin/users') {
      if (!(await requireAdmin(request, response))) return;
      const query = String(url.searchParams.get('q') ?? '')
        .trim()
        .slice(0, 120);
      const users = query
        ? await db
            .prepare(
              'SELECT id, name, email, role, email_verified, created_at, last_login_at, blocked_at FROM users WHERE LOWER(name) LIKE LOWER(?) OR LOWER(email) LIKE LOWER(?) ORDER BY created_at DESC LIMIT 200',
            )
            .all(`%${query}%`, `%${query}%`)
        : await db
            .prepare(
              'SELECT id, name, email, role, email_verified, created_at, last_login_at, blocked_at FROM users ORDER BY created_at DESC LIMIT 200',
            )
            .all();
      return send(response, 200, {
        query,
        users: users.map((user) => ({ ...user, emailVerified: Boolean(user.email_verified) })),
      });
    }

    if (request.method === 'POST' && path === '/api/admin/users/block') {
      const auth = await requireAdmin(request, response);
      if (!auth) return;
      const body = await readBody(request);
      if (!body.userId || body.userId === auth.user.id)
        return send(response, 400, { error: 'invalid_target', message: 'Alvo inválido.' });
      await db
        .prepare('UPDATE users SET blocked_at = ? WHERE id = ?')
        .run(body.blocked ? iso() : null, body.userId);
      await db
        .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ?')
        .run(iso(), body.userId);
      await recordAdminAction(auth, body.blocked ? 'user.block' : 'user.unblock', body.userId, {});
      return send(response, 200, { updated: true });
    }

    if (request.method === 'GET' && path === '/api/admin/sessions') {
      const auth = await requireAdmin(request, response);
      if (!auth) return;
      const userId = url.searchParams.get('userId');
      const sessions = await db
        .prepare(
          'SELECT id, user_id, user_agent, created_at, last_seen_at, expires_at, revoked_at FROM sessions WHERE (CAST(? AS TEXT) IS NULL OR user_id = ?) ORDER BY created_at DESC LIMIT 500',
        )
        .all(userId, userId);
      return send(response, 200, { sessions });
    }

    if (request.method === 'POST' && path === '/api/admin/sessions/revoke') {
      const auth = await requireAdmin(request, response);
      if (!auth) return;
      const body = await readBody(request);
      if (!body.sessionId && !body.userId)
        return send(response, 400, {
          error: 'invalid_target',
          message: 'Informe uma sessão ou conta.',
        });
      const result = body.sessionId
        ? await db
            .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
            .run(iso(), body.sessionId)
        : await db
            .prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
            .run(iso(), body.userId);
      await recordAdminAction(auth, 'session.revoke', body.sessionId ?? body.userId, {
        sessions: result.changes,
      });
      return send(response, 200, { revoked: result.changes });
    }

    if (request.method === 'GET' && path === '/api/admin/audit') {
      const auth = await requireAdmin(request, response);
      if (!auth) return;
      const actions = await db
        .prepare(
          'SELECT id, admin_user_id, action, target_id, metadata_json, created_at FROM admin_actions ORDER BY created_at DESC LIMIT 200',
        )
        .all();
      return send(response, 200, {
        actions: actions.map((action) => ({
          ...action,
          metadata: JSON.parse(action.metadata_json),
        })),
      });
    }

    send(response, 404, { error: 'not_found', message: 'Rota não encontrada.' });
  } catch (error) {
    const message =
      error?.message === 'payload_too_large'
        ? 'Payload excede o limite permitido.'
        : error?.message === 'invalid_json'
          ? 'JSON inválido.'
          : error?.message === 'invalid_event_type'
            ? 'Evento de telemetria não permitido.'
            : 'Erro interno do serviço.';
    console.error('[cactos-api]', error?.message ?? error);
    if (isUniqueViolation(error))
      return send(response, 409, { error: 'conflict', message: 'Registro já existente.' });
    send(
      response,
      error?.message === 'payload_too_large' ||
        error?.message === 'invalid_json' ||
        error?.message === 'invalid_event_type'
        ? 400
        : 500,
      {
        error: error?.message === 'invalid_event_type' ? 'invalid_event_type' : 'request_failed',
        message,
      },
    );
  }
}

await bootstrapAdmin();
const server = createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    console.error('erro não tratado na requisição:', error?.message ?? error);
    if (!response.headersSent) send(response, 500, { error: 'internal_error' });
    else response.end();
  }
});
server.listen(port, host, () => console.log(`Cactos API ouvindo em http://${host}:${port}`));

// Heroku envia SIGTERM ao reiniciar/implantar: para de aceitar conexões e fecha o banco.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    server.close(() => void db.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 8_000).unref();
  });
}
