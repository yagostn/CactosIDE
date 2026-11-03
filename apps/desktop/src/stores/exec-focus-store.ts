import { create } from 'zustand';

/** Execução (tarefa do orquestrador) em foco: Chat, Canvas e Terminal destacam a MESMA tarefa. */
type ExecFocus = { taskId: string | null; focus: (taskId: string | null) => void };

export const useExecFocus = create<ExecFocus>()((set) => ({ taskId: null, focus: (taskId) => set({ taskId }) }));
