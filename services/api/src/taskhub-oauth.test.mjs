import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJiraAuthorizationUrl, buildTaskHubTokenRequest } from './taskhub-oauth.mjs';

const notion = { provider: 'notion', clientId: 'notion-client', clientSecret: 'notion-secret' };
const trello = { provider: 'trello', clientId: 'trello-client', clientSecret: 'trello-secret' };
const linear = { provider: 'linear', clientId: 'linear-client', clientSecret: 'linear-secret' };
const jira = { provider: 'jira', clientId: 'jira-client', clientSecret: 'jira-secret' };

test('Jira OAuth solicita apenas leitura de issues e refresh offline via app compartilhado', () => {
  const url = new URL(
    buildJiraAuthorizationUrl(
      { ...jira, redirectUri: 'https://cactos.example/api/taskhub/oauth/callback/jira' },
      'state-test',
    ),
  );
  assert.equal(url.origin, 'https://auth.atlassian.com');
  assert.equal(url.searchParams.get('audience'), 'api.atlassian.com');
  assert.equal(url.searchParams.get('scope'), 'read:me read:jira-work offline_access');
  assert.equal(url.searchParams.get('state'), 'state-test');
  assert.equal(
    url.searchParams.get('redirect_uri'),
    'https://cactos.example/api/taskhub/oauth/callback/jira',
  );
  assert.equal(url.searchParams.get('client_secret'), null);
});

test('Jira só pede write:jira-work quando a pessoa inicia o fluxo de autorização ampliada', () => {
  const url = new URL(
    buildJiraAuthorizationUrl(
      { ...jira, redirectUri: 'https://cactos.example/api/taskhub/oauth/callback/jira' },
      'write-state',
      { writeAccess: true },
    ),
  );
  assert.equal(
    url.searchParams.get('scope'),
    'read:me read:jira-work write:jira-work offline_access',
  );
  assert.equal(url.searchParams.get('prompt'), 'consent');
});

test('Jira troca e renova tokens no servidor sem enviar segredo ao navegador', () => {
  const exchange = buildTaskHubTokenRequest(jira, {
    grantType: 'authorization_code',
    code: 'jira-code',
    redirectUri: 'https://cactos.example/callback',
  });
  const params = new URLSearchParams(exchange.body);
  assert.equal(params.get('client_id'), 'jira-client');
  assert.equal(params.get('client_secret'), 'jira-secret');
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(params.get('code'), 'jira-code');
  const refresh = new URLSearchParams(
    buildTaskHubTokenRequest(jira, {
      grantType: 'refresh_token',
      refreshToken: 'rotating-token',
    }).body,
  );
  assert.equal(refresh.get('refresh_token'), 'rotating-token');
});

test('Notion usa Basic Auth e JSON no exchange OAuth', async () => {
  const request = buildTaskHubTokenRequest(notion, {
    grantType: 'authorization_code',
    code: 'code-1',
    redirectUri: 'https://cactos.test/notion/callback',
  });
  assert.equal(
    request.headers.authorization,
    `Basic ${Buffer.from('notion-client:notion-secret').toString('base64')}`,
  );
  assert.equal(request.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(request.body), {
    grant_type: 'authorization_code',
    code: 'code-1',
    redirect_uri: 'https://cactos.test/notion/callback',
  });
  assert.ok(!request.body.includes('notion-secret'));
});

test('Notion usa Basic Auth e JSON no refresh', () => {
  const request = buildTaskHubTokenRequest(notion, {
    grantType: 'refresh_token',
    refreshToken: 'refresh-1',
  });
  assert.equal(
    request.headers.authorization,
    `Basic ${Buffer.from('notion-client:notion-secret').toString('base64')}`,
  );
  assert.deepEqual(JSON.parse(request.body), {
    grant_type: 'refresh_token',
    refresh_token: 'refresh-1',
  });
});

test('Trello mantém form-urlencoded com PKCE no exchange', async () => {
  const request = buildTaskHubTokenRequest(trello, {
    grantType: 'authorization_code',
    code: 'code-2',
    redirectUri: 'https://cactos.test/trello/callback',
    codeVerifier: 'verifier-2',
  });
  assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
  const params = new URLSearchParams(request.body);
  assert.equal(params.get('client_id'), 'trello-client');
  assert.equal(params.get('client_secret'), 'trello-secret');
  assert.equal(params.get('code_verifier'), 'verifier-2');
});

test('Linear usa OAuth oficial form-urlencoded com PKCE sem expor segredo na resposta', () => {
  const request = buildTaskHubTokenRequest(linear, {
    grantType: 'authorization_code',
    code: 'linear-code',
    redirectUri: 'https://cactos.example/api/taskhub/oauth/callback/linear',
    codeVerifier: 'linear-verifier',
  });
  const params = new URLSearchParams(request.body);
  assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(params.get('client_id'), 'linear-client');
  assert.equal(params.get('client_secret'), 'linear-secret');
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(
    params.get('redirect_uri'),
    'https://cactos.example/api/taskhub/oauth/callback/linear',
  );
  assert.equal(params.get('code_verifier'), 'linear-verifier');
  assert.equal(request.headers.authorization, undefined);
});

test('Linear atualiza access e refresh token usando o fluxo de rotação oficial', () => {
  const request = buildTaskHubTokenRequest(linear, {
    grantType: 'refresh_token',
    refreshToken: 'rotating-refresh-token',
  });
  const params = new URLSearchParams(request.body);
  assert.equal(params.get('grant_type'), 'refresh_token');
  assert.equal(params.get('refresh_token'), 'rotating-refresh-token');
  assert.equal(params.get('client_id'), 'linear-client');
  assert.equal(params.get('client_secret'), 'linear-secret');
});
