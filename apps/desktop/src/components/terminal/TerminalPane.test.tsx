import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { detectCliBusy } from './cli-agent-detection';
import { TerminalPane } from './TerminalPane';

vi.mock('./TerminalTab', () => ({ TerminalTab: () => null }));
vi.mock('../chat/SplitPane', () => ({ SplitPane: () => null }));

const tab = (agentId?: string) => ({ id: 't', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'x', agentId }) as WorkspaceTab;
const pane = (value: WorkspaceTab, onContinueInChat = vi.fn()) => <TerminalPane tab={value} project={null} workspace={null} onPatch={vi.fn()} onNewChat={vi.fn()} onContinueInChat={onContinueInChat} onOpenAgentSettings={vi.fn()} />;

describe('barra do terminal', () => {
  it('oferece continuar no chat só para quem permite, e nada em um shell comum', () => {
    const onContinue = vi.fn();
    const view = render(pane(tab('codex'), onContinue));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar no chat' }));
    expect(onContinue).toHaveBeenCalled();
    view.rerender(pane(tab('opencode')));
    expect(screen.queryByRole('button', { name: 'Continuar no chat' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dividir à direita' })).toBeInTheDocument();
    view.rerender(pane(tab()));
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
  });

  it('só considera a CLI ocupada enquanto ela mostra como interromper', () => {
    expect(detectCliBusy('• Working (5s • esc to interrupt)\n› Ask Codex\nGPT medium')).toBe(true);
    expect(detectCliBusy('OpenAI Codex (v0.156.1)\n› Ask Codex to do anything')).toBe(false);
  });
});
