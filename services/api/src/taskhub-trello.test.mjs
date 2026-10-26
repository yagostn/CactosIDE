import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTrelloStatus,
  normalizeTrelloTasks,
  trelloBoardDetailsEndpoint,
  trelloMemberBoardsEndpoint,
} from './taskhub-trello.mjs';

test('lista quadros sem parâmetros não documentados e consulta recursos no endpoint do quadro escolhido', () => {
  assert.equal(
    trelloMemberBoardsEndpoint(),
    'https://api.trello.com/1/members/me/boards?fields=id,name,url',
  );
  const endpoint = trelloBoardDetailsEndpoint('board / 1');
  assert.match(endpoint, /\/boards\/board%20%2F%201\?/);
  for (const parameter of ['lists=all', 'cards=all', 'checklists=all', 'card_members=true'])
    assert.ok(endpoint.includes(parameter));
  assert.throws(() => trelloBoardDetailsEndpoint(''), /trello_board_id_required/);
});

test('normaliza status Trello a partir da lista sem perder o nome original', () => {
  assert.equal(normalizeTrelloStatus({}, 'A fazer'), 'open');
  assert.equal(normalizeTrelloStatus({}, 'Em andamento'), 'in_progress');
  assert.equal(normalizeTrelloStatus({}, 'Revisão'), 'in_progress');
  assert.equal(normalizeTrelloStatus({}, 'Bloqueada'), 'blocked');
  assert.equal(normalizeTrelloStatus({}, 'Concluído'), 'done');
  assert.equal(normalizeTrelloStatus({ closed: true }, 'A fazer'), 'closed');
  assert.equal(normalizeTrelloStatus({}, null), 'unknown');
});

test('normaliza lista, labels, membros e checklists reais de cartões Trello', () => {
  const [task] = normalizeTrelloTasks(
    [{
      id: 'board-1',
      lists: [{
        id: 'list-1',
        name: 'Em andamento',
      }],
      cards: [{
        id: 'card-1',
        idList: 'list-1',
        name: 'Implementar QA',
        labels: [{ id: 'label-1', name: 'Prioridade alta', color: 'red' }],
        members: [{ id: 'member-1', fullName: 'Pessoa QA', username: 'qa' }],
        due: '2026-11-01T00:00:00.000Z',
      }],
      checklists: [{
        id: 'checklist-1',
        idCard: 'card-1',
        name: 'Critérios de aceite',
        checkItems: [
          { name: 'Build', state: 'complete' },
          { name: 'Teste', state: 'incomplete' },
        ],
      }],
    }],
    'connection-1',
    'board-1',
  );

  assert.equal(task.status, 'in_progress');
  assert.equal(task.listName, 'Em andamento');
  assert.deepEqual(task.labels, ['Prioridade alta']);
  assert.deepEqual(task.assignees, ['Pessoa QA']);
  assert.equal(task.checklists[0].name, 'Critérios de aceite');
  assert.equal(task.checklists[0].completedCount, 1);
  assert.equal(task.checklists[0].itemCount, 2);
  assert.equal(task.dueAt, '2026-11-01T00:00:00.000Z');
});

test('mantém status unknown quando o Trello não informa lista para o cartão', () => {
  const tasks = normalizeTrelloTasks(
    [{ id: 'board-1', lists: [{ id: 'list-1', name: 'To Do', cards: [{ id: 'card-1' }] }] }],
    'connection-1',
  );
  assert.equal(tasks[0].status, 'open');
  assert.equal(tasks[0].listName, 'To Do');
});
