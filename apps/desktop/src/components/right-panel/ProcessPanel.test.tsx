import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import type { ListeningPort } from '../../lib/workspace-tools';
import { describeProcess, portUsage } from '../../lib/ports';
import { TooltipProvider } from '../shared/Tooltip';
import { ProcessPanel } from './ProcessPanel';

const mocks = vi.hoisted(() => ({ listListeningPorts: vi.fn(), terminateHostProcess: vi.fn(), pauseHostProcess: vi.fn(), listProcesses: vi.fn(), openAppLink: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, listProcesses: mocks.listProcesses, checkProcessHealth: vi.fn(async () => true) }));
vi.mock('../../lib/workspace-tools', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/workspace-tools')>()), listListeningPorts: mocks.listListeningPorts, terminateHostProcess: mocks.terminateHostProcess, pauseHostProcess: mocks.pauseHostProcess }));
vi.mock('../../lib/app-links', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/app-links')>()), openAppLink: mocks.openAppLink }));

const project: Project = { id: 'p1', name: 'IDE', path: '/work/ide', createdAt: '', updatedAt: '' };
const port = (overrides: Partial<ListeningPort>): ListeningPort => ({ pid: 100, processName: 'node', command: '/usr/bin/node vite', user: 'qa', protocol: 'TCP', address: '127.0.0.1', port: 5173, startedAt: 's', uptime: '01:00', cwd: '/work/ide', signature: 'sig-100', paused: false, ownedByCurrentUser: true, protectedReason: null, ...overrides });
const PORTS = [
  port({}),
  port({ address: '::1' }),
  port({ pid: 200, processName: 'postgres', port: 5432, cwd: null, signature: 'sig-200' }),
  port({ pid: 300, processName: 'ControlCenter', port: 7000, address: '0.0.0.0', cwd: null, signature: 'sig-300', protectedReason: 'Processo do sistema operacional.' }),
];

function setup(props: Partial<React.ComponentProps<typeof ProcessPanel>> = {}) {
  return render(<TooltipProvider><ProcessPanel project={project} projects={[project]} active {...props} /></TooltipProvider>);
}

describe('ProcessPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.terminateHostProcess.mockReset();
    localStorage.clear();
    mocks.listListeningPorts.mockResolvedValue(PORTS);
    mocks.listProcesses.mockResolvedValue([]);
    mocks.terminateHostProcess.mockResolvedValue({ signal: 'TERM', stillRunning: false });
    mocks.pauseHostProcess.mockReset();
  });

  it('lista processos com portas, agrupa IPv4/IPv6 e identifica o projeto, ocultando protegidos no escopo padrão', async () => {
    setup();
    const list = await screen.findByRole('list', { name: 'Processos com portas em escuta' });
    expect(within(list).getByText('node')).toBeInTheDocument();
    expect(within(list).getAllByText(':5173')).toHaveLength(1);
    expect(within(list).getByText('IDE')).toBeInTheDocument();
    expect(within(list).getByText('postgres')).toBeInTheDocument();
    expect(within(list).queryByText('ControlCenter')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    expect(await within(list).findByText('ControlCenter')).toBeInTheDocument();
    expect(within(list).getByText('protegido')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Do projeto' }));
    await waitFor(() => expect(within(list).queryByText('postgres')).not.toBeInTheDocument());
  });

  it('só oferece abrir no navegador para portas web e copia o endereço', async () => {
    setup();
    await screen.findByText('node');
    fireEvent.click(screen.getByRole('button', { name: 'Abrir http://localhost:5173 no navegador' }));
    expect(mocks.openAppLink).toHaveBeenCalledWith('http://localhost:5173');
    expect(screen.queryByRole('button', { name: /localhost:5432/ })).not.toBeInTheDocument();
  });

  it('encerrar exige confirmação com processo, PID, host e portas, e usa SIGTERM primeiro', async () => {
    setup();
    await screen.findByText('node');
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar node' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Parar processo/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Parar processo' });
    expect(within(dialog).getByText('100')).toBeInTheDocument();
    expect(within(dialog).getByText('Local')).toBeInTheDocument();
    expect(within(dialog).getByText('IDE')).toBeInTheDocument();
    expect(mocks.terminateHostProcess).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: /Encerrar \(SIGTERM\)/ }));
    await waitFor(() => expect(mocks.terminateHostProcess).toHaveBeenCalledWith(100, 'sig-100', false));
    expect(await within(dialog).findByText(/Processo encerrado \(TERM\)/)).toBeInTheDocument();
  });

  it('processo sem projeto exige reconhecimento extra e escalona para SIGKILL só com nova confirmação', async () => {
    mocks.terminateHostProcess.mockResolvedValueOnce({ signal: 'TERM', stillRunning: true }).mockResolvedValueOnce({ signal: 'KILL', stillRunning: false });
    setup();
    await screen.findByText('postgres');
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar postgres' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Encerrar porta/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Encerrar porta' });
    expect(within(dialog).getByText(/terminar o processo que a ocupa/)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: /Encerrar \(SIGTERM\)/ });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(confirm);
    expect(await within(dialog).findByText(/continua em execução/)).toBeInTheDocument();
    const force = within(dialog).getByRole('button', { name: /Forçar \(SIGKILL\)/ });
    expect(force).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(force);
    await waitFor(() => expect(mocks.terminateHostProcess).toHaveBeenLastCalledWith(200, 'sig-200', true));
  });

  it('processos protegidos não podem ser encerrados e mostram o motivo', async () => {
    setup();
    await screen.findByText('node');
    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Encerrar ControlCenter' }));
    expect(await screen.findByRole('menuitem', { name: /Parar processo/ })).toBeDisabled();
    expect(screen.getByText(/Bloqueado: Processo do sistema operacional/)).toBeInTheDocument();
  });

  it('mostra o erro real do backend quando a assinatura mudou (PID reutilizado)', async () => {
    mocks.terminateHostProcess.mockRejectedValueOnce('O PID agora pertence a outro processo; atualize a lista antes de encerrar.');
    setup();
    await screen.findByText('node');
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar node' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Parar processo/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Encerrar \(SIGTERM\)/ }));
    expect(await screen.findByText(/pertence a outro processo/)).toBeInTheDocument();
  });

  it('projeto SSH mostra recurso indisponível em vez de dados simulados', async () => {
    setup({ project: { ...project, path: 'ssh://srv/home' } });
    expect(await screen.findByText('Indisponível neste host')).toBeInTheDocument();
    expect(mocks.listListeningPorts).not.toHaveBeenCalled();
  });

  it('polling configurável: manual não repete e o intervalo escolhido é persistido', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      localStorage.setItem('cactos-ide.process-poll.v1', '0');
      const view = setup();
      await screen.findByText('node');
      expect(mocks.listListeningPorts).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(mocks.listListeningPorts).toHaveBeenCalledTimes(1);
      fireEvent.change(screen.getByLabelText('Atualização automática'), { target: { value: '5' } });
      await vi.advanceTimersByTimeAsync(11_000);
      expect(mocks.listListeningPorts.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(localStorage.getItem('cactos-ide.process-poll.v1')).toBe('5');
      const before = mocks.listListeningPorts.mock.calls.length;
      view.unmount();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(mocks.listListeningPorts).toHaveBeenCalledTimes(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('aba inativa não consulta nem faz polling', async () => {
    setup({ active: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.listListeningPorts).not.toHaveBeenCalled();
  });
  it('pausa sem encerrar, mostra o estado e retoma; protegidos não oferecem pausa', async () => {
    setup();
    await screen.findByText('node');
    mocks.pauseHostProcess.mockResolvedValue(true);
    mocks.listListeningPorts.mockResolvedValue(PORTS.map((item) => (item.pid === 100 ? { ...item, paused: true } : item)));
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar node' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pausar processo/ }));
    await waitFor(() => expect(mocks.pauseHostProcess).toHaveBeenCalledWith(100, 'sig-100', true));
    expect(mocks.terminateHostProcess).not.toHaveBeenCalled();
    expect(await screen.findByText('pausado')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('continua vivo');

    mocks.pauseHostProcess.mockResolvedValue(false);
    mocks.listListeningPorts.mockResolvedValue(PORTS);
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar node' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Retomar processo/ }));
    await waitFor(() => expect(mocks.pauseHostProcess).toHaveBeenLastCalledWith(100, 'sig-100', false));
    await waitFor(() => expect(screen.queryByText('pausado')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Encerrar ControlCenter' }));
    expect(await screen.findByRole('menuitem', { name: /Pausar processo/ })).toBeDisabled();
  });

  it('mostra o erro real quando o sistema recusa a pausa', async () => {
    setup();
    await screen.findByText('node');
    mocks.pauseHostProcess.mockRejectedValue(new Error('O PID agora pertence a outro processo; atualize a lista antes de continuar.'));
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar node' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pausar processo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('pertence a outro processo');
  });
});

describe('detalhes das portas', () => {
  it('diz o que é o processo e se a porta está em uso', () => {
    const server = port({ command: 'node /work/ide/node_modules/.bin/vite', connections: 2, clients: ['Brave'] });
    expect(describeProcess({ command: server.command, processName: 'node', ports: [server] })).toBe('Servidor de desenvolvimento Vite');
    expect(portUsage([server, { ...server, address: '::1' }])).toEqual({ inUse: true, text: 'Em uso · 2 conexões de Brave' });
    expect(portUsage([port({})]).text).toBe('Sem conexões agora');
  });
});
