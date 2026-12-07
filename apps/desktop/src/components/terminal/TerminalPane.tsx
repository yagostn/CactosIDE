import { Minus, MessageSquare, MessageSquarePlus, Plus, RotateCcw, Settings, SplitSquareVertical } from 'lucide-react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { supportsChat } from '../../lib/agent-catalog';
import { readTerminalPreferences } from '../../lib/terminal-theme';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { SplitPane } from '../chat/SplitPane';
import { useSplit } from '../chat/use-split';
import { loadPreferences, STORAGE_KEY } from '../settings/preferences';
import { Menu, MenuItem } from '../shared/Menu';
import { TerminalTab } from './TerminalTab';

// CLIs cuja conversa o Chat consegue retomar (as demais não gravam um id que o Chat saiba usar).
const RESUMABLE_IN_CHAT = ['claude', 'codex'];

type Props = {
  tab: WorkspaceTab;
  project: Project | null;
  workspace: Workspace | null;
  onPatch: (id: string, patch: Partial<Omit<WorkspaceTab, 'id' | 'kind'>>) => void;
  onNewChat: () => void;
  onContinueInChat: () => void;
  onOpenAgentSettings: () => void;
};

function setFontSize(size: number) {
  const next = { ...loadPreferences(), terminalFontSize: Math.min(24, Math.max(9, size)) };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* preferência opcional */ }
  window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: next }));
}

/** Terminal de uma aba; quando há um agente, ganha a mesma barra de ações do Chat. */
export function TerminalPane({ tab, project, workspace, onPatch, onNewChat, onContinueInChat, onOpenAgentSettings }: Props) {
  const { split, toggle, setDirty } = useSplit();
  const agent = tab.agentId && !tab.sshConnectionId ? tab.agentId : null;
  const chat = agent !== null && supportsChat(agent);
  return (
    <div className="chat-split">
      <div className="terminal-pane">
        <TerminalTab tab={tab} project={project} onPatch={onPatch} />
        {agent && (
          <div className="chat-toolbar" role="toolbar" aria-label="Ações do terminal">
            {chat && <button type="button" aria-label="Novo chat" title="Novo chat com este agente" onClick={onNewChat}><MessageSquarePlus size={15} aria-hidden /></button>}
            {chat && (tab.chatSessionId || RESUMABLE_IN_CHAT.includes(agent)) && <button type="button" aria-label="Continuar no chat" title="Continuar no chat" disabled={tab.busy} onClick={onContinueInChat}><MessageSquare size={15} aria-hidden /></button>}
            <button type="button" aria-label={split ? 'Fechar divisão' : 'Dividir à direita'} title={split ? 'Fechar divisão' : 'Dividir à direita'} aria-pressed={split} onClick={() => void toggle()}><SplitSquareVertical size={15} aria-hidden /></button>
            <Menu label="Aparência do terminal" align="end" width={250} trigger={({ open, toggle: openMenu, ref, menuId }) => (
              <button ref={ref} type="button" aria-label="Configurações do terminal" title="Tamanho do texto" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={openMenu}><Settings size={15} aria-hidden /></button>
            )}>
              {() => {
                const size = readTerminalPreferences().fontSize;
                return (
                  <>
                    <div className="cx-menu-heading"><span>Tamanho do texto</span></div>
                    <MenuItem icon={<Plus size={14} />} onSelect={() => setFontSize(readTerminalPreferences().fontSize + 1)}>Aumentar tamanho da fonte</MenuItem>
                    <MenuItem icon={<Minus size={14} />} onSelect={() => setFontSize(readTerminalPreferences().fontSize - 1)}>Diminuir tamanho da fonte</MenuItem>
                    <MenuItem icon={<RotateCcw size={14} />} disabled={size === 12} onSelect={() => setFontSize(12)}>Restaurar</MenuItem>
                  </>
                );
              }}
            </Menu>
          </div>
        )}
      </div>
      {split && <SplitPane project={project} workspace={workspace} onClose={() => void toggle()} onDirtyChange={setDirty} onOpenAgentSettings={onOpenAgentSettings} />}
    </div>
  );
}
