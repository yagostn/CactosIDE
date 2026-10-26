import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { CenterWorkspace } from './CenterWorkspace';

const tab = (id: string, kind: WorkspaceTab['kind'] = 'terminal'): WorkspaceTab => ({ id, kind, projectId: 'p', workspaceId: null, title: id });
const content = (item: WorkspaceTab) => <div data-testid={`content-${item.id}`}>{item.id}</div>;

describe('CenterWorkspace', () => {
  it('mantém abas visitadas montadas e oculta as inativas', () => {
    const tabs = [tab('a'), tab('b')];
    const { rerender } = render(<CenterWorkspace tabs={tabs} activeTabId="a" renderTab={content} />);
    expect(screen.getByTestId('content-a')).toBeVisible();
    expect(screen.queryByTestId('content-b')).not.toBeInTheDocument();
    rerender(<CenterWorkspace tabs={tabs} activeTabId="b" renderTab={content} />);
    expect(screen.getByTestId('content-b')).toBeVisible();
    expect(screen.getByTestId('content-a')).not.toBeVisible();
  });

  it('remove o conteúdo de abas fechadas sem afetar as demais', () => {
    const { rerender } = render(<CenterWorkspace tabs={[tab('a'), tab('b')]} activeTabId="a" renderTab={content} />);
    rerender(<CenterWorkspace tabs={[tab('a'), tab('b')]} activeTabId="b" renderTab={content} />);
    rerender(<CenterWorkspace tabs={[tab('a')]} activeTabId="a" renderTab={content} />);
    expect(screen.queryByTestId('content-b')).not.toBeInTheDocument();
    expect(screen.getByTestId('content-a')).toBeVisible();
  });

  it('abas com o mesmo slot compartilham uma única instância (canvas)', () => {
    const tabs = [tab('c1', 'canvas'), tab('c2', 'canvas')];
    const slotOf = (item: WorkspaceTab) => (item.kind === 'canvas' ? 'canvas' : item.id);
    const { rerender } = render(<CenterWorkspace tabs={tabs} activeTabId="c1" slotOf={slotOf} renderTab={content} />);
    rerender(<CenterWorkspace tabs={tabs} activeTabId="c2" slotOf={slotOf} renderTab={content} />);
    expect(screen.getAllByTestId(/content-/)).toHaveLength(1);
  });

  it('mostra estado vazio sem abas', () => {
    render(<CenterWorkspace tabs={[]} activeTabId={null} renderTab={content} />);
    expect(screen.getByText('Nenhuma aba aberta')).toBeInTheDocument();
  });
});
