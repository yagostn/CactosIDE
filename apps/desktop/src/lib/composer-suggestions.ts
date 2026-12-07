/** Lógica dos atalhos do campo de mensagem: "@" cita arquivos do projeto e "/" abre comandos. */
export type SlashCommand = {
  name: string;
  description: string;
  /** Texto que substitui o comando no campo. */
  insert?: string;
  /** Ação da própria IDE (o campo é limpo). */
  run?: () => void;
};

export type Trigger = { kind: '@' | '/'; query: string; start: number; end: number };

/** "/" só vale no começo da mensagem; "@" vale no começo de qualquer palavra. */
export function findTrigger(value: string, caret: number): Trigger | null {
  const before = value.slice(0, caret);
  const slash = /^\/([\w:-]*)$/.exec(before);
  if (slash) return { kind: '/', query: slash[1], start: 0, end: caret };
  const at = /(^|\s)@([^\s@]*)$/.exec(before);
  return at ? { kind: '@', query: at[2], start: caret - at[2].length - 1, end: caret } : null;
}

export function applySuggestion(value: string, trigger: Trigger, text: string): { value: string; caret: number } {
  const head = value.slice(0, trigger.start) + text;
  return { value: head + value.slice(trigger.end), caret: head.length };
}

/** Atalhos que viram um pedido pronto para o agente. */
export const PROMPT_COMMANDS: SlashCommand[] = [
  { name: 'revisar', description: 'Revisar as alterações pendentes', insert: 'Revise as alterações pendentes do projeto e aponte bugs e riscos.' },
  { name: 'explicar', description: 'Explicar um trecho ou arquivo', insert: 'Explique como funciona ' },
  { name: 'corrigir', description: 'Investigar e corrigir um erro', insert: 'Investigue a causa e corrija este erro: ' },
  { name: 'testar', description: 'Escrever e rodar testes', insert: 'Escreva e rode testes para ' },
  { name: 'commit', description: 'Sugerir a mensagem de commit', insert: 'Sugira uma mensagem de commit para as alterações pendentes.' },
];
