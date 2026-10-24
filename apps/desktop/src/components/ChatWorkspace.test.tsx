import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { ChatWorkspace } from './ChatWorkspace';

vi.mock('../lib/runtime', () => ({
  isTauriRuntime: false,
  detectAgents: vi.fn(async () => []),
  listAgentSessions: vi.fn(async () => []),
  parseAgentEvent: vi.fn(),
  resumeAgentSession: vi.fn(),
  runtimeErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
  startAgentSession: vi.fn(),
}));

const project: Project = { id: 'project-chat', name: 'Projeto Chat', path: '/tmp/chat', createdAt: '', updatedAt: '' };

describe('ChatWorkspace', () => {
  it('mantém o chat limpo sem threads, agentes ou browser permanentes', () => {
    render(<ChatWorkspace project={project} workspace={null} />);

    expect(screen.getByText('O que vamos construir?')).toBeInTheDocument();
    expect(screen.getByText('Converse com seus agentes de IA e desenvolva diretamente no seu projeto.')).toBeInTheDocument();
    expect(screen.queryByText(/Threads/)).not.toBeInTheDocument();
    expect(screen.queryByText('Agentes disponíveis')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Browser/i })).not.toBeInTheDocument();
  });
});
