import type { NodeProps } from '@xyflow/react';
import { ListTodo } from 'lucide-react';
import { openAppLink } from '../../../lib/app-links';
import { askChoice, askConfirm } from '../../shared/dialogs';
import { MenuItem } from '../../shared/Menu';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { taskPrompt } from '../task-link';
import { parseComments } from '../NodeComments';

/** Cartão de uma tarefa externa vinda do Task Hub (arrastada ou adicionada). Só mostra dados que o provedor devolveu. */
export function ExternalTaskNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  const pickAgent = async (title: string, live: boolean) => {
    const candidates = actions.agentNodes.filter((agent) => !live || agent.sessionId);
    if (candidates.length === 0) return null;
    return askChoice({ title, description: live ? 'Só agentes com sessão ativa neste canvas.' : 'Agentes deste canvas.', options: candidates.map((agent) => ({ id: agent.id, label: agent.title, description: agent.sessionId ? 'sessão ativa' : 'parado' })) });
  };
  const link = async () => {
    if (actions.agentNodes.length === 0) return actions.notify('Adicione um agente a este canvas para vincular a tarefa.');
    const target = await pickAgent('Vincular a qual agente?', false);
    if (!target) return;
    if (!actions.linkNodes(id, target, 'tarefa')) actions.notify('Esta tarefa já está vinculada a esse agente.');
    else actions.notify('Vinculada (conexão visual: nada é enviado ao agente).');
  };
  const send = async () => {
    if (!actions.agentNodes.some((agent) => agent.sessionId)) return actions.notify('Nenhum agente com sessão ativa neste canvas. Inicie um agente primeiro.');
    const target = await pickAgent('Enviar a tarefa a qual agente?', true);
    if (!target) return;
    const agent = actions.agentNodes.find((item) => item.id === target);
    const text = taskPrompt(data);
    const accepted = await askConfirm({ title: `Enviar a tarefa para ${agent?.title ?? 'o agente'}?`, description: `Este texto será digitado no terminal do agente, sem Enter, para você revisar:\n\n${text}`, confirmLabel: 'Digitar no agente' });
    if (!accepted) return;
    const done = await actions.typeIntoNode(target, text).catch(() => false);
    actions.notify(done ? `Tarefa digitada em ${agent?.title ?? 'o agente'}. Revise e pressione Enter no terminal.` : 'A sessão do agente não está mais ativa.');
  };

  const provider = String(data.provider ?? 'externo');
  const externalId = String(data.externalId ?? '');
  const url = typeof data.externalUrl === 'string' && /^https?:\/\//.test(data.externalUrl) ? data.externalUrl : null;
  const description = typeof data.description === 'string' ? data.description : '';
  return (
    <CanvasNodeFrame id={id} kind="external-task" title={String(data.title ?? 'Tarefa externa')} selected={Boolean(selected)} icon={<ListTodo size={14} />} comments={parseComments(data.comments)} status={String(data.status ?? '')} menu={(close) => (<><MenuItem onSelect={() => { close(); void link(); }}>Vincular a um agente…</MenuItem><MenuItem onSelect={() => { close(); void send(); }}>Enviar a um agente…</MenuItem></>)}>
      <div className="cv-task">
        <dl><dt>Origem</dt><dd>{provider}{externalId && ` #${externalId}`}</dd></dl>
        {description && <p>{description.slice(0, 400)}</p>}
        {url && <button type="button" className="cx-button cx-button--sm" onClick={() => void openAppLink(url)}>Abrir tarefa original</button>}
      </div>
    </CanvasNodeFrame>
  );
}
