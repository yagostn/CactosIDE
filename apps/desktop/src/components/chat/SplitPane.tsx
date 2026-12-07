import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, FileText, Folder, Globe, Search, SquareTerminal, X } from 'lucide-react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { supportsChat } from '../../lib/agent-catalog';
import { terminateTerminal, type AgentProvider } from '../../lib/runtime';
import { ProviderIcon } from '../../startup/shared/ProviderIcon';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { BrowserPane } from '../BrowserPane';
import { ChatWorkspace } from '../ChatWorkspace';
import { EditorPane } from '../EditorPane';
import { useAgentMenu } from '../layout/use-agent-menu';
import { Menu, MenuItem } from '../shared/Menu';
import { TerminalTab } from '../terminal/TerminalTab';
import { useSuggestions } from './ComposerSuggestions';

type Content = null | { kind: 'chat'; agentId: string } | { kind: 'terminal' } | { kind: 'browser' } | { kind: 'file'; path: string };

type Props = { project: Project | null; workspace: Workspace | null; onClose: () => void; onDirtyChange?: (dirty: boolean) => void; onOpenAgentSettings: () => void };

/** Segunda metade da aba de chat: primeiro escolhe o que abrir, depois mostra. */
export function SplitPane({ project, workspace, onClose, onDirtyChange, onOpenAgentSettings }: Props) {
  const [content, setContent] = useState<Content>(null);
  const [terminal, setTerminal] = useState<WorkspaceTab>(() => ({ id: `split-${Date.now()}`, kind: 'terminal', projectId: project?.id ?? null, workspaceId: workspace?.id ?? null, title: 'Terminal', sessionId: null }));
  const patchTerminal = useCallback((_id: string, patch: Partial<WorkspaceTab>) => setTerminal((current) => ({ ...current, ...patch })), []);
  // O terminal do painel não tem aba própria: encerra junto com ele.
  const session = useRef<string | null>(null);
  session.current = terminal.sessionId ?? null;
  useEffect(() => () => { if (session.current) void terminateTerminal(session.current).catch(() => undefined); }, []);

  const title = content?.kind === 'terminal' ? 'Terminal' : content?.kind === 'browser' ? 'Navegador' : content?.kind === 'file' ? content.path : content?.kind === 'chat' ? 'Chat' : '';

  return (
    <section className="chat-split-pane" aria-label="Painel dividido">
      <header>
        <span title={title}>{title}</span>
        <button type="button" aria-label="Fechar painel" title="Fechar painel" onClick={onClose}><X size={15} aria-hidden /></button>
      </header>
      <div className="chat-split-body">
        {!content && <SplitPicker project={project} onPick={setContent} />}
        {content?.kind === 'chat' && <ChatWorkspace project={project} workspace={workspace} initialProvider={content.agentId as AgentProvider} initialSessionId={null} onOpenAgentSettings={onOpenAgentSettings} />}
        {content?.kind === 'terminal' && <TerminalTab tab={terminal} project={project} onPatch={patchTerminal} />}
        {content?.kind === 'browser' && <BrowserPane project={project} />}
        {content?.kind === 'file' && (
          <EditorPane project={project} filePath={content.path} openFiles={[content.path]} revealLine={null} diffOriginal={null} showTabs={false} onSelectFile={() => undefined} onCloseFile={onClose} onDirtyChange={onDirtyChange} onExitDiff={() => undefined} />
        )}
      </div>
    </section>
  );
}

function SplitPicker({ project, onPick }: { project: Project | null; onPick: (content: Content) => void }) {
  const remote = Boolean(project?.path.startsWith('ssh://'));
  const menu = useAgentMenu(!remote);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const agents = menu.agents.filter((agent) => agent.availability === 'installed' && supportsChat(agent.id));
  const agent = agents.find((item) => item.id === (chosen ?? menu.defaultAgentId)) ?? agents[0];
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const files = useSuggestions(needle ? { kind: '@', query: query.trim(), start: 0, end: 0 } : null, project?.path ?? null, []);

  return (
    <div className="chat-picker">
      <label className="chat-picker-search">
        <Search size={15} aria-hidden />
        <input autoFocus type="search" aria-label="Buscar agentes e arquivos" placeholder="Buscar agentes e arquivos" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="chat-picker-list">
        {agent && matches(`novo agente ${agent.name}`) && (
          <div className="chat-picker-row">
            <button type="button" onClick={() => onPick({ kind: 'chat', agentId: agent.id })}><ProviderIcon kind="agent" id={agent.id} size={16} /> Novo agente {agent.name}</button>
            {agents.length > 1 && (
              <Menu label="Escolher agente" align="end" width={230} trigger={({ open, toggle, ref, menuId }) => (
                <button ref={ref} type="button" className="chat-picker-more" aria-label="Escolher outro agente" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><ChevronDown size={14} aria-hidden /></button>
              )}>
                {(close) => agents.map((item) => <MenuItem key={item.id} icon={<ProviderIcon kind="agent" id={item.id} size={14} />} onSelect={() => { close(); setChosen(item.id); }}>{item.name}</MenuItem>)}
              </Menu>
            )}
          </div>
        )}
        {matches('terminal') && <div className="chat-picker-row"><button type="button" onClick={() => onPick({ kind: 'terminal' })}><SquareTerminal size={15} aria-hidden /> Terminal</button></div>}
        {matches('navegador') && <div className="chat-picker-row"><button type="button" onClick={() => onPick({ kind: 'browser' })}><Globe size={15} aria-hidden /> Navegador</button></div>}
        {files.map((file) => (
          <div className="chat-picker-row" key={file.key}>
            {/* Pasta apenas aprofunda a busca. */}
            <button type="button" onClick={() => (file.icon === 'folder' ? setQuery(`${file.hint}/`) : onPick({ kind: 'file', path: file.hint }))}>
              {file.icon === 'folder' ? <Folder size={15} aria-hidden /> : <FileText size={15} aria-hidden />} {file.title} <small>{file.hint}</small>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
