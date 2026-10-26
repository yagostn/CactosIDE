import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { agentDisplayName } from '../../lib/agent-meta';
import { detectAgents, detectRemoteAgents, runtimeErrorMessage } from '../../lib/runtime';
import { AgentAvatar } from '../chat/AgentAvatar';
import { agentStatusText } from '../chat/AgentPicker';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';

type Props = {
  open: boolean;
  projectPath: string | null;
  hostLabel: string;
  onCancel: () => void;
  onChoose: (agent: AgentAdapterInfo) => void;
  onConfigure: () => void;
};

/** Seletor de agente do Canvas: só lista CLIs com adapter real; instaláveis ficam desabilitados com o motivo. */
export function AgentPickerDialog({ open, projectPath, hostLabel, onCancel, onChoose, onConfigure }: Props) {
  const [agents, setAgents] = useState<AgentAdapterInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setAgents(null);
    setError(null);
    try {
      setAgents(projectPath?.startsWith('ssh://') ? await detectRemoteAgents(projectPath) : await detectAgents(projectPath));
    } catch (caught) {
      setAgents([]);
      setError(runtimeErrorMessage(caught, 'Não foi possível detectar os agentes neste host.'));
    }
  }, [projectPath]);
  useEffect(() => { if (open) void load(); }, [open, load]);

  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title="Adicionar agente CLI" description={`CLIs de agente detectadas em: ${hostLabel}. O agente abre num terminal interativo real, no diretório do projeto.`} width={540}>
      <div className="cv-agents" role="list" aria-label="Agentes detectados">
        {agents === null && <p className="cx-hint"><Loader2 size={13} className="cx-spin" aria-hidden /> Procurando agentes…</p>}
        {error && <p role="alert" className="cx-form-error">{error}</p>}
        {agents?.length === 0 && !error && <p className="cx-hint">Nenhum agente suportado foi detectado neste host.</p>}
        {agents?.map((agent) => (
          <button key={agent.id} type="button" role="listitem" className="cv-agent-option" disabled={!agent.installed} onClick={() => onChoose(agent)} aria-label={`${agent.displayName}: ${agentStatusText(agent)}`}>
            <AgentAvatar agentId={agent.id} size={30} />
            <span className="cv-agent-copy">
              <strong>{agentDisplayName(agent.id)}</strong>
              <small>{agentStatusText(agent)} · {agent.executionContext === 'remote' ? 'SSH' : 'local'}</small>
              <small className="cv-agent-path">{agent.executable}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="cx-modal-footer cx-modal-footer--split">
        <Button icon={<RefreshCw size={13} />} onClick={() => void load()}>Detectar novamente</Button>
        <span className="ds-spacer" />
        <Button onClick={onConfigure}>Configurar agentes</Button>
        <Button onClick={onCancel}>Cancelar</Button>
      </div>
    </Modal>
  );
}
