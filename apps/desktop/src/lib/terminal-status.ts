export type TerminalStatusTone = 'green' | 'amber' | 'red' | '';

export function terminalStatusTone(
  status: string,
  active: boolean,
  hasError: boolean,
): TerminalStatusTone {
  if (hasError || status === 'Erro') return 'red';
  if (status.startsWith('Encerrado') || status === 'Aguardando projeto' || status === 'Terminal indisponível') return '';
  if (status === 'Iniciando shell…' || status === 'Reconectando…' || status === 'Encerrando…') return 'amber';
  if (active) return 'green';
  return 'amber';
}
