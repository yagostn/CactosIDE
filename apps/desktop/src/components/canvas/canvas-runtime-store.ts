import { create } from 'zustand';

/**
 * Estado EFÊMERO dos nós de execução (terminal/agente/navegador), indexado pelo id do nó.
 * Nada daqui é persistido no canvas: ao reabrir o app os nós voltam "parados" e o usuário decide reiniciar.
 */
export type NodePhase = 'idle' | 'starting' | 'running' | 'exited' | 'error';
export type NodeRuntime = { phase: NodePhase; sessionId: string | null; shell: string | null; message: string | null; run: number };

const IDLE: NodeRuntime = { phase: 'idle', sessionId: null, shell: null, message: null, run: 0 };

type Store = {
  byNode: Record<string, NodeRuntime>;
  get: (id: string) => NodeRuntime;
  patch: (id: string, patch: Partial<NodeRuntime>) => void;
  /** Pede um (novo) início: incrementa `run`, que o nó observa para montar um PTY novo. */
  start: (id: string) => void;
  stop: (id: string, message?: string | null) => void;
  forget: (id: string) => void;
};

export const useNodeRuntime = create<Store>()((set, get) => ({
  byNode: {},
  get: (id) => get().byNode[id] ?? IDLE,
  patch: (id, patch) => set((state) => ({ byNode: { ...state.byNode, [id]: { ...(state.byNode[id] ?? IDLE), ...patch } } })),
  start: (id) => set((state) => ({ byNode: { ...state.byNode, [id]: { ...(state.byNode[id] ?? IDLE), phase: 'starting', sessionId: null, message: null, run: (state.byNode[id]?.run ?? 0) + 1 } } })),
  stop: (id, message = null) => set((state) => ({ byNode: { ...state.byNode, [id]: { ...(state.byNode[id] ?? IDLE), phase: 'exited', sessionId: null, message } } })),
  forget: (id) => set((state) => {
    const next = { ...state.byNode };
    delete next[id];
    return { byNode: next };
  }),
}));

export const selectRuntime = (id: string) => (state: Store): NodeRuntime => state.byNode[id] ?? IDLE;
