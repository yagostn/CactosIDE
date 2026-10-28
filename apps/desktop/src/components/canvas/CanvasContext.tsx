import { createContext, useContext } from 'react';
import type { Project, Workspace } from '@cactos-ide/shared-types';

export type NodePatch = { title?: string; data?: Record<string, unknown>; width?: number; height?: number; x?: number; y?: number };

/** Ações que os nós podem pedir ao Canvas, sem conhecer o estado interno nem a persistência. */
export type CanvasActions = {
  project: Project | null;
  workspace: Workspace | null;
  /** Rótulo do host do projeto ("Este computador" ou "SSH"). */
  hostLabel: string;
  isRemote: boolean;
  selectedCount: number;
  connectingFrom: string | null;
  updateNode: (id: string, patch: NodePatch, options?: { history?: boolean }) => void;
  removeNode: (id: string) => void;
  duplicateNode: (id: string) => void;
  beginConnect: (id: string) => void;
  openTool: (kind: string) => void;
  /** Persiste o estado atual (fim de um redimensionamento, por exemplo). */
  commit: () => void;
  openFile: (path: string, line?: number) => void;
  openDiff: (path: string, original: string) => void;
  chooseAgentFor: (nodeId: string) => void;
  reorderNode: (id: string, direction: 'front' | 'back') => void;
  /** Painéis ampliados no momento (têm tamanho original guardado para restaurar). */
  expandedIds?: string[];
  /** Amplia o painel para ~90% da área visível ou restaura o tamanho/posição anteriores. */
  toggleExpand?: (id: string) => void;
  /** Nós de agente do canvas e a sessão PTY de cada um (se estiver ativa). */
  agentNodes: Array<{ id: string; title: string; sessionId: string | null }>;
  /** Cria uma conexão VISUAL com rótulo; devolve false se já existir. */
  linkNodes: (sourceId: string, targetId: string, label: string) => boolean;
  /** Escreve texto no terminal de um nó (sem Enter). */
  typeIntoNode: (nodeId: string, text: string) => Promise<boolean>;
  notify: (message: string) => void;
};

const noop = () => undefined;
export const CanvasActionsContext = createContext<CanvasActions>({
  project: null,
  workspace: null,
  hostLabel: 'Este computador',
  isRemote: false,
  selectedCount: 0,
  connectingFrom: null,
  updateNode: noop,
  removeNode: noop,
  duplicateNode: noop,
  beginConnect: noop,
  openTool: noop,
  commit: noop,
  openFile: noop,
  openDiff: noop,
  chooseAgentFor: noop,
  reorderNode: noop,
  expandedIds: [],
  toggleExpand: noop,
  agentNodes: [],
  linkNodes: () => false,
  typeIntoNode: async () => false,
  notify: noop,
});

export const useCanvasActions = () => useContext(CanvasActionsContext);
