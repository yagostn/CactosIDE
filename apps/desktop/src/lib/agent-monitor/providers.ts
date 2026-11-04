import type { AgentCapabilities } from './contract';

const base = (partial: Omit<AgentCapabilities, 'contract'>): AgentCapabilities => ({ contract: 1, ...partial });

/**
 * Capacidades declaradas a partir do que o código realmente implementa.
 * "suportado" significa que há adaptador no repositório, não que a CLI esteja instalada nesta máquina.
 */
const KNOWN: Record<string, AgentCapabilities> = {
  claude: base({
    detect: 'suportado', auth: 'suportado', usage: 'suportado', limits: 'suportado',
    internalActivity: 'suportado', externalActivity: 'parcial', sessions: 'suportado',
    note: 'Uso vem da API oficial e só é consultado com consentimento. A atividade externa olha o nome do processo, não a conversa.',
  }),
  codex: base({
    detect: 'suportado', auth: 'suportado', usage: 'suportado', limits: 'suportado',
    internalActivity: 'suportado', externalActivity: 'parcial', sessions: 'suportado',
    note: 'Limites vêm dos rate_limits gravados pela CLI. Tokens, quando existem, são da sessão local mais recente, não da conta.',
  }),
  gemini: base({
    detect: 'suportado', auth: 'indisponivel', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'suportado', externalActivity: 'parcial', sessions: 'suportado',
    note: 'Não há fonte de consumo validada. A IDE não estima porcentagem.',
  }),
  copilot: base({
    detect: 'suportado', auth: 'indisponivel', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
    note: 'A CLI roda em modo texto. Não há endpoint de cota ligado a esta tela.',
  }),
  'cursor-agent': base({
    detect: 'suportado', auth: 'suportado', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
    note: 'Login pode ser verificado pelo comando oficial. Consumo não tem fonte validada.',
  }),
  'kiro-cli': base({
    detect: 'suportado', auth: 'suportado', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
    note: 'Detecção e whoami existem. Métricas de uso não.',
  }),
  antigravity: base({
    detect: 'suportado', auth: 'indisponivel', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
    note: 'O executável agy pode ser detectado. O uso não é estimado.',
  }),
  grok: base({
    detect: 'suportado', auth: 'indisponivel', usage: 'indisponivel', limits: 'indisponivel',
    internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
    note: 'Catálogo e detecção por executável. Sem fonte de consumo.',
  }),
};

const GENERIC = base({
  detect: 'parcial', auth: 'indisponivel', usage: 'indisponivel', limits: 'indisponivel',
  internalActivity: 'parcial', externalActivity: 'parcial', sessions: 'parcial',
  note: 'Integração básica de terminal e processo. Recursos avançados dependem de um adaptador compatível.',
});

export function capabilitiesFor(agentId: string): AgentCapabilities {
  return KNOWN[agentId] ?? GENERIC;
}

export const CAPABILITY_ROWS: Array<{ key: keyof Omit<AgentCapabilities, 'contract' | 'note'>; label: string }> = [
  { key: 'detect', label: 'Detecção' },
  { key: 'auth', label: 'Autenticação' },
  { key: 'usage', label: 'Consumo' },
  { key: 'limits', label: 'Limites' },
  { key: 'internalActivity', label: 'Atividade na IDE' },
  { key: 'externalActivity', label: 'Atividade externa' },
  { key: 'sessions', label: 'Sessões' },
];
