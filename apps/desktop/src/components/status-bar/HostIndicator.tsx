import { useEffect, useState } from 'react';
import { Cloud, Loader2, Monitor } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { projectHostId } from '../../lib/agent-meta';
import { desktopOs } from '../../lib/platform';
import { listSshConnections, runtimeErrorMessage, testSshConnection } from '../../lib/runtime';
import { Menu } from '../shared/Menu';

const LOCAL_LABEL = { macos: 'Local Mac', windows: 'Local Windows', linux: 'Local Linux', unknown: 'Local' }[desktopOs];
type TestState = { phase: 'idle' | 'testing' | 'ok' | 'error'; message?: string };

type Props = { project: Project | null; onManageHosts: () => void; onOpenSshTerminal: (connectionId: string) => void };

/** Host ativo (Local ou SSH: apelido). A bar não mostra IP nem usuário; o teste de conexão só roda por ação explícita. */
export function HostIndicator({ project, onManageHosts, onOpenSshTerminal }: Props) {
  const hostId = project ? projectHostId(project.path) : 'local';
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [test, setTest] = useState<TestState>({ phase: 'idle' });
  useEffect(() => {
    void listSshConnections().then(setConnections).catch(() => setConnections([]));
  }, [hostId]);
  useEffect(() => setTest({ phase: 'idle' }), [hostId]);

  const connection = connections.find((item) => item.id === hostId);
  const remote = hostId !== 'local';
  const label = remote ? `SSH: ${connection?.name ?? 'host removido'}` : LOCAL_LABEL;
  const stateText = !remote ? 'conectado (local)' : test.phase === 'ok' ? 'conexão verificada' : test.phase === 'error' ? 'falha na conexão' : test.phase === 'testing' ? 'testando…' : connection ? 'configurado; não verificado' : 'conexão não cadastrada';
  const tone = !remote || test.phase === 'ok' ? 'ok' : test.phase === 'error' || !connection ? 'danger' : 'muted';

  return (
    <Menu
      label="Host ativo"
      placement="top"
      width={300}
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="cx-status-item" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={`Host: ${label}, ${stateText}`} title={`${label} — ${stateText}`} onClick={toggle}>
          {remote ? <Cloud size={12} aria-hidden /> : <Monitor size={12} aria-hidden />}
          <span className="cx-status-dot" data-tone={tone} aria-hidden />
          <span>{label}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="cx-status-popover">
          <div className="cx-status-popover-head">{remote ? <Cloud size={14} aria-hidden /> : <Monitor size={14} aria-hidden />}<strong>{label}</strong></div>
          <p className="cx-hint">{remote ? `Estado: ${stateText}.` : 'Os projetos, terminais e agentes rodam nesta máquina.'}</p>
          {test.message && <p role={test.phase === 'error' ? 'alert' : 'status'} className={test.phase === 'error' ? 'cx-form-error' : 'cx-git-notice'}>{test.message}</p>}
          {connections.length > 0 && (
            <div className="cx-host-list" role="group" aria-label="Abrir terminal em um host SSH">
              <span className="cx-hint">Abrir terminal em</span>
              {connections.map((item) => (
                <button key={item.id} type="button" className="cx-host-row" onClick={() => { close(); onOpenSshTerminal(item.id); }}>
                  <Cloud size={12} aria-hidden /><strong>{item.name}</strong><small>abrir terminal</small>
                </button>
              ))}
            </div>
          )}
          <div className="cx-status-popover-actions">
            {remote && connection && (
              <button type="button" className="cx-button cx-button--sm" disabled={test.phase === 'testing'} title="Abre uma conexão SSH não interativa agora" onClick={() => {
                setTest({ phase: 'testing' });
                void testSshConnection(connection.id).then((message) => setTest({ phase: 'ok', message })).catch((caught) => setTest({ phase: 'error', message: runtimeErrorMessage(caught, 'Falha no teste SSH.') }));
              }}>
                {test.phase === 'testing' && <Loader2 size={12} className="cx-spin" aria-hidden />} Testar conexão
              </button>
            )}
            <button type="button" className="cx-button cx-button--sm" onClick={() => { close(); onManageHosts(); }}>Gerenciar hosts</button>
          </div>
        </div>
      )}
    </Menu>
  );
}
