import { create } from 'zustand';
import { moveId } from '../lib/project-order';
import { readJson, writeJson } from '../lib/safe-storage';

export const TABS_STORAGE_KEY = 'cactos-ide.tabs.v1';

export type TabKind = 'home' | 'canvas' | 'terminal' | 'chat' | 'file' | 'tool';
/** Ferramentas que viviam no painel direito e agora abrem como aba central. */
export type ToolKind = 'tasks' | 'agents' | 'workflows' | 'debug' | 'browser' | 'notes' | 'logs' | 'exec';

export type WorkspaceTab = {
  id: string;
  kind: TabKind;
  /** Projeto dono da aba; null apenas para a aba Início. */
  projectId: string | null;
  /** Canvas = workspace salvo; terminal/chat herdam o workspace ativo na criação. */
  workspaceId: string | null;
  title: string;
  /** Caminho do arquivo (kind = file). */
  path?: string;
  /** Ferramenta (kind = tool). */
  tool?: ToolKind;
  /** Execução (tarefa do orquestrador) mostrada em uma aba de ferramenta "exec". */
  taskId?: string | null;
  /** Sessão PTY associada (kind = terminal), usada para reanexar. */
  sessionId?: string | null;
  sshConnectionId?: string | null;
  /** Diretório de trabalho do terminal (ex.: um worktree). Padrão: raiz do projeto. */
  cwd?: string | null;
  /** Há processo/sessão viva (terminal) ou conversa em andamento. */
  live?: boolean;
  /** O CLI no terminal exibe uma solicitação de autorização ou confirmação. Volátil. */
  attention?: boolean;
  /** O agente está respondendo agora (lido da tela da CLI). */
  busy?: boolean;
  /** Conversa do Chat que originou este terminal. */
  chatSessionId?: string;
  /** Texto digitado no terminal ao abrir, sem Enter: quem executa é o usuário. */
  prefill?: string;
  dirty?: boolean;
  /** Aba de arquivo reutilizável enquanto for uma prévia não editada. */
  preview?: boolean;
  /** Último foco, usado para ordenar abas por atividade recente. */
  lastActiveAt?: number;
  /** Aba de agente CLI (kind = terminal): id do agente (ex.: claude) e executável detectado. */
  agentId?: string | null;
  agentExecutable?: string | null;
  /** Argumentos do agente (modo de permissão do catálogo + extras validados). */
  agentArgs?: string[];
  /** Inicia o agente no PRIMEIRO PTY desta aba (clique explícito do usuário). Nunca é persistido. */
  launch?: boolean;
};

export type NewTab = Omit<WorkspaceTab, 'id'> & { id?: string };

type TabsState = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  activeByProject: Record<string, string>;
};

type TabsStore = TabsState & {
  open: (tab: NewTab, options?: { activate?: boolean }) => string;
  activate: (id: string) => void;
  close: (id: string) => void;
  reorder: (fromId: string, toId: string) => void;
  /** Move a aba para antes/depois de outra (usado ao arrastar). */
  move: (id: string, targetId: string, placement: 'before' | 'after') => void;
  patch: (id: string, patch: Partial<Omit<WorkspaceTab, 'id' | 'kind'>>) => void;
  prune: (valid: { projectIds: string[]; workspaceIds: string[] }) => void;
  reset: () => void;
};

const newId = () => `tab-${crypto.randomUUID()}`;

/** Aba que deve receber foco quando `closedId` é fechada (vizinha à direita, senão à esquerda). */
export function nextActiveAfterClose(
  tabs: WorkspaceTab[],
  closedId: string,
  scope: (tab: WorkspaceTab) => boolean,
): string | null {
  const scoped = tabs.filter(scope);
  const index = scoped.findIndex((tab) => tab.id === closedId);
  if (index === -1) return null;
  const remaining = scoped.filter((tab) => tab.id !== closedId);
  return (remaining[index] ?? remaining[index - 1] ?? null)?.id ?? null;
}

const isInScope = (projectId: string | null) => (tab: WorkspaceTab) =>
  tab.kind === 'home' || tab.projectId === projectId;

function isPersistedState(value: unknown): value is {
  tabs: WorkspaceTab[];
  activeByProject: Record<string, string>;
} {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as { tabs?: unknown }).tabs)
  );
}

const PERSISTED_KINDS: TabKind[] = ['home', 'canvas', 'terminal', 'chat', 'tool'];

function load(): TabsState {
  const saved = readJson<{ tabs: WorkspaceTab[]; activeByProject?: Record<string, string> }>(
    TABS_STORAGE_KEY,
    { tabs: [] },
    isPersistedState,
  );
  const tabs = saved.tabs.filter(
    (tab) =>
      typeof tab?.id === 'string' &&
      PERSISTED_KINDS.includes(tab.kind) &&
      typeof tab.title === 'string',
  );
  return { tabs, activeTabId: null, activeByProject: saved.activeByProject ?? {} };
}

function persist(state: TabsState) {
  writeJson(TABS_STORAGE_KEY, {
    // Arquivos são restaurados pelo estado do editor do workspace; terminais mortos
    // não são retomados, apenas recriados ao abrir a aba.
    tabs: state.tabs.filter((tab) => PERSISTED_KINDS.includes(tab.kind)).map((tab) =>
      Object.fromEntries(
        Object.entries(tab).filter(([key]) => key !== 'dirty' && key !== 'live' && key !== 'launch' && key !== 'attention' && key !== 'busy' && key !== 'prefill'),
      ) as WorkspaceTab,
    ),
    activeByProject: state.activeByProject,
  });
}

export const useWorkspaceTabs = create<TabsStore>((set, get) => {
  const commit = (patch: Partial<TabsState>) => {
    set(patch);
    const { tabs, activeTabId, activeByProject } = get();
    persist({ tabs, activeTabId, activeByProject });
  };
  return {
    ...load(),
    open: (input, options) => {
      const activate = options?.activate !== false;
      const { tabs, activeByProject } = get();
      const duplicate = tabs.find(
        (tab) =>
          (input.kind === 'home' && tab.kind === 'home') ||
          (input.kind === 'file' &&
            tab.kind === 'file' &&
            tab.path === input.path &&
            tab.projectId === input.projectId) ||
          (input.kind === 'tool' &&
            tab.kind === 'tool' &&
            tab.tool === input.tool &&
            tab.projectId === input.projectId) ||
          (input.id !== undefined && tab.id === input.id),
      );
      if (duplicate) {
        if (activate)
          commit({
            tabs: tabs.map((item) => item.id === duplicate.id ? { ...item, lastActiveAt: Date.now() } : item),
            activeTabId: duplicate.id,
            activeByProject: duplicate.projectId
              ? { ...activeByProject, [duplicate.projectId]: duplicate.id }
              : activeByProject,
          });
        return duplicate.id;
      }
      const tab: WorkspaceTab = { ...input, id: input.id ?? newId(), lastActiveAt: Date.now() };
      commit({
        tabs: [...tabs, tab],
        ...(activate
          ? {
              activeTabId: tab.id,
              activeByProject: tab.projectId
                ? { ...activeByProject, [tab.projectId]: tab.id }
                : activeByProject,
            }
          : {}),
      });
      return tab.id;
    },
    activate: (id) => {
      const tab = get().tabs.find((item) => item.id === id);
      if (!tab) return;
      commit({
        tabs: get().tabs.map((item) => item.id === id ? { ...item, lastActiveAt: Date.now() } : item),
        activeTabId: id,
        activeByProject: tab.projectId
          ? { ...get().activeByProject, [tab.projectId]: id }
          : get().activeByProject,
      });
    },
    close: (id) => {
      const { tabs, activeTabId, activeByProject } = get();
      const tab = tabs.find((item) => item.id === id);
      if (!tab) return;
      const next = nextActiveAfterClose(tabs, id, isInScope(tab.projectId));
      const remaining = tabs.filter((item) => item.id !== id);
      const byProject = { ...activeByProject };
      if (tab.projectId && byProject[tab.projectId] === id) {
        if (next) byProject[tab.projectId] = next;
        else delete byProject[tab.projectId];
      }
      commit({
        tabs: remaining,
        activeTabId: activeTabId === id ? next : activeTabId,
        activeByProject: byProject,
      });
    },
    reorder: (fromId, toId) => {
      if (fromId === toId) return;
      const tabs = [...get().tabs];
      const from = tabs.findIndex((tab) => tab.id === fromId);
      const to = tabs.findIndex((tab) => tab.id === toId);
      if (from === -1 || to === -1) return;
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved);
      commit({ tabs });
    },
    move: (id, targetId, placement) => {
      const tabs = get().tabs;
      const ids = moveId(tabs.map((tab) => tab.id), id, targetId, placement);
      if (ids.every((value, index) => value === tabs[index].id)) return;
      const byId = new Map(tabs.map((tab) => [tab.id, tab]));
      commit({ tabs: ids.map((value) => byId.get(value)!) });
    },
    patch: (id, patch) => {
      const tabs = get().tabs;
      const current = tabs.find((tab) => tab.id === id);
      if (!current) return;
      const changed = (Object.keys(patch) as Array<keyof typeof patch>).some(
        (key) => current[key] !== patch[key],
      );
      if (!changed) return;
      commit({ tabs: tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)) });
    },
    prune: ({ projectIds, workspaceIds }) => {
      const { tabs, activeTabId, activeByProject } = get();
      const kept = tabs.filter(
        (tab) =>
          tab.kind === 'home' ||
          (tab.projectId !== null &&
            projectIds.includes(tab.projectId) &&
            (tab.kind !== 'canvas' || (tab.workspaceId !== null && workspaceIds.includes(tab.workspaceId)))),
      );
      if (kept.length === tabs.length) return;
      commit({
        tabs: kept,
        activeTabId: kept.some((tab) => tab.id === activeTabId) ? activeTabId : null,
        activeByProject: Object.fromEntries(
          Object.entries(activeByProject).filter(([, id]) => kept.some((tab) => tab.id === id)),
        ),
      });
    },
    reset: () => commit({ tabs: [], activeTabId: null, activeByProject: {} }),
  };
});

export function selectProjectTabs(tabs: WorkspaceTab[], projectId: string | null): WorkspaceTab[] {
  return tabs.filter(isInScope(projectId));
}
