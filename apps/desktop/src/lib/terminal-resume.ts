/**
 * Argumentos que reabrem a conversa do Chat na CLI interativa (conferidos no `--help` de cada uma). `exact` diz se a
 * conversa é identificada pelo id; sem ele, a CLI retoma a mais recente da pasta.
 */
export function resumeInTerminal(agentId: string, args: readonly string[], externalId: string | null): { args: string[]; exact: boolean } {
  if (agentId === 'claude') return externalId ? { args: [...args, '--resume', externalId], exact: true } : { args: [...args, '--continue'], exact: false };
  // No Codex `resume` é subcomando e vem antes das opções.
  if (agentId === 'codex') return externalId ? { args: ['resume', ...args, externalId], exact: true } : { args: ['resume', ...args, '--last', '--include-non-interactive'], exact: false };
  if (agentId === 'gemini') return { args: [...args, '--resume', 'latest'], exact: false };
  if (agentId === 'kiro-cli') return { args: [...args, '--resume'], exact: false };
  return { args: [...args, '--continue'], exact: false };
}
