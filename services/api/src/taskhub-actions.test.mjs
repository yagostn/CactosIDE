import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTaskHubActionRequest, parseGithubIssueUrl } from './taskhub-actions.mjs';

test('GitHub gera comentário e estado somente para URL de issue permitida', () => {
  assert.deepEqual(parseGithubIssueUrl('https://github.com/acme/project/issues/42'), { owner: 'acme', repo: 'project', number: '42' });
  assert.equal(parseGithubIssueUrl('https://example.com/acme/project/issues/42'), null);
  const comment = buildTaskHubActionRequest('github', { action: 'comment', externalUrl: 'https://github.com/acme/project/issues/42', value: 'Revisar o diff.' });
  assert.equal(comment.method, 'POST');
  assert.equal(comment.url, 'https://api.github.com/repos/acme/project/issues/42/comments');
  assert.deepEqual(JSON.parse(comment.body), { body: 'Revisar o diff.' });
  const state = buildTaskHubActionRequest('github', { action: 'status', externalUrl: 'https://github.com/acme/project/issues/42', value: 'closed' });
  assert.deepEqual(JSON.parse(state.body), { state: 'closed' });
});

test('Trello gera ações de cartão com payload estruturado', () => {
  const comment = buildTaskHubActionRequest('trello', { action: 'comment', externalId: 'abc123XYZ', value: 'Comentário aprovado.' });
  assert.equal(comment.method, 'POST');
  assert.match(comment.url, /\/1\/cards\/abc123XYZ\/actions\/comments\?text=/);
  const state = buildTaskHubActionRequest('trello', { action: 'status', externalId: 'abc123XYZ', value: 'closed' });
  assert.equal(state.method, 'PUT');
  assert.equal(String(state.body), 'closed=true');
});

test('Notion exige propriedade e usa PATCH de página ou comentário', () => {
  const pageId = 'b55c9c91-384d-452b-81db-d1ef79372b75';
  const status = buildTaskHubActionRequest('notion', { action: 'status', externalId: pageId, propertyName: 'Status', propertyType: 'status', value: 'Done' });
  assert.equal(status.method, 'PATCH');
  assert.deepEqual(JSON.parse(status.body), { properties: { Status: { status: { name: 'Done' } } } });
  const comment = buildTaskHubActionRequest('notion', { action: 'comment', externalId: pageId, value: 'Comentário aprovado.' });
  assert.deepEqual(JSON.parse(comment.body).parent, { page_id: pageId });
  assert.throws(() => buildTaskHubActionRequest('notion', { action: 'status', externalId: pageId, value: 'Done' }), /notion_status_property_required/);
});
