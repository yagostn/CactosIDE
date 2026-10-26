const ISSUE_FIELDS = [
  'summary',
  'description',
  'status',
  'priority',
  'assignee',
  'duedate',
  'updated',
  'project',
  'issuetype',
];

export function jiraTransitionEndpoint(containerId, issueId) {
  const [, cloudId, projectId, projectKey, ...extra] = String(containerId ?? '').split('|');
  const issue = String(issueId ?? '');
  if (
    extra.length ||
    !/^[a-f0-9-]{16,64}$/i.test(cloudId ?? '') ||
    !/^\d+$/.test(projectId ?? '') ||
    !/^[A-Z][A-Z0-9_]{0,99}$/.test(projectKey ?? '') ||
    !(/^[0-9]+$/.test(issue) || /^[A-Z][A-Z0-9_]{0,99}-\d+$/.test(issue))
  ) {
    throw Object.assign(new Error('jira_transition_target_invalid'), { status: 400 });
  }
  return `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/issue/${encodeURIComponent(issue)}/transitions`;
}

export function jiraTransitionPayload(transitionId) {
  const id = String(transitionId ?? '').trim();
  if (!/^\d{1,20}$/.test(id)) throw new Error('jira_transition_id_invalid');
  return { transition: { id } };
}

export function normalizeJiraTransitions(value) {
  return (Array.isArray(value?.transitions) ? value.transitions : [])
    .filter(
      (transition) =>
        /^\d{1,20}$/.test(String(transition?.id ?? '')) && String(transition?.name ?? '').trim(),
    )
    .map((transition) => ({
      id: String(transition.id),
      name: String(transition.name).trim().slice(0, 200),
      to: transition.to?.name ? String(transition.to.name).slice(0, 200) : null,
    }));
}

export async function verifyJiraIssueContainer(connection, containerId, issueId, request) {
  const [, , projectId, projectKey] = String(containerId ?? '').split('|');
  const issueEndpoint = jiraTransitionEndpoint(containerId, issueId).replace(/\/transitions$/, '');
  const result = await request(connection, `${issueEndpoint}?fields=project`);
  const project = result.body?.fields?.project;
  if (
    String(project?.id ?? '') !== projectId &&
    String(project?.key ?? '').toUpperCase() !== projectKey
  ) {
    throw Object.assign(new Error('jira_issue_not_in_project'), { status: 404 });
  }
  return result.connection;
}

export async function applyJiraTransition(connection, containerId, issueId, transitionId, request) {
  const endpoint = jiraTransitionEndpoint(containerId, issueId);
  let current = await verifyJiraIssueContainer(connection, containerId, issueId, request);
  const available = await request(current, endpoint);
  current = available.connection;
  const transition = normalizeJiraTransitions(available.body).find(
    (item) => item.id === String(transitionId),
  );
  if (!transition) throw Object.assign(new Error('jira_transition_unavailable'), { status: 409 });
  const applied = await request(current, endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(jiraTransitionPayload(transition.id)),
  });
  current = applied.connection;
  const refreshed = await request(
    current,
    `${endpoint.replace(/\/transitions$/, '')}?fields=status`,
  );
  current = refreshed.connection;
  return {
    connection: current,
    transition,
    status: refreshed.body?.fields?.status?.name
      ? String(refreshed.body.fields.status.name)
      : transition.to,
  };
}

export function jiraProjectPageState(startAt, pageLength, total, isLast, pageSize = 50) {
  if (isLast === true) return { hasMore: false, stalled: false };
  if (isLast === false)
    return { hasMore: Number(pageLength) > 0, stalled: Number(pageLength) === 0 };
  const numericTotal = Number(total);
  if (Number.isFinite(numericTotal) && numericTotal >= 0) {
    const hasMore = Number(startAt) + Number(pageLength) < numericTotal;
    return {
      hasMore: hasMore && Number(pageLength) > 0,
      stalled: hasMore && Number(pageLength) === 0,
    };
  }
  const hasMore = Number(pageLength) >= Number(pageSize);
  return { hasMore, stalled: false };
}

export function jiraIssueSearchBody(projectKey, nextPageToken = null) {
  const key = String(projectKey ?? '').trim();
  if (!/^[A-Z][A-Z0-9_]{0,99}$/.test(key)) throw new Error('jira_project_key_invalid');
  return {
    jql: `project = "${key}" ORDER BY updated DESC`,
    fields: ISSUE_FIELDS,
    maxResults: 100,
    ...(nextPageToken ? { nextPageToken } : {}),
  };
}

function flattenAdf(value) {
  if (!value || typeof value !== 'object') return '';
  if (value.type === 'text') return String(value.text ?? '');
  const children = Array.isArray(value.content) ? value.content.map(flattenAdf) : [];
  const joined = children.join('');
  return ['paragraph', 'heading', 'listItem', 'blockquote'].includes(value.type)
    ? `${joined}\n`
    : joined;
}

export function normalizeJiraStatus(status) {
  const category = String(status?.statusCategory?.key ?? '').toLowerCase();
  if (category === 'done') return 'done';
  if (category === 'indeterminate') return 'in_progress';
  if (category === 'new') return 'open';
  return 'unknown';
}

export function normalizeJiraTask(issue, connectionId, containerId, siteUrl) {
  const key = String(issue?.key ?? '');
  const id = String(issue?.id ?? '');
  if (!/^[A-Z][A-Z0-9_]{0,99}-\d+$/.test(key) || !id) return null;
  let origin = null;
  try {
    const site = new URL(siteUrl);
    if (site.protocol === 'https:' && site.hostname.endsWith('.atlassian.net'))
      origin = site.origin;
  } catch {
    return null;
  }
  if (!origin) return null;
  const fields = issue.fields ?? {};
  const description =
    typeof fields.description === 'string'
      ? fields.description
      : flattenAdf(fields.description).trim();
  return {
    provider: 'jira',
    connectionId,
    externalId: id,
    externalUrl: `${origin}/browse/${encodeURIComponent(key)}`,
    containerId,
    title: String(fields.summary ?? key),
    description: description || null,
    status: normalizeJiraStatus(fields.status),
    priority: fields.priority?.name ? String(fields.priority.name) : null,
    assignees: fields.assignee?.displayName ? [String(fields.assignee.displayName)] : [],
    dueAt: fields.duedate ? String(fields.duedate) : null,
    updatedAt: String(fields.updated ?? ''),
    capabilities: [],
  };
}

export function jiraRateLimitError(status, headers, body = {}) {
  if (Number(status) !== 429) return null;
  const error = Object.assign(new Error('jira_rate_limited'), { status: 429 });
  const retryAfter = headers?.get?.('retry-after');
  if (retryAfter) error.retryAfter = retryAfter;
  else if (body?.['RateLimit-Reset']) error.retryAfter = body['RateLimit-Reset'];
  return error;
}

export async function syncJiraTaskHub(connection, containerId, request) {
  let current = connection;
  let tasks = [];
  let containers = [];
  let paginationComplete = true;
  const warnings = [];
  let selectionStep = null;

  const accessible = await request(
    current,
    'https://api.atlassian.com/oauth/token/accessible-resources',
  );
  current = accessible.connection;
  const sites = (Array.isArray(accessible.body) ? accessible.body : []).filter((site) => {
    try {
      const siteUrl = new URL(String(site.url ?? ''));
      return (
        siteUrl.protocol === 'https:' &&
        siteUrl.hostname.endsWith('.atlassian.net') &&
        /^[a-f0-9-]{16,64}$/i.test(String(site.id ?? ''))
      );
    } catch {
      return false;
    }
  });
  const siteContainerId = (cloudId) => `site|${cloudId}`;
  const projectContainerId = (cloudId, project) =>
    `project|${cloudId}|${project.id}|${project.key}`;

  if (!containerId) {
    selectionStep = 'site';
    containers = sites.map((site) => ({
      id: siteContainerId(String(site.id)),
      provider: 'jira',
      externalId: String(site.id),
      type: 'site',
      title: String(site.name ?? site.id),
      externalUrl: String(site.url),
    }));
  } else if (containerId.startsWith('site|')) {
    selectionStep = 'project';
    const cloudId = containerId.slice('site|'.length);
    const site = sites.find((item) => String(item.id) === cloudId);
    if (!site) throw Object.assign(new Error('jira_site_not_accessible'), { status: 404 });
    const projects = [];
    for (let startAt = 0; startAt < 1000; startAt += 50) {
      const result = await request(
        current,
        `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/project/search?startAt=${startAt}&maxResults=50`,
      );
      current = result.connection;
      const page = Array.isArray(result.body?.values) ? result.body.values : [];
      projects.push(...page);
      const pageState = jiraProjectPageState(
        startAt,
        page.length,
        result.body?.total,
        result.body?.isLast,
      );
      if (pageState.stalled) {
        paginationComplete = false;
        break;
      }
      if (!pageState.hasMore) break;
      if (startAt === 950) paginationComplete = false;
    }
    containers = projects
      .filter((project) => project?.id && /^[A-Z][A-Z0-9_]{0,99}$/.test(String(project.key ?? '')))
      .map((project) => ({
        id: projectContainerId(cloudId, project),
        provider: 'jira',
        externalId: String(project.id),
        type: 'project',
        title: `${String(project.key)} · ${String(project.name ?? project.key)}`,
        externalUrl: `${new URL(site.url).origin}/projects/${encodeURIComponent(String(project.key))}`,
      }));
    if (!paginationComplete) {
      warnings.push({
        code: 'jira_project_limit_reached',
        message:
          'A lista de projetos do Jira excedeu o limite local de paginação e pode estar incompleta.',
      });
    }
  } else if (containerId.startsWith('project|')) {
    selectionStep = 'tasks';
    const [, cloudId, projectId, projectKey, ...extra] = containerId.split('|');
    if (
      extra.length ||
      !/^[a-f0-9-]{16,64}$/i.test(cloudId ?? '') ||
      !/^\d+$/.test(projectId ?? '') ||
      !/^[A-Z][A-Z0-9_]{0,99}$/.test(projectKey ?? '')
    ) {
      throw Object.assign(new Error('jira_project_container_invalid'), { status: 400 });
    }
    const site = sites.find((item) => String(item.id) === cloudId);
    if (!site) throw Object.assign(new Error('jira_site_not_accessible'), { status: 404 });
    const selectedProject = await request(
      current,
      `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/project/${encodeURIComponent(projectId)}`,
    );
    current = selectedProject.connection;
    if (String(selectedProject.body?.key ?? '') !== projectKey) {
      throw Object.assign(new Error('jira_project_mismatch'), { status: 404 });
    }
    let nextPageToken = null;
    for (let page = 0; page < 20; page += 1) {
      const result = await request(
        current,
        `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/search/jql`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(jiraIssueSearchBody(projectKey, nextPageToken)),
        },
      );
      current = result.connection;
      tasks.push(
        ...(Array.isArray(result.body?.issues) ? result.body.issues : [])
          .map((issue) => normalizeJiraTask(issue, current.id, containerId, String(site.url)))
          .filter(Boolean),
      );
      nextPageToken = result.body?.nextPageToken ?? null;
      if (!nextPageToken || result.body?.isLast === true) break;
      if (page === 19) {
        paginationComplete = false;
        warnings.push({
          code: 'jira_issue_limit_reached',
          message:
            'A sincronização atingiu o limite de 2.000 issues por execução; refine o projeto ou sincronize novamente.',
        });
      }
    }
  } else {
    throw Object.assign(new Error('jira_container_invalid'), { status: 400 });
  }

  return { connection: current, tasks, containers, paginationComplete, warnings, selectionStep };
}
