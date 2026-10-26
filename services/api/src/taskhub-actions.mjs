const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);

export function buildTaskHubActionRequest(provider, input) {
  const action = String(input.action ?? '').trim();
  const value = String(input.value ?? '').trim();
  if (!['comment', 'status'].includes(action)) throw new Error('taskhub_action_not_supported');
  if (!value || value.length > 20_000) throw new Error('taskhub_action_value_invalid');

  if (provider === 'github') {
    const reference = parseGithubIssueUrl(input.externalUrl);
    if (!reference) throw new Error('github_issue_url_required');
    const endpoint = `https://api.github.com/repos/${encodeURIComponent(reference.owner)}/${encodeURIComponent(reference.repo)}/issues/${reference.number}`;
    if (action === 'comment') return { method: 'POST', url: `${endpoint}/comments`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: value }) };
    if (!['open', 'closed'].includes(value)) throw new Error('github_issue_state_invalid');
    return { method: 'PATCH', url: endpoint, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: value }) };
  }

  if (provider === 'trello') {
    const cardId = safeExternalId(input.externalId);
    if (!cardId) throw new Error('trello_card_id_invalid');
    if (action === 'comment') return { method: 'POST', url: `https://api.trello.com/1/cards/${encodeURIComponent(cardId)}/actions/comments?text=${encodeURIComponent(value)}`, headers: {}, body: undefined };
    if (!['open', 'closed'].includes(value)) throw new Error('trello_card_state_invalid');
    const body = new URLSearchParams({ closed: String(value === 'closed') });
    return { method: 'PUT', url: `https://api.trello.com/1/cards/${encodeURIComponent(cardId)}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body };
  }

  if (provider === 'notion') {
    const pageId = safeNotionId(input.externalId);
    if (!pageId) throw new Error('notion_page_id_invalid');
    if (action === 'comment') return { method: 'POST', url: 'https://api.notion.com/v1/comments', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parent: { page_id: pageId }, rich_text: [{ type: 'text', text: { content: value } }] }) };
    const propertyName = String(input.propertyName ?? '').trim();
    const propertyType = input.propertyType === 'select' ? 'select' : input.propertyType === 'status' ? 'status' : null;
    if (!propertyName || propertyName.length > 100 || !propertyType) throw new Error('notion_status_property_required');
    const propertyValue = propertyType === 'status' ? { status: { name: value } } : { select: { name: value } };
    return { method: 'PATCH', url: `https://api.notion.com/v1/pages/${encodeURIComponent(pageId)}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ properties: { [propertyName]: propertyValue } }) };
  }

  throw new Error('taskhub_provider_not_supported');
}

export function parseGithubIssueUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    if (url.protocol !== 'https:' || !GITHUB_HOSTS.has(url.hostname.toLowerCase())) return null;
    const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)(?:\/.*)?$/);
    return match ? { owner: match[1], repo: match[2], number: match[3] } : null;
  } catch {
    return null;
  }
}

function safeExternalId(value) {
  const id = String(value ?? '').trim();
  return /^[A-Za-z0-9_-]{6,128}$/.test(id) ? id : null;
}

function safeNotionId(value) {
  const id = String(value ?? '').trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}
