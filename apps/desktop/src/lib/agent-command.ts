import type { AgentDefinition } from './agent-catalog';
import { effectiveMode, parseExtraArgs, resolveDefinition, validExecutable, type EffectiveMode, type HostAgentSettings } from './agent-settings';
import { quoteForShell, type ShellFlavor } from '../components/canvas/shell-command';

export type AgentCommand = {
  agentId: string;
  /** Executável e argumentos SEPARADOS: nunca concatenados em uma string de comando. */
  executable: string;
  args: string[];
  mode: EffectiveMode;
  /** Texto para exibir ao usuário (somente leitura). */
  preview: string;
  /** Linha digitada no shell do PTY: cada token entre aspas; termina com Enter. */
  line: string;
  warnings: string[];
};

const PLAIN = /^[A-Za-z0-9._:=/@+,~-]+$/;
const display = (token: string, flavor: ShellFlavor) => (PLAIN.test(token) ? token : quoteForShell(token, flavor));

/**
 * Comando efetivo de um agente. O executável vem da detecção (ou do campo personalizado validado) e os argumentos
 * só podem vir do catálogo (modo) e do campo "argumentos" já validado; modos não suportados NÃO viram acesso total.
 */
export function buildAgentCommand(agentId: string, host: HostAgentSettings, detectedPath: string | null, flavor: ShellFlavor, sessionArgs: readonly string[] = []): AgentCommand | null {
  const def: AgentDefinition | null = resolveDefinition(host, agentId);
  if (!def) return null;
  const override = host.agents[agentId];
  const warnings: string[] = [];
  const customExecutable = override?.executable && validExecutable(override.executable) ? override.executable : null;
  const executable = customExecutable ?? (def.category === 'personalizado' ? def.executable : (detectedPath ?? def.executable));
  const mode = effectiveMode(host, def);
  if (mode.downgraded) warnings.push(`${def.name} não oferece o modo "${mode.chosen}"; usando as configurações próprias do agente.`);
  const support = def.modes[mode.applied];
  const extra = parseExtraArgs(override?.extraArgs ?? '');
  if (extra.invalid.length) warnings.push(`Argumentos ignorados (caracteres não permitidos): ${extra.invalid.join(' ')}`);
  // `sessionArgs` (ex.: MCPs do Hub) vêm por último: algumas flags são variádicas e não podem engolir argumentos seguintes.
  const args = [...def.baseArgs, ...(support?.args ?? []), ...extra.args, ...sessionArgs];
  const prefix = flavor === 'powershell' ? '& ' : '';
  return {
    agentId,
    executable,
    args,
    mode,
    preview: [display(executable, flavor), ...args.map((arg) => display(arg, flavor))].join(' '),
    line: `${prefix}${[quoteForShell(executable, flavor), ...args.map((arg) => quoteForShell(arg, flavor))].join(' ')}\r`,
    warnings,
  };
}
