import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../shared/Tooltip';
import { PermissionMenu } from './PermissionMenu';

describe('PermissionMenu', () => {
  it('oferece os cinco modos e bloqueia o acesso total em projeto SSH', async () => {
    const onSelect = vi.fn();
    render(<TooltipProvider><form className="chat-composer"><PermissionMenu value="edits" remote onSelect={onSelect} /></form></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Permissão: aceitar edições' }));
    const menu = await screen.findByRole('menu', { name: 'Permissões do agente' });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(5);
    expect(within(menu).getByRole('menuitem', { name: /Acesso total/ })).toBeDisabled();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Aprovar por mim/ }));
    expect(onSelect).toHaveBeenCalledWith('auto');
  });
});
