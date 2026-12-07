import { useState } from 'react';
import { ChevronDown, ExternalLink, Loader2, MessageSquare, RefreshCw, Settings2, SquareTerminal, TriangleAlert, X } from 'lucide-react';
import { openAppLink } from '../../lib/app-links';
import { CanvasIcon } from '../shared/CanvasIcon';
import { MenuItem } from '../shared/Menu';
import { ProviderIcon } from '../../startup/shared/ProviderIcon';
import { agentDefinition, supportsChat } from '../../lib/agent-catalog';
import { sectionAgents, type MenuAgent } from './agent-menu-model';
import { useAgentMenu } from './use-agent-menu';

type Props = {
  close: () => void;
  onCreate: (kind: 'canvas' | 'terminal' | 'chat') => void;
  onCreateAgent?: (agent: { id: string; name: string; path: string }, mode: 'terminal' | 'chat') => void;
  onManageAgents?: () => void;
  remote: boolean;
};

const STATUS_TEXT: Record<MenuAgent['availability'], string> = {
  checking: 'Verificando…',
  installed: 'Instalado · autenticação não verificada',
  missing: 'Não instalado',
  error: 'Erro na detecção',
  disabled: 'Desativado em Configurações → Agentes',
};

/** Conteúdo do menu "+": abas básicas e, abaixo, os agentes CLI reais detectados neste computador. */
export function NewTabMenuBody({ close, onCreate, onCreateAgent, onManageAgents, remote }: Props) {
  const menu = useAgentMenu(!remote);
  const [showMissing, setShowMissing] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<MenuAgent | null>(null);
  const sections = sectionAgents(menu.agents);
  const docs = (id: string) => agentDefinition(id)?.docsUrl ?? null;

  const row = (agent: MenuAgent) => {
    const usable = agent.availability === 'installed';
    return (
      <div key={agent.id} className="cx-agent-menu-row" data-state={agent.availability} data-selected={selectedAgent?.id === agent.id || undefined}>
        <MenuItem
          icon={<ProviderIcon kind="agent" id={agent.id} size={20} />}
          disabled={!usable || !onCreateAgent}
          title={`${agent.name} — ${STATUS_TEXT[agent.availability]}${agent.path ? `\n${agent.path}` : ''}`}
          trailing={
            <span className="cx-agent-menu-status" data-state={agent.availability} role="img" aria-label={STATUS_TEXT[agent.availability]}>
              {agent.availability === 'checking' ? <Loader2 size={11} className="fr-spin" aria-hidden /> : agent.availability === 'error' ? <TriangleAlert size={11} aria-hidden /> : null}
            </span>
          }
          onSelect={() => { if (usable && agent.path) setSelectedAgent((current) => current?.id === agent.id ? null : agent); }}
        >
          {agent.name}{menu.defaultAgentId === agent.id && <span className="cx-agent-menu-default">padrão</span>}
        </MenuItem>
        {selectedAgent?.id === agent.id && usable && agent.path && (
          <div className="cx-agent-menu-launch" aria-label={`Abrir ${agent.name}`}>
            <div className="cx-agent-menu-launch-heading"><span>Abrir {agent.name} em</span><button type="button" aria-label="Voltar à lista de agentes" onClick={() => setSelectedAgent(null)}><X size={12} aria-hidden /></button></div>
            <div className="cx-agent-menu-launch-actions">
              <button type="button" onClick={() => { close(); onCreateAgent?.({ id: agent.id, name: agent.name, path: agent.path! }, 'terminal'); }}><SquareTerminal size={13} aria-hidden /> Terminal</button>
              {supportsChat(agent.id) && <button type="button" onClick={() => { close(); onCreateAgent?.({ id: agent.id, name: agent.name, path: agent.path! }, 'chat'); }}><MessageSquare size={13} aria-hidden /> Chat</button>}
            </div>
          </div>
        )}
        {!usable && agent.availability !== 'checking' && agent.availability !== 'disabled' && docs(agent.id) && (
          <button type="button" className="cx-agent-menu-star" data-on aria-label={`Instruções de instalação de ${agent.name}`} title="Abrir instruções oficiais" tabIndex={-1} onClick={() => void openAppLink(docs(agent.id)!)}>
            <ExternalLink size={12} aria-hidden />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="cx-new-tab-menu">
      <div className="cx-menu-heading">Criar nova aba</div>
      <MenuItem icon={<SquareTerminal size={14} />} onSelect={() => { close(); onCreate('terminal'); }}>Terminal</MenuItem>
      <MenuItem icon={<MessageSquare size={14} />} onSelect={() => { close(); onCreate('chat'); }}>Chat</MenuItem>
      <MenuItem icon={<CanvasIcon size={14} />} onSelect={() => { close(); onCreate('canvas'); }}>Canvas</MenuItem>
      <div className="cx-menu-separator" role="separator" />
      <div className="cx-menu-heading">
        <span>Agentes de IA</span>
        {!remote && <button type="button" className="cx-agent-menu-refresh" aria-label="Verificar agentes novamente" title="Verificar novamente" tabIndex={-1} onClick={menu.recheck}><RefreshCw size={11} aria-hidden /></button>}
      </div>
      {remote ? (
        <p className="cx-menu-empty">Em projetos remotos (SSH), abra um Terminal e inicie o agente instalado no servidor.</p>
      ) : (
        <>
          {sections.available.map(row)}
          {sections.available.length === 0 && <p className="cx-menu-empty">Nenhum agente instalado foi encontrado.</p>}
          {menu.custom.length > 0 && (
            <>
              <div className="cx-menu-heading"><span>Agentes personalizados</span></div>
              {menu.custom.map(row)}
            </>
          )}
          {sections.unavailable.length > 0 && (
            <>
              <button type="button" className="cx-agent-menu-more" aria-expanded={showMissing} tabIndex={-1} onClick={() => setShowMissing((value) => !value)}>
                <ChevronDown size={12} aria-hidden data-open={showMissing} /> Não instalados ({sections.unavailable.length})
              </button>
              {showMissing && sections.unavailable.map(row)}
            </>
          )}
        </>
      )}
      {onManageAgents && (
        <>
          <div className="cx-menu-separator" role="separator" />
          <MenuItem icon={<Settings2 size={14} />} onSelect={() => { close(); onManageAgents(); }}>Gerenciar agentes</MenuItem>
        </>
      )}
    </div>
  );
}
