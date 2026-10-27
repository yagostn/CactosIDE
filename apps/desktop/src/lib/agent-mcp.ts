import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime';
import type { SessionPlan } from './mcp-hub';

export type McpLaunch = { args: string[]; plan: SessionPlan | null; /** Identifica os arquivos temporários da sessão; libere ao encerrar o terminal/painel. */ lease: string | null };

/**
 * MCPs do Hub autorizados para este agente/projeto, na forma de argumentos de lançamento por sessão (nunca contêm
 * segredos; o backend grava um arquivo temporário 0600 quando o agente precisa). Qualquer falha devolve "sem MCP":
 * o agente sempre abre, mesmo com o Hub indisponível.
 */
export async function mcpLaunchArgs(agentId: string, projectPath: string | null, remote = false): Promise<McpLaunch> {
  if (!isTauriRuntime || remote) return { args: [], plan: null, lease: null };
  try {
    const result = await invoke<{ args: string[]; plan: SessionPlan; lease: string | null }>('mcp_hub_prepare_session', {
      request: { agentId, projectPath, sandbox: 'terminal', delivery: 'terminal' },
    });
    return { args: result.args, plan: result.plan, lease: result.lease ?? null };
  } catch {
    return { args: [], plan: null, lease: null };
  }
}

/** Apaga os arquivos temporários (podem conter segredos) quando a sessão do agente termina. Nunca lança. */
export function releaseMcpLease(lease: string | null | undefined): void {
  if (!lease || !isTauriRuntime) return;
  void invoke('mcp_hub_release_session', { lease }).catch(() => undefined);
}

/** Frase curta sobre o que foi (ou não) disponibilizado, ou null quando não há nada a dizer. */
export function launchNotice(plan: SessionPlan | null): string | null {
  if (!plan || (plan.injected.length === 0 && plan.skipped.length === 0)) return null;
  const parts: string[] = [];
  if (plan.injected.length) parts.push(`MCPs disponibilizados: ${plan.injected.join(', ')}.`);
  for (const item of plan.skipped) parts.push(`Não disponibilizado “${item.name}”: ${item.reason}.`);
  return parts.join(' ');
}
