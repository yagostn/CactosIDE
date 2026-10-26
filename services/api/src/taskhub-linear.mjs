export const LINEAR_GRAPHQL_ENDPOINT = 'https://api.linear.app/graphql';

export const LINEAR_TEAMS_QUERY = `query CactosTeams($after: String) {
  teams(first: 50, after: $after) {
    nodes { id name key }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const LINEAR_PROJECTS_QUERY = `query CactosProjects($after: String) {
  projects(first: 50, after: $after) {
    nodes { id name url }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const LINEAR_ISSUES_QUERY = `query CactosIssues($filter: IssueFilter!, $after: String) {
  issues(first: 50, after: $after, filter: $filter, orderBy: updatedAt) {
    nodes {
      id identifier title description url updatedAt dueDate priority
      state { name type }
      assignee { name }
      team { id name key }
      project { id name }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export function linearIssuesFilter(container) {
  const id = String(container?.id ?? '').trim();
  if (!/^[0-9a-f-]{20,64}$/i.test(id)) throw new Error('linear_container_id_invalid');
  if (container.type === 'team') return { team: { id: { eq: id } } };
  if (container.type === 'project') return { project: { id: { eq: id } } };
  throw new Error('linear_container_type_invalid');
}

export function linearTaskStatus(stateType) {
  switch (String(stateType ?? '').toLowerCase()) {
    case 'started':
      return 'in_progress';
    case 'completed':
      return 'done';
    case 'canceled':
      return 'closed';
    case 'triage':
    case 'backlog':
    case 'unstarted':
      return 'open';
    default:
      return 'unknown';
  }
}

export function linearTaskPriority(priority) {
  const value = Number(priority);
  if (value === 1) return 'urgent';
  if (value === 2) return 'high';
  if (value === 3) return 'normal';
  if (value === 4) return 'low';
  return null;
}

export function normalizeLinearTask(issue, connectionId, containerId) {
  const externalId = String(issue?.identifier ?? '').trim();
  const title = String(issue?.title ?? '').trim();
  const updatedAt = String(issue?.updatedAt ?? '').trim();
  if (!externalId || !title || !Number.isFinite(Date.parse(updatedAt))) return null;
  const url = String(issue.url ?? '');
  let externalUrl = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname === 'linear.app') externalUrl = url;
  } catch {
    externalUrl = null;
  }
  return {
    provider: 'linear',
    connectionId,
    externalId,
    externalUrl,
    containerId,
    title,
    description: typeof issue.description === 'string' ? issue.description : null,
    status: linearTaskStatus(issue.state?.type),
    priority: linearTaskPriority(issue.priority),
    assignees: issue.assignee?.name ? [String(issue.assignee.name)] : [],
    dueAt: issue.dueDate ? String(issue.dueDate) : null,
    updatedAt,
    capabilities: ['read', 'assignees', 'due-date', ...(issue.project ? ['projects'] : [])],
  };
}

export function linearGraphqlError(body, headers = null, now = Date.now()) {
  if (!Array.isArray(body?.errors) || body.errors.length === 0) return null;
  const messages = body.errors.map((item) => String(item?.message ?? '').toLowerCase());
  const codes = body.errors.map((item) => String(item?.extensions?.code ?? '').toUpperCase());
  const rateLimited = codes.includes('RATELIMITED');
  const forbidden = codes.some((code) => ['FORBIDDEN', 'UNAUTHENTICATED', 'AUTHENTICATION_ERROR'].includes(code))
    || messages.some((message) => /unauthori[sz]ed|forbidden|authentication required/.test(message));
  const retryAfterHeader = headers?.get?.('retry-after');
  const resetHeader = headers?.get?.('x-ratelimit-requests-reset')
    ?? headers?.get?.('x-ratelimit-endpoint-requests-reset');
  const retryAfter = retryAfterHeader != null && /^\d+(?:\.\d+)?$/.test(retryAfterHeader)
    ? Math.max(0, Math.ceil(Number(retryAfterHeader)))
    : resetHeader != null && /^\d+$/.test(resetHeader)
      ? Math.max(0, Math.ceil((Number(resetHeader) - now) / 1000))
      : null;
  return Object.assign(new Error(rateLimited ? 'linear_rate_limited' : 'linear_graphql_request_failed'), {
    status: rateLimited ? 429 : forbidden ? 403 : 502,
    ...(retryAfter === null ? {} : { retryAfter }),
  });
}
