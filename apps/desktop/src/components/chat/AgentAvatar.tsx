import { Bot } from 'lucide-react';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';

/** Ícone do agente (logo conhecido ou ícone neutro). `agentId` nulo = origem desconhecida. */
export function AgentAvatar({ agentId, size = 24 }: { agentId: string | null; size?: number }) {
  const logo = agentId ? agentLogo(agentId) : null;
  const name = agentId ? agentDisplayName(agentId) : 'Agente desconhecido';
  return (
    <span className={`chat-avatar${logo ? ' cx-agent-logo-bare' : ''}`} style={{ width: size, height: size }} role="img" aria-label={name} title={name}>
      {logo ? <img src={logo} alt="" width={size - 8} height={size - 8} /> : <Bot size={size - 10} aria-hidden />}
    </span>
  );
}
