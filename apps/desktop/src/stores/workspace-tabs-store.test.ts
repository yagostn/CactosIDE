import { beforeEach, describe, expect, it } from 'vitest';
import { nextActiveAfterClose, selectProjectTabs, TABS_STORAGE_KEY, useWorkspaceTabs } from './workspace-tabs-store';

const terminal = (projectId: string, title = 'zsh') => ({ kind: 'terminal' as const, projectId, workspaceId: null, title });

describe('workspace-tabs-store', () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceTabs.getState().reset();
  });

  it('cria instâncias independentes e ativa a nova aba', () => {
    const api = useWorkspaceTabs.getState();
    const a = api.open(terminal('p1'));
    const b = api.open(terminal('p1'));
    expect(a).not.toBe(b);
    expect(useWorkspaceTabs.getState().tabs).toHaveLength(2);
    expect(useWorkspaceTabs.getState().activeTabId).toBe(b);
  });

  it('não duplica Início nem o mesmo arquivo do mesmo projeto', () => {
    const api = useWorkspaceTabs.getState();
    const home = api.open({ kind: 'home', projectId: null, workspaceId: null, title: 'Início' });
    expect(api.open({ kind: 'home', projectId: null, workspaceId: null, title: 'Início' })).toBe(home);
    const file = api.open({ kind: 'file', projectId: 'p1', workspaceId: null, title: 'a.ts', path: 'src/a.ts' });
    expect(api.open({ kind: 'file', projectId: 'p1', workspaceId: null, title: 'a.ts', path: 'src/a.ts' })).toBe(file);
    expect(api.open({ kind: 'file', projectId: 'p2', workspaceId: null, title: 'a.ts', path: 'src/a.ts' })).not.toBe(file);
  });

  it('fechar uma aba não afeta as outras e ativa a vizinha', () => {
    const api = useWorkspaceTabs.getState();
    const a = api.open(terminal('p1', 'a'));
    const b = api.open(terminal('p1', 'b'));
    const c = api.open(terminal('p1', 'c'));
    api.activate(b);
    api.close(b);
    const state = useWorkspaceTabs.getState();
    expect(state.tabs.map((tab) => tab.id)).toEqual([a, c]);
    expect(state.activeTabId).toBe(c);
  });

  it('não mistura contextos entre projetos e lembra a aba ativa de cada um', () => {
    const api = useWorkspaceTabs.getState();
    const p1 = api.open(terminal('p1'));
    const p2 = api.open(terminal('p2'));
    api.open({ kind: 'home', projectId: null, workspaceId: null, title: 'Início' });
    expect(selectProjectTabs(useWorkspaceTabs.getState().tabs, 'p1').map((tab) => tab.kind)).toEqual(['terminal', 'home']);
    expect(useWorkspaceTabs.getState().activeByProject).toEqual({ p1, p2 });
  });

  it('reordena abas por arrastar e soltar', () => {
    const api = useWorkspaceTabs.getState();
    const a = api.open(terminal('p1', 'a'));
    const b = api.open(terminal('p1', 'b'));
    const c = api.open(terminal('p1', 'c'));
    api.reorder(c, a);
    expect(useWorkspaceTabs.getState().tabs.map((tab) => tab.id)).toEqual([c, a, b]);
  });

  it('move a aba para antes/depois de outra e a ordem é persistida', () => {
    const api = useWorkspaceTabs.getState();
    const a = api.open(terminal('p1', 'a'));
    const b = api.open(terminal('p1', 'b'));
    const c = api.open(terminal('p1', 'c'));
    api.move(a, c, 'after');
    expect(useWorkspaceTabs.getState().tabs.map((tab) => tab.id)).toEqual([b, c, a]);
    api.move(a, b, 'before');
    expect(useWorkspaceTabs.getState().tabs.map((tab) => tab.id)).toEqual([a, b, c]);
    api.move(a, a, 'after');
    api.move('inexistente', b, 'before');
    expect(useWorkspaceTabs.getState().tabs.map((tab) => tab.id)).toEqual([a, b, c]);
    expect(JSON.parse(localStorage.getItem('cactos-ide.tabs.v1')!).tabs.map((tab: { id: string }) => tab.id)).toEqual([a, b, c]);
  });

  it('persiste somente abas recuperáveis, sem estado de sessão viva nem arquivos', () => {
    const api = useWorkspaceTabs.getState();
    const id = api.open({ ...terminal('p1'), sessionId: 's1' });
    api.patch(id, { live: true });
    api.open({ kind: 'file', projectId: 'p1', workspaceId: null, title: 'a.ts', path: 'a.ts' });
    const saved = JSON.parse(localStorage.getItem(TABS_STORAGE_KEY) ?? '{}');
    expect(saved.tabs).toHaveLength(1);
    expect(saved.tabs[0].sessionId).toBe('s1');
    expect(saved.tabs[0].live).toBeUndefined();
  });

  it('descarta abas de projetos/canvas que não existem mais', () => {
    const api = useWorkspaceTabs.getState();
    api.open(terminal('gone'));
    api.open({ kind: 'canvas', projectId: 'p1', workspaceId: 'w-gone', title: 'x' });
    const keep = api.open({ kind: 'canvas', projectId: 'p1', workspaceId: 'w1', title: 'ok' });
    api.prune({ projectIds: ['p1'], workspaceIds: ['w1'] });
    expect(useWorkspaceTabs.getState().tabs.map((tab) => tab.id)).toEqual([keep]);
  });

  it('nextActiveAfterClose escolhe direita, depois esquerda', () => {
    const tabs = ['a', 'b', 'c'].map((id) => ({ id, kind: 'terminal' as const, projectId: 'p', workspaceId: null, title: id }));
    const all = () => true;
    expect(nextActiveAfterClose(tabs, 'b', all)).toBe('c');
    expect(nextActiveAfterClose(tabs, 'c', all)).toBe('b');
    expect(nextActiveAfterClose([tabs[0]], 'a', all)).toBeNull();
  });
});
