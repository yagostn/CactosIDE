import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';

const mocks = vi.hoisted(() => ({
  listSshConnections: vi.fn(async () => [{ id: 'ssh-1', name: 'VPS', host: 'h', port: 22, username: 'u', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' }]),
  detectAgents: vi.fn(async () => []),
  detectRemoteAgents: vi.fn(async () => []),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks }));

async function renderPage(props: Partial<React.ComponentProps<typeof SettingsPage>> = {}) {
  const onBack = vi.fn();
  render(<SettingsPage projectPath="/tmp/p" dirtyFileCount={0} onBack={onBack} onOpenTaskHub={vi.fn()} {...props} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { onBack };
}

describe('SettingsPage', () => {
  beforeEach(() => localStorage.clear());

  it('abre em tela cheia com categorias e volta ao app', async () => {
    const { onBack } = await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Geral' })).toBeInTheDocument();
    for (const name of ['Aparência', 'Terminal', 'Atalhos', 'Agentes', 'Remote SSH e hosts', 'Privacidade e segurança', 'Atualizações'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao app' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('remove a escolha de cor de destaque e conserva o verde Cactos em preferências antigas', async () => {
    localStorage.setItem('cactos-ide.preferences.v1', JSON.stringify({ accent: 'Rose' }));
    await renderPage({ initialCategory: 'appearance' });
    expect(screen.queryByText('Cor de destaque')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Destaque/ })).not.toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(localStorage.getItem('cactos-ide.preferences.v1')!).accent).toBe('Emerald'));
  });

  it('a busca encontra configurações por título e palavra-chave e navega até elas', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Pesquisar configurações'), { target: { value: 'cursor' } });
    expect(screen.getByRole('heading', { level: 1, name: 'Resultados' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cursor piscante/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Terminal' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Cursor piscante' })).toBeInTheDocument();
  });

  it('busca sem resultado mostra estado vazio explícito', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Pesquisar configurações'), { target: { value: 'zzzzzz' } });
    expect(screen.getByText('Nada encontrado')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma configuração encontrada.')).toBeInTheDocument();
  });

  it('persiste o tema do terminal e avisa contraste insuficiente no tema personalizado', async () => {
    await renderPage({ initialCategory: 'terminal' });
    const group = screen.getByRole('radiogroup', { name: 'Tema do terminal' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Branco' }));
    expect(JSON.parse(localStorage.getItem('cactos-ide.preferences.v1')!).terminalTheme).toBe('white');
    fireEvent.click(within(group).getByRole('radio', { name: 'Personalizado' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Texto' }), { target: { value: '#101010' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Fundo' }), { target: { value: '#111111' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/contraste/i);
  });

  it('mostra seletor de host apenas em categorias por host', async () => {
    await renderPage({ initialCategory: 'terminal' });
    expect(screen.queryByLabelText('Host')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Agentes' }));
    const host = screen.getByLabelText('Host');
    expect(within(host).getByRole('option', { name: 'SSH · VPS' })).toBeInTheDocument();
  });

  it('não apresenta uma central simulada como notificação nativa fora do desktop', async () => {
    await renderPage({ initialCategory: 'notifications' });
    expect(screen.getByText(/Central de notificações · 0 não lidas/)).toBeInTheDocument();
    expect(screen.getByText(/disponíveis apenas no aplicativo desktop/)).toBeInTheDocument();
    expect(screen.getByText('Nenhuma notificação neste espaço.')).toBeInTheDocument();
  });

  it('lista atalhos reais e filtra por texto', async () => {
    await renderPage({ initialCategory: 'shortcuts' });
    expect(screen.getByText('Recolher/expandir sidebar')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filtrar atalhos'), { target: { value: 'terminal' } });
    expect(screen.getByText('Novo terminal')).toBeInTheDocument();
    expect(screen.queryByText('Recolher/expandir sidebar')).not.toBeInTheDocument();
    expect(screen.getByText(/edição de atalhos ainda não está disponível/i)).toBeInTheDocument();
  });

  it('mantém o shell padrão como indisponível em vez de simular a escolha', async () => {
    await renderPage({ initialCategory: 'terminal' });
    expect(screen.getByText('Shell padrão')).toBeInTheDocument();
    expect(screen.getAllByText('Indisponível').length).toBeGreaterThan(0);
  });
});
