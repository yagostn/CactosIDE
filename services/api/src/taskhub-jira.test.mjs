import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyJiraTransition,
  jiraIssueSearchBody,
  jiraProjectPageState,
  jiraRateLimitError,
  jiraTransitionEndpoint,
  jiraTransitionPayload,
  normalizeJiraTransitions,
  normalizeJiraStatus,
  normalizeJiraTask,
  syncJiraTaskHub,
} from './taskhub-jira.mjs';

const cloudId = '01234567-89ab-cdef-0123-456789abcdef';
const site = { id: cloudId, name: 'Cactos QA', url: 'https://cactos-qa.atlassian.net' };

test('Jira limita endpoint e payload às transições e destinos validados', () => {
  const endpoint = jiraTransitionEndpoint(`project|${cloudId}|17|CACTOS`, '10042');
  assert.equal(
    endpoint,
    `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/issue/10042/transitions`,
  );
  assert.deepEqual(jiraTransitionPayload('31'), { transition: { id: '31' } });
  assert.throws(() => jiraTransitionPayload('31"}'), /jira_transition_id_invalid/);
  assert.throws(
    () => jiraTransitionEndpoint(`project|${cloudId}|17|CACTOS`, '../other'),
    /jira_transition_target_invalid/,
  );
});

test('Jira só expõe transições retornadas pelo workflow atual da issue', () => {
  assert.deepEqual(
    normalizeJiraTransitions({
      transitions: [
        { id: '31', name: 'Iniciar trabalho', to: { name: 'Em andamento' } },
        { id: 'x', name: 'Ignorada' },
        { id: '32', name: '', to: { name: 'Done' } },
      ],
    }),
    [{ id: '31', name: 'Iniciar trabalho', to: 'Em andamento' }],
  );
});

test('Jira revalida a transição, grava e lê o status real com conexão renovada', async () => {
  const calls = [];
  const initial = { id: 'connection-1', tokenVersion: 0 };
  const result = await applyJiraTransition(
    initial,
    `project|${cloudId}|17|CACTOS`,
    'CACTOS-42',
    '31',
    async (connection, url, options = {}) => {
      calls.push({ connection, url, options });
      const nextConnection = { ...connection, tokenVersion: connection.tokenVersion + 1 };
      if (options.method === 'POST') return { connection: nextConnection, body: { success: true } };
      if (url.endsWith('?fields=project'))
        return {
          connection: nextConnection,
          body: { fields: { project: { id: '17', key: 'CACTOS' } } },
        };
      if (url.endsWith('/transitions'))
        return {
          connection: nextConnection,
          body: {
            transitions: [{ id: '31', name: 'Iniciar trabalho', to: { name: 'Em andamento' } }],
          },
        };
      return { connection: nextConnection, body: { fields: { status: { name: 'Em andamento' } } } };
    },
  );

  assert.equal(calls.length, 4);
  assert.equal(calls[0].url.endsWith('?fields=project'), true);
  assert.equal(calls[1].url.endsWith('/transitions'), true);
  assert.equal(calls[2].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[2].options.body), { transition: { id: '31' } });
  assert.equal(calls[3].url.endsWith('?fields=status'), true);
  assert.equal(calls[2].connection.tokenVersion, 2);
  assert.equal(calls[3].connection.tokenVersion, 3);
  assert.equal(result.status, 'Em andamento');
  assert.equal(result.connection.tokenVersion, 4);
});

test('Jira não grava transição que deixou de estar disponível', async () => {
  const calls = [];
  await assert.rejects(
    applyJiraTransition(
      { id: 'connection-1' },
      `project|${cloudId}|17|CACTOS`,
      'CACTOS-42',
      '31',
      async (connection, url, options = {}) => {
        calls.push({ url, options });
        if (url.endsWith('?fields=project'))
          return { connection, body: { fields: { project: { id: '17', key: 'CACTOS' } } } };
        return { connection, body: { transitions: [{ id: '32', name: 'Concluir' }] } };
      },
    ),
    (error) => error.status === 409 && error.message === 'jira_transition_unavailable',
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.endsWith('?fields=project'), true);
  assert.equal(calls[1].options.method, undefined);
});

test('Jira recusa transição fora do projeto e não envia POST', async () => {
  const calls = [];
  await assert.rejects(
    applyJiraTransition(
      { id: 'connection-1' },
      `project|${cloudId}|17|CACTOS`,
      'OTHER-42',
      '31',
      async (connection, url) => {
        calls.push(url);
        return { connection, body: { fields: { project: { id: '99', key: 'OTHER' } } } };
      },
    ),
    (error) => error.status === 404 && error.message === 'jira_issue_not_in_project',
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/issue\/OTHER-42\?fields=project$/);
});

test('Jira lista somente sites Atlassian válidos e retorna a etapa de seleção', async () => {
  const calls = [];
  const result = await syncJiraTaskHub({ id: 'connection-1' }, '', async (connection, url) => {
    calls.push(url);
    return {
      connection: { ...connection, refreshed: true },
      body: [site, { id: 'bad-id', name: 'Untrusted', url: 'https://attacker.example' }],
    };
  });
  assert.deepEqual(calls, ['https://api.atlassian.com/oauth/token/accessible-resources']);
  assert.equal(result.selectionStep, 'site');
  assert.equal(result.connection.refreshed, true);
  assert.deepEqual(result.containers, [
    {
      id: `site|${cloudId}`,
      provider: 'jira',
      externalId: cloudId,
      type: 'site',
      title: 'Cactos QA',
      externalUrl: site.url,
    },
  ]);
});

test('Jira pagina projetos do site selecionado e acusa site removido', async () => {
  const calls = [];
  const result = await syncJiraTaskHub(
    { id: 'connection-2' },
    `site|${cloudId}`,
    async (connection, url) => {
      calls.push(url);
      if (url.endsWith('/accessible-resources')) return { connection, body: [site] };
      return {
        connection,
        body: {
          values: [{ id: '17', key: 'CACTOS', name: 'Cactos project' }],
          total: 1,
          isLast: true,
        },
      };
    },
  );
  assert.equal(result.selectionStep, 'project');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /project\/search\?startAt=0&maxResults=50$/);
  assert.deepEqual(
    result.containers.map((item) => item.id),
    [`project|${cloudId}|17|CACTOS`],
  );
  await assert.rejects(
    syncJiraTaskHub({ id: 'connection-2' }, `site|${cloudId}`, async (connection) => ({
      connection,
      body: [],
    })),
    /jira_site_not_accessible/,
  );
});

test('Jira valida projeto remoto e sincroniza issues com cursor estruturado', async () => {
  const calls = [];
  const result = await syncJiraTaskHub(
    { id: 'connection-3' },
    `project|${cloudId}|17|CACTOS`,
    async (connection, url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/accessible-resources')) return { connection, body: [site] };
      if (url.endsWith('/project/17')) return { connection, body: { id: '17', key: 'CACTOS' } };
      return {
        connection,
        body: {
          issues: [{ id: '10042', key: 'CACTOS-42', fields: { summary: 'Issue QA' } }],
          isLast: true,
        },
      };
    },
  );
  assert.equal(result.selectionStep, 'tasks');
  assert.equal(result.tasks[0]?.title, 'Issue QA');
  assert.equal(result.tasks[0]?.externalUrl, `${site.url}/browse/CACTOS-42`);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.method, 'POST');
  assert.match(JSON.parse(calls[2].options.body).jql, /project = "CACTOS"/);
});

test('Jira projetos detecta paginação incompleta e término real', () => {
  assert.deepEqual(jiraProjectPageState(0, 50, 130, false), { hasMore: true, stalled: false });
  assert.deepEqual(jiraProjectPageState(50, 30, 80, true), { hasMore: false, stalled: false });
  assert.deepEqual(jiraProjectPageState(50, 0, 130, false), { hasMore: false, stalled: true });
  assert.deepEqual(jiraProjectPageState(0, 12, null, undefined), {
    hasMore: false,
    stalled: false,
  });
});

test('Jira issue search usa JQL validada e cursor sem interpolação livre', () => {
  assert.deepEqual(jiraIssueSearchBody('CACTOS', 'cursor-1'), {
    jql: 'project = "CACTOS" ORDER BY updated DESC',
    fields: [
      'summary',
      'description',
      'status',
      'priority',
      'assignee',
      'duedate',
      'updated',
      'project',
      'issuetype',
    ],
    maxResults: 100,
    nextPageToken: 'cursor-1',
  });
  assert.throws(() => jiraIssueSearchBody('ABC" OR 1=1'), /jira_project_key_invalid/);
});

test('Jira normaliza issue e conteúdo ADF sem perder origem e sem inventar campos', () => {
  const task = normalizeJiraTask(
    {
      id: '10042',
      key: 'CACTOS-42',
      fields: {
        summary: 'Melhorar inicialização',
        description: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Descrição real' }] }],
        },
        status: { statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: { displayName: 'Pessoa QA' },
        duedate: '2026-11-01',
        updated: '2026-10-25T10:00:00.000Z',
      },
    },
    'connection-1',
    'project|cloud-1|10|CACTOS',
    'https://cactos.atlassian.net',
  );
  assert.equal(task.provider, 'jira');
  assert.equal(task.externalUrl, 'https://cactos.atlassian.net/browse/CACTOS-42');
  assert.equal(task.description, 'Descrição real');
  assert.equal(task.status, 'in_progress');
  assert.equal(task.priority, 'High');
  assert.deepEqual(task.assignees, ['Pessoa QA']);
  assert.equal(task.dueAt, '2026-11-01');
  assert.equal(task.capabilities.length, 0);
});

test('Jira rejeita URL de origem não confiável e status sem categoria não é inventado', () => {
  assert.equal(
    normalizeJiraTask({ id: '1', key: 'CACTOS-1', fields: {} }, 'c', 'p', 'https://evil.example'),
    null,
  );
  assert.equal(normalizeJiraStatus({ name: 'Custom state' }), 'unknown');
});

test('Jira 429 preserva Retry-After', () => {
  assert.equal(jiraRateLimitError(403, new Headers()), null);
  const error = jiraRateLimitError(429, new Headers({ 'retry-after': '30' }));
  assert.equal(error.status, 429);
  assert.equal(error.retryAfter, '30');
});
