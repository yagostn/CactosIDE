export function buildTaskHubTokenRequest(config, values) {
  if (config.provider === 'notion') {
    const credentials = Buffer.from(`${config.clientId}:${config.clientSecret}`, 'utf8').toString('base64');
    const body = values.grantType === 'refresh_token'
      ? { grant_type: 'refresh_token', refresh_token: values.refreshToken }
      : { grant_type: 'authorization_code', code: values.code, redirect_uri: values.redirectUri };
    return {
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Basic ${credentials}` },
      body: JSON.stringify(body),
    };
  }

  const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, grant_type: values.grantType });
  if (values.grantType === 'refresh_token') body.set('refresh_token', values.refreshToken);
  else {
    body.set('code', values.code);
    body.set('redirect_uri', values.redirectUri);
    if (values.codeVerifier) body.set('code_verifier', values.codeVerifier);
  }
  return { headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body };
}

export function buildJiraAuthorizationUrl(config, state, { writeAccess = false } = {}) {
  const url = new URL('https://auth.atlassian.com/authorize');
  url.search = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: config.clientId,
    scope: writeAccess
      ? 'read:me read:jira-work write:jira-work offline_access'
      : 'read:me read:jira-work offline_access',
    redirect_uri: config.redirectUri,
    state,
    response_type: 'code',
    prompt: 'consent',
  }).toString();
  return url.toString();
}
