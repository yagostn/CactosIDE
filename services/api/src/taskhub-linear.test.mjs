import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LINEAR_GRAPHQL_ENDPOINT,
  LINEAR_ISSUES_QUERY,
  linearGraphqlError,
  linearIssuesFilter,
  linearTaskPriority,
  linearTaskStatus,
  normalizeLinearTask,
} from './taskhub-linear.mjs';

const uuid = '3c8ab0a1-7c31-4f7d-8f29-125abbcd8731';

test('Linear issues query targets the official GraphQL endpoint and supports team/project containers', () => {
  assert.equal(LINEAR_GRAPHQL_ENDPOINT, 'https://api.linear.app/graphql');
  assert.match(LINEAR_ISSUES_QUERY, /IssueFilter!/);
  assert.deepEqual(linearIssuesFilter({ id: uuid, type: 'team' }), {
    team: { id: { eq: uuid } },
  });
  assert.deepEqual(linearIssuesFilter({ id: uuid, type: 'project' }), {
    project: { id: { eq: uuid } },
  });
  assert.throws(() => linearIssuesFilter({ id: 'not-a-provider-id', type: 'team' }), /invalid/);
  assert.throws(() => linearIssuesFilter({ id: uuid, type: 'workspace' }), /invalid/);
});

test('Linear workflow states and priorities normalize without inventing unknown values', () => {
  assert.equal(linearTaskStatus('started'), 'in_progress');
  assert.equal(linearTaskStatus('completed'), 'done');
  assert.equal(linearTaskStatus('canceled'), 'closed');
  assert.equal(linearTaskStatus('backlog'), 'open');
  assert.equal(linearTaskStatus('custom'), 'unknown');
  assert.equal(linearTaskPriority(1), 'urgent');
  assert.equal(linearTaskPriority(2), 'high');
  assert.equal(linearTaskPriority(3), 'normal');
  assert.equal(linearTaskPriority(4), 'low');
  assert.equal(linearTaskPriority(0), null);
});

test('Linear task normalization retains real metadata and rejects unsafe URLs or incomplete records', () => {
  const task = normalizeLinearTask(
    {
      identifier: 'CACTOS-42',
      title: 'Harden OAuth callback',
      description: 'Review state validation',
      url: 'https://linear.app/acme/issue/CACTOS-42/harden-oauth-callback',
      updatedAt: '2026-10-25T10:00:00.000Z',
      dueDate: '2026-11-01',
      priority: 2,
      state: { name: 'In Progress', type: 'started' },
      assignee: { name: 'QA User' },
      project: { id: uuid, name: 'Security' },
    },
    'connection-1',
    uuid,
  );
  assert.deepEqual(task, {
    provider: 'linear',
    connectionId: 'connection-1',
    externalId: 'CACTOS-42',
    externalUrl: 'https://linear.app/acme/issue/CACTOS-42/harden-oauth-callback',
    containerId: uuid,
    title: 'Harden OAuth callback',
    description: 'Review state validation',
    status: 'in_progress',
    priority: 'high',
    assignees: ['QA User'],
    dueAt: '2026-11-01',
    updatedAt: '2026-10-25T10:00:00.000Z',
    capabilities: ['read', 'assignees', 'due-date', 'projects'],
  });
  assert.equal(
    normalizeLinearTask({ identifier: 'X-1', title: 'No timestamp' }, 'connection-1', uuid),
    null,
  );
  assert.equal(
    normalizeLinearTask(
      { identifier: 'X-2', title: 'Unsafe URL', updatedAt: '2026-10-25T10:00:00Z', url: 'https://evil.example/issue' },
      'connection-1',
      uuid,
    )?.externalUrl,
    null,
  );
});

test('Linear GraphQL auth errors become permission errors without leaking provider text', () => {
  assert.equal(linearGraphqlError({ data: { viewer: { id: '1' } } }), null);
  const error = linearGraphqlError({
    errors: [{ message: 'Access denied for this scope', extensions: { code: 'FORBIDDEN' } }],
  });
  assert.equal(error.status, 403);
  assert.equal(error.message, 'linear_graphql_request_failed');
  assert.equal(
    linearGraphqlError({ errors: [{ message: 'Invalid field selection' }] }).status,
    502,
  );
});

test('Linear GraphQL rate limits map HTTP 400 RATELIMITED errors to 429 with Retry-After', () => {
  const error = linearGraphqlError(
    { errors: [{ message: 'Rate limited', extensions: { code: 'RATELIMITED' } }] },
    new Headers({ 'x-ratelimit-requests-reset': '12000' }),
    10_000,
  );
  assert.equal(error.message, 'linear_rate_limited');
  assert.equal(error.status, 429);
  assert.equal(error.retryAfter, 2);

  const endpointError = linearGraphqlError(
    { errors: [{ extensions: { code: 'RATELIMITED' } }] },
    new Headers({ 'retry-after': '4' }),
  );
  assert.equal(endpointError.retryAfter, 4);

  const expiredReset = linearGraphqlError(
    { errors: [{ extensions: { code: 'RATELIMITED' } }] },
    new Headers({ 'x-ratelimit-requests-reset': '9000' }),
    10_000,
  );
  assert.equal(expiredReset.retryAfter, 0);
});
