import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { CenterWorkspace } from './CenterWorkspace';

vi.mock('./EditorPane', () => ({ EditorPane: () => <div data-testid="editor-pane">Editor</div> }));

const project: Project = { id: 'project-1', name: 'Projeto Alpha', path: '/tmp/alpha', createdAt: '', updatedAt: '' };

describe('CenterWorkspace', () => {
  it('mantém os modos e arquivos como abas independentes', () => {
    const onSelectMode = vi.fn();
    const onSelectFile = vi.fn();
    const onCloseFile = vi.fn();

    render(
      <CenterWorkspace
        project={project}
        activeTab={{ kind: 'mode', id: 'canvas' }}
        modeContent={{ canvas: <div>Canvas preservado</div>, console: <div>Console preservado</div>, chat: <div>Chat preservado</div> }}
        openFiles={['src/app.tsx']}
        activeFile="src/app.tsx"
        diffOriginal={null}
        dirtyFiles={{ 'src/app.tsx': true }}
        onSelectMode={onSelectMode}
        onSelectFile={onSelectFile}
        onCloseFile={onCloseFile}
        onDirtyChange={vi.fn()}
        onExitDiff={vi.fn()}
      />,
    );

    expect(screen.getByText('Canvas preservado')).toBeInTheDocument();
    expect(screen.getByText('app.tsx')).toBeInTheDocument();
    expect(screen.getByLabelText('Arquivo modificado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
    expect(onSelectMode).toHaveBeenCalledWith('console');
    fireEvent.click(screen.getByTitle('src/app.tsx'));
    expect(onSelectFile).toHaveBeenCalledWith('src/app.tsx');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar app.tsx' }));
    expect(onCloseFile).toHaveBeenCalledWith('src/app.tsx');
  });
});
