import { useMemo, useState } from 'react';
import { Check, ChevronDown, Settings2, SquareTerminal } from 'lucide-react';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { agentDisplayName } from '../../lib/agent-meta';
import { Menu } from '../shared/Menu';
import { SearchInput } from '../ui/Inputs';
import { authLabel, type AgentAuthView } from '../../lib/agent-auth';
import { AgentAvatar } from './AgentAvatar';

export function agentStatusText(agent: AgentAdapterInfo, auth?: AgentAuthView): string {
  if (!agent.installed) return 'Não instalado neste host';
  return `Detectado${agent.version ? ` · ${agent.version}` : ''} · ${authLabel(agent.id, auth).text.toLowerCase()}`;
}

type Props = {
  adapters: AgentAdapterInfo[];
  selected: string;
  onSelect: (agentId: string) => void;
  disabled?: boolean;
  hostLabel: string;
  sandboxLabel: string;
  /** Outros agentes instalados (sem adaptador de chat): abrem em uma aba de terminal. */
  terminalAgents?: Array<{ id: string; name: string; path: string; detail?: string }>;
  onOpenTerminalAgent?: (agent: { id: string; name: string; path: string }) => void;
  /** Estado de login por agente (comando oficial de status). */
  authById?: Record<string, AgentAuthView>;
  /** Abre Configurações → Agentes (login, permissões, catálogo). */
  onOpenAgents?: () => void;
};

function AgentAuthTag({ agentId, view }: { agentId: string; view: AgentAuthView }) {
  const label = authLabel(agentId, view);
  return <span className="chat-agent-auth" data-tone={label.tone}>{label.tone === 'warn' ? '⚠ ' : label.tone === 'ok' ? '● ' : ''}{label.text}{label.tone === 'warn' ? ' · faça login em Agentes' : ''}</span>;
}

/** Seletor único de agente: lista todos os adapters reais, mas só permite escolher os instalados. */
export function AgentPicker({ adapters, selected, onSelect, disabled, hostLabel, sandboxLabel, terminalAgents = [], onOpenTerminalAgent, authById = {}, onOpenAgents }: Props) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    return [...adapters].filter((agent) => !term || agent.displayName.toLowerCase().includes(term) || agent.id.includes(term)).sort((a, b) => Number(b.installed) - Number(a.installed));
  }, [adapters, query]);
  const current = adapters.find((agent) => agent.id === selected);
  const name = current?.displayName ?? agentDisplayName(selected);
  return (
    <Menu
      label="Escolher agente"
      placement="top"
      width={320}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-agent-trigger" disabled={disabled} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={`Agente: ${name}`} onClick={toggle}>
          <AgentAvatar agentId={selected} size={20} />
          <span>{name}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div className="chat-agent-menu">
          {adapters.length > 6 && <SearchInput label="Buscar agente" value={query} onValueChange={setQuery} placeholder="Buscar agente" />}
          {shown.map((agent) => (
            <button key={agent.id} type="button" role="menuitemradio" aria-checked={agent.id === selected} disabled={!agent.installed} className="chat-agent-option" onClick={() => { onSelect(agent.id); close(); }}>
              <AgentAvatar agentId={agent.id} size={24} />
              <span className="chat-agent-copy"><strong>{agent.displayName}</strong><small>{agent.installed ? `Detectado${agent.version ? ` · ${agent.version}` : ''}` : agentStatusText(agent)}</small>{agent.installed && <AgentAuthTag agentId={agent.id} view={authById[agent.id]} />}</span>
              {agent.id === selected && <Check size={14} aria-hidden />}
            </button>
          ))}
          {onOpenTerminalAgent && terminalAgents.length > 0 && (
            <>
              <div className="chat-agent-section">Outros agentes · abrem em um terminal</div>
              {terminalAgents.map((agent) => (
                <button key={agent.id} type="button" role="menuitem" className="chat-agent-option" onClick={() => { onOpenTerminalAgent(agent); close(); }}>
                  <AgentAvatar agentId={agent.id} size={24} />
                  <span className="chat-agent-copy"><strong>{agent.name}</strong><small>{agent.detail ?? 'Instalado'} · abre numa nova aba de terminal</small></span>
                  <SquareTerminal size={14} aria-hidden />
                </button>
              ))}
            </>
          )}
          {shown.length === 0 && terminalAgents.length === 0 && <p className="cx-menu-empty">{adapters.length === 0 ? 'Nenhum agente suportado foi detectado.' : 'Nada encontrado.'}</p>}
          {onOpenAgents && <button type="button" role="menuitem" className="chat-agent-manage" onClick={() => { onOpenAgents(); close(); }}><Settings2 size={14} aria-hidden /> Ir para os agentes</button>}
          <p className="chat-agent-foot">Host: {hostLabel} · Permissão: {sandboxLabel}. Altere em Configurações › Agentes.</p>
        </div>
      )}
    </Menu>
  );
}
