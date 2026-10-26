export function trelloMemberBoardsEndpoint() {
  return 'https://api.trello.com/1/members/me/boards?fields=id,name,url';
}

export function trelloBoardDetailsEndpoint(boardId) {
  const id = encodeURIComponent(String(boardId ?? '').trim());
  if (!id || id === 'undefined') throw new Error('trello_board_id_required');
  return `https://api.trello.com/1/boards/${id}?fields=id,name,url&lists=all&list_fields=id,name,closed&cards=all&card_fields=id,idList,name,desc,url,due,dateLastActivity,idMembers,closed,labels&card_members=true&card_member_fields=id,fullName,username&checklists=all&checklist_fields=id,name,idCard,checkItems`;
}

export function normalizeTrelloStatus(card, listName) {
  if (card?.closed === true) return 'closed';
  if (typeof listName !== 'string' || !listName.trim()) return 'unknown';
  const normalized = listName.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(done|complete|completed|finished|shipped|closed|concluido|concluida|feito|feita)\b/.test(normalized))
    return 'done';
  if (/\b(blocked|blocked|bloqueado|bloqueada)\b/.test(normalized)) return 'blocked';
  if (/\b(progress|doing|active|review|in progress|em andamento|fazendo|revisao)\b/.test(normalized))
    return 'in_progress';
  return 'open';
}

function normalizeAssignees(card) {
  const members = Array.isArray(card?.members) ? card.members : [];
  if (members.length) {
    return members
      .map((member) => String(member.fullName ?? member.username ?? member.id ?? '').trim())
      .filter(Boolean);
  }
  return Array.isArray(card?.idMembers) ? card.idMembers.map(String) : [];
}

export function normalizeTrelloTasks(boards, connectionId, containerId = null) {
  const tasks = [];
  for (const board of Array.isArray(boards) ? boards : []) {
    if (containerId && String(board.id) !== containerId) continue;
    const lists = Array.isArray(board.lists) ? board.lists : [];
    const listsById = new Map(lists.map((list) => [String(list.id), list]));
    const checklistsByCard = new Map();
    for (const checklist of Array.isArray(board.checklists) ? board.checklists : []) {
      const cardId = String(checklist.idCard ?? '');
      if (!cardId) continue;
      const items = (Array.isArray(checklist.checkItems) ? checklist.checkItems : []).map((item) => ({
        name: String(item.name ?? 'Item sem nome'),
        complete: item.state === 'complete',
      }));
      const normalized = {
        name: String(checklist.name ?? 'Checklist'),
        items,
        completedCount: items.filter((item) => item.complete).length,
        itemCount: items.length,
      };
      const existing = checklistsByCard.get(cardId) ?? [];
      existing.push(normalized);
      checklistsByCard.set(cardId, existing);
    }
    const boardCards = Array.isArray(board.cards)
      ? board.cards
      : lists.flatMap((list) =>
          (Array.isArray(list.cards) ? list.cards : []).map((card) => ({
            ...card,
            idList: card.idList ?? list.id,
          })),
        );
    for (const card of boardCards) {
        const actualList = listsById.get(String(card.idList ?? ''));
        const listName = typeof actualList.name === 'string' ? actualList.name : null;
        const labels = (Array.isArray(card.labels) ? card.labels : [])
          .map((label) => String(label.name ?? '').trim())
          .filter(Boolean);
        const checklists = checklistsByCard.get(String(card.id)) ?? [];
        const assignees = normalizeAssignees(card);
        const capabilities = ['read', 'status'];
        if (assignees.length) capabilities.push('assignees');
        if (card.due) capabilities.push('due-date');
        tasks.push({
          provider: 'trello',
          connectionId,
          externalId: String(card.id),
          externalUrl: card.url ?? null,
          containerId: String(board.id),
          title: String(card.name ?? 'Cartão sem título'),
          description: card.desc ? String(card.desc) : null,
          status: normalizeTrelloStatus(card, listName),
          listName,
          labels,
          checklists,
          priority: null,
          assignees,
          dueAt: card.due ?? null,
          updatedAt: String(card.dateLastActivity ?? new Date(0).toISOString()),
          capabilities,
        });
    }
  }
  return tasks;
}
