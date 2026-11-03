import { create } from 'zustand';
import type { ExternalTask } from '@cactos-ide/shared-types';
import type { TemplatePreset } from '../HomeView';

/**
 * Fila de comandos para o Canvas. O Canvas pode ainda não estar montado quando o usuário pede
 * "aplicar modelo" (Home) ou arrasta uma tarefa; o comando espera aqui até ser consumido.
 */
export type CanvasCommand =
  | { id: string; type: 'template'; preset: TemplatePreset }
  | { id: string; type: 'external-task'; task: ExternalTask }
  /** Execução do orquestrador: garante o Gerenciador de tarefas no Canvas (o nó lê a tarefa do backend). */
  | { id: string; type: 'orch-task'; taskId: string };

type NewCommand = CanvasCommand extends infer C ? (C extends { id: string } ? Omit<C, 'id'> : never) : never;

type Store = {
  queue: CanvasCommand[];
  push: (command: NewCommand) => void;
  take: () => CanvasCommand[];
};

export const useCanvasCommands = create<Store>()((set, get) => ({
  queue: [],
  push: (command) => set({ queue: [...get().queue, { ...command, id: crypto.randomUUID() } as CanvasCommand] }),
  take: () => {
    const queue = get().queue;
    if (queue.length) set({ queue: [] });
    return queue;
  },
}));
