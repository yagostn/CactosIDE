import { useCallback, useEffect, useMemo, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Activity, ChevronDown, ChevronRight, Copy, ExternalLink, Loader2, Pause, Play, RefreshCw, RotateCcw, Square, Server, XOctagon } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { checkProcessHealth, isTauriRuntime, listProcesses, restartProcess, runtimeErrorMessage, startProcess, stopProcess, type ProcessRecord } from '../../lib/runtime';
import { openAppLink } from '../../lib/app-links';
import { associateProject, bindLabel, describeProcess, groupByProcess, portUsage, isLikelyWebPort, portUrl, type PortGroup } from '../../lib/ports';
import { readJson, writeJson } from '../../lib/safe-storage';
import { listListeningPorts, pauseHostProcess, type ListeningPort } from '../../lib/workspace-tools';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { EmptyState } from '../shared/EmptyState';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem } from '../shared/Menu';
import { KillProcessDialog } from './KillProcessDialog';
import { PaneHeader } from './PaneHeader';

const POLL_KEY = 'cactos-ide.process-poll.v1';
const POLL_CHOICES: Array<[number, string]> = [[0, 'Manual'], [5, '5 s'], [10, '10 s'], [30, '30 s']];
type Scope = 'mine' | 'project' | 'all';
type ProcessOutput = { processId: string; stream: string; data: string };

type ProcessPanelProps = {
  project: Project | null;
  projects: Project[];
  active: boolean;
};

const statusLabel = (status: string) => ({ running: 'executando', exited: 'encerrado', terminated: 'interrompido', interrupted: 'interrompido' })[status] ?? status;

/** Converte o etime do `ps` ([[DD-]HH:]MM:SS) em texto curto; formatos inesperados passam como vieram. */
function formatUptime(etime: string): string {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (!match) return etime;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return minutes ? `${minutes} min` : `${seconds} s`;
}

const shortFolder = (path: string) => path.split('/').filter(Boolean).slice(-2).join('/');

export function ProcessPanel({ project, projects, active }: ProcessPanelProps) {
  const remote = Boolean(project?.path.startsWith('ssh://'));
  const [ports, setPorts] = useState<ListeningPort[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [scope, setScope] = useState<Scope>('mine');
  const [pollSeconds, setPollSeconds] = useState(() => readJson<number>(POLL_KEY, 10, (value): value is number => typeof value === 'number'));
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [kill, setKill] = useState<{ group: PortGroup; intent: 'process' | 'port' } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    if (remote || !isTauriRuntime) return;
    setLoading(true);
    try {
      setPorts(await listListeningPorts());
      setError(null);
      setUpdatedAt(Date.now());
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível listar as portas.'));
    } finally {
      setLoading(false);
    }
  }, [remote]);

  // Polling de baixo custo: somente com a aba visível e intervalo escolhido; o timer é limpo ao sair.
  useEffect(() => {
    if (!active) return;
    void refresh();
    if (pollSeconds <= 0) return;
    const timer = window.setInterval(() => void refresh(), pollSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [active, pollSeconds, refresh]);

  const roots = useMemo(() => projects.filter((item) => !item.path.startsWith('ssh://')).map(({ id, name, path }) => ({ id, name, path })), [projects]);
  const groups = useMemo(() => {
    const all = groupByProcess(ports);
    if (scope === 'all') return all;
    if (scope === 'project') return all.filter((group) => associateProject(group.ports[0].cwd, project ? roots.filter((root) => root.id === project.id) : [])?.id === project?.id);
    return all.filter((group) => group.ports[0].ownedByCurrentUser && !group.protectedReason);
  }, [ports, scope, roots, project]);

  // Pausar (SIGSTOP) mantém o processo vivo e as portas ocupadas; encerrar é uma ação distinta e mais forte.
  const togglePause = async (group: PortGroup) => {
    const first = group.ports[0];
    const pause = !first.paused;
    setPending(group.pid);
    setFeedback(null);
    try {
      await pauseHostProcess(group.pid, first.signature, pause);
      setFeedback({ kind: 'ok', text: pause ? `${group.processName} (PID ${group.pid}) pausado. Ele continua vivo e mantém as portas.` : `${group.processName} (PID ${group.pid}) retomado.` });
      await refresh();
    } catch (caught) {
      setFeedback({ kind: 'error', text: runtimeErrorMessage(caught, 'Não foi possível alterar o estado do processo.') });
    } finally {
      setPending(null);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(text);
    window.setTimeout(() => setCopied((current) => (current === text ? null : current)), 1500);
  };

  return (
    <section className="cx-processes" aria-label="Processos">
      <header className="cx-proc-header">
        <PaneHeader
          icon={<Server size={16} />}
          title="Portas em escuta"
          subtitle={`${remote ? 'Host SSH' : 'Local'} · TCP${updatedAt ? ` · ${new Date(updatedAt).toLocaleTimeString('pt-BR')}` : ''}`}
          actions={(
            <>
              <select className="cx-select cx-select--inline cx-select--tiny" aria-label="Atualização automática" value={pollSeconds} onChange={(event) => { const value = Number(event.target.value); setPollSeconds(value); writeJson(POLL_KEY, value); }}>
                {POLL_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <IconButton label="Atualizar portas" size="sm" onClick={() => void refresh()} loading={loading} disabled={remote}><RefreshCw size={14} aria-hidden /></IconButton>
            </>
          )}
        />
        <div className="cx-segmented cx-segmented--wide" role="radiogroup" aria-label="Escopo da lista">
          {([['mine', 'Meus'], ['project', 'Do projeto'], ['all', 'Todos']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={scope === value} data-active={scope === value || undefined} onClick={() => setScope(value)}>{label}</button>
          ))}
        </div>
        {!remote && updatedAt !== null && (
          <dl className="cx-stat-strip" title="Apenas portas TCP em escuta; conexões de saída não aparecem">
            <div><dt>Processos</dt><dd>{groups.length}</dd></div>
            <div><dt>Portas</dt><dd>{new Set(groups.flatMap((group) => group.ports.map((item) => item.port))).size}</dd></div>
            <div><dt>Protegidos</dt><dd>{groupByProcess(ports).filter((group) => group.protectedReason).length}</dd></div>
          </dl>
        )}
      </header>

      <div className="cx-proc-body">
        {remote ? (
          <EmptyState icon={<Activity size={18} />} title="Indisponível neste host" description="A descoberta e o controle de portas só funcionam no host local. Em projetos SSH a Cactos não simula dados." />
        ) : !isTauriRuntime ? (
          <EmptyState title="Indisponível" description="A descoberta de portas exige a janela desktop da Cactos IDE." />
        ) : error ? (
          <p role="alert" className="cx-form-error cx-pad">{error}</p>
        ) : groups.length === 0 && !loading ? (
          <EmptyState icon={<Activity size={18} />} title="Nenhuma porta em escuta" description={scope === 'all' ? 'Nenhum processo está escutando em portas TCP.' : 'Nada nesta visão. Tente “Todos” ou inicie um servidor.'} />
        ) : (
          <ul className="cx-port-list" aria-label="Processos com portas em escuta">
            {groups.map((group) => {
              const first = group.ports[0];
              const open = expanded.has(group.pid);
              const association = associateProject(first.cwd, roots);
              const web = group.ports.find(isLikelyWebPort);
              const protectedText = group.protectedReason;
              return (
                <li key={group.pid} className="cx-port-item" data-protected={Boolean(protectedText) || undefined}>
                  <div className="cx-port-row">
                    <button type="button" className="cx-port-main" aria-expanded={open} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(group.pid)) next.delete(group.pid); else next.add(group.pid); return next; })}>
                      {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                      <span className={`cx-status-dot ${first.paused ? 'is-paused' : 'is-running'}`} role="img" aria-label={first.paused ? 'Pausado' : 'Em escuta'} />
                      <span className="cx-port-name cx-truncate">{group.processName}</span>
                    </button>
                    <span className="cx-port-actions">
                      {web && <IconButton label={`Abrir ${portUrl(web.port)} no navegador`} size="sm" onClick={() => void openAppLink(portUrl(web.port))}><ExternalLink size={13} aria-hidden /></IconButton>}
                      <IconButton label={copied === `${first.address}:${first.port}` ? 'Copiado' : `Copiar ${first.address}:${first.port}`} size="sm" onClick={() => copy(`${first.address}:${first.port}`)}><Copy size={13} aria-hidden /></IconButton>
                      <Menu
                        label={`Ações de ${group.processName}`}
                        align="end"
                        width={290}
                        trigger={({ open: menuOpen, toggle, ref, menuId }) => (
                          <IconButton ref={ref} label={`Encerrar ${group.processName}`} size="sm" aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined} onClick={toggle}><XOctagon size={13} aria-hidden /></IconButton>
                        )}
                      >
                        {(close) => (
                          <>
                            <MenuItem icon={first.paused ? <Play size={14} /> : <Pause size={14} />} disabled={Boolean(protectedText) || pending !== null} title={protectedText ?? (first.paused ? 'Continua a execução (SIGCONT)' : 'Suspende sem encerrar (SIGSTOP); as portas continuam ocupadas')} onSelect={() => { close(); void togglePause(group); }}>{first.paused ? 'Retomar processo' : 'Pausar processo (não encerra)'}</MenuItem>
                            <MenuItem icon={<Square size={14} />} disabled={Boolean(protectedText)} title={protectedText ?? undefined} onSelect={() => { close(); setKill({ group, intent: 'process' }); }}>Parar processo…</MenuItem>
                            <MenuItem icon={<XOctagon size={14} />} disabled={Boolean(protectedText)} title={protectedText ?? 'Termina o processo que ocupa a porta'} onSelect={() => { close(); setKill({ group, intent: 'port' }); }}>Encerrar porta (termina o processo)…</MenuItem>
                            {protectedText && <div className="cx-menu-empty">Bloqueado: {protectedText}</div>}
                          </>
                        )}
                      </Menu>
                    </span>
                  </div>
                  <div className="cx-port-about">
                    <strong>{describeProcess(group)}</strong>
                    {first.launchedBy && <span>Aberto por {first.launchedBy}</span>}
                    {first.cwd && first.cwd !== '/' && <span className="cx-truncate" title={first.cwd}>Pasta: {shortFolder(first.cwd)}</span>}
                  </div>
                  <div className="cx-port-numbers cx-mono">
                    {[...new Set(group.ports.map((port) => port.port))].map((port) => {
                      const used = group.ports.some((item) => item.port === port && item.connections);
                      return <span key={port} data-idle={!used || undefined} title={used ? 'Com conexões agora' : 'Sem conexões agora'}>:{port}</span>;
                    })}
                  </div>
                  <div className="cx-port-usage" data-active={portUsage(group.ports).inUse || undefined}>{portUsage(group.ports).text}</div>
                  <div className="cx-port-meta">
                    <span>PID {group.pid}</span>
                    {first.uptime && <span title={`Tempo em execução: ${first.uptime}`}>· ativo há {formatUptime(first.uptime)}</span>}
                    {association && <span className="cx-chip">{association.name}</span>}
                    {first.paused && <span className="cx-chip cx-chip--warn" title="Suspenso por SIGSTOP; use Retomar para continuar">pausado</span>}
                    {pending === group.pid && <Loader2 size={11} className="cx-spin" aria-label="Aplicando" />}
                    {protectedText && <span className="cx-chip cx-chip--muted" title={protectedText}>protegido</span>}
                  </div>
                  {open && (
                    <dl className="cx-kv cx-port-detail">
                      <dt>Comando</dt><dd className="cx-mono cx-wrap">{group.command}</dd>
                      <dt>Usuário</dt><dd>{first.user}</dd>
                      {first.cwd && (<><dt>Pasta</dt><dd className="cx-mono cx-wrap">{first.cwd}</dd></>)}
                      {group.ports.some((port) => port.connections) && (<><dt>Conexões</dt><dd>{[...new Map(group.ports.filter((port) => port.connections).map((port) => [port.port, port])).values()].map((port) => `:${port.port} ← ${port.connections}${port.clients?.length ? ` (${port.clients.join(', ')})` : ''}`).join('; ')}</dd></>)}
                      <dt>Binds</dt><dd>{[...new Set(group.ports.map((port) => `${port.protocol} ${bindLabel(port.address)}:${port.port}`))].join('; ')}</dd>
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {feedback && <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={feedback.kind === 'error' ? 'cx-form-error cx-pad' : 'cx-hint cx-pad'}>{feedback.text}</p>}
        {loading && groups.length === 0 && <p className="cx-hint cx-pad"><Loader2 size={12} className="cx-spin" aria-hidden /> Procurando portas…</p>}
        <IdeProcesses project={project} />
      </div>

      <KillProcessDialog
        group={kill?.group ?? null}
        intent={kill?.intent ?? 'process'}
        projectName={kill ? (associateProject(kill.group.ports[0].cwd, roots)?.name ?? null) : null}
        hostLabel="Local"
        onClose={() => setKill(null)}
        onDone={() => void refresh()}
      />
    </section>
  );
}

/** Processos iniciados pela própria IDE neste projeto (comando, logs, parar/reiniciar). */
function IdeProcesses({ project }: { project: Project | null }) {
  const [processes, setProcesses] = useState<ProcessRecord[]>([]);
  const [command, setCommand] = useState('');
  const [logs, setLogs] = useState<Record<string, string>>({});
  const [health, setHealth] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toStop, setToStop] = useState<ProcessRecord | null>(null);
  const [open, setOpen] = useState(true);

  const refresh = useCallback(async () => {
    if (!project) return;
    try {
      setProcesses(await listProcesses(project.path));
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível consultar os processos.'));
    }
  }, [project]);

  useEffect(() => {
    setProcesses([]);
    setLogs({});
    setHealth({});
    setError(null);
    void refresh();
  }, [project?.id]);  

  useEffect(() => {
    if (!project) return;
    const running = processes.filter((process) => process.status === 'running' && process.detectedPort);
    void Promise.all(running.map(async (process) => [process.id, await checkProcessHealth(project.path, process.detectedPort!)] as const)).then((results) => setHealth(Object.fromEntries(results))).catch(() => undefined);
  }, [project, processes]);

  useEffect(() => {
    if (!project || !isTauriRuntime) return;
    let disposed = false;
    let unlistenOutput: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    void Promise.all([
      listen<ProcessOutput>('process-output', (event) => { if (!disposed) setLogs((current) => ({ ...current, [event.payload.processId]: `${(current[event.payload.processId] ?? '').slice(-7999)}${event.payload.data}` })); }),
      listen<{ processId: string }>('process-exit', () => { if (!disposed) void refresh(); }),
    ]).then(([output, exit]) => { if (disposed) { output(); exit(); } else { unlistenOutput = output; unlistenExit = exit; } }).catch(() => undefined);
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => { disposed = true; unlistenOutput?.(); unlistenExit?.(); window.clearInterval(timer); };
  }, [project, refresh]);

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (!project) return null;
  return (
    <div className="cx-ide-processes">
      <button type="button" className="cx-git-section-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}<span>Iniciados pela IDE</span><span className="cx-count">{processes.length}</span>
      </button>
      {open && (
        <>
          <form className="cx-proc-form" onSubmit={(event) => { event.preventDefault(); if (command.trim()) void run(async () => { await startProcess(project.path, command); setCommand(''); }, 'Não foi possível iniciar o processo.'); }}>
            <input className="cx-input cx-mono" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="pnpm dev" aria-label="Comando do processo" spellCheck={false} />
            <button type="submit" className="cx-button cx-button--sm" disabled={busy || !command.trim()}><Play size={12} aria-hidden /> Iniciar</button>
          </form>
          {error && <p role="alert" className="cx-form-error cx-pad">{error}</p>}
          <ul className="cx-ide-proc-list">
            {processes.map((process) => (
              <li key={process.id}>
                <details open={process.status === 'running'}>
                  <summary>
                    <span className={`status-dot ${process.status === 'running' ? 'green' : 'amber'}`} />
                    <span className="cx-truncate" title={process.command}>{process.command}</span>
                    <span className="cx-muted">{statusLabel(process.status)}</span>
                    {process.status === 'running' ? (
                      <IconButton label="Parar processo" size="sm" disabled={busy} onClick={(event) => { event.preventDefault(); setToStop(process); }}><Square size={12} aria-hidden /></IconButton>
                    ) : (
                      <IconButton label="Reiniciar processo" size="sm" disabled={busy} onClick={(event) => { event.preventDefault(); void run(() => restartProcess(project.path, process.id), 'Não foi possível reiniciar o processo.'); }}><RotateCcw size={12} aria-hidden /></IconButton>
                    )}
                  </summary>
                  <div className="cx-muted cx-pad">{process.detectedPort ? `porta ${process.detectedPort} · ${health[process.id] ? 'saudável' : 'sem resposta'}` : 'porta não detectada'} · PID {process.pid ?? '—'}</div>
                  <pre className="process-log">{logs[process.id] ?? 'Aguardando saída…'}</pre>
                </details>
              </li>
            ))}
            {processes.length === 0 && <li className="cx-muted cx-pad">Nenhum processo iniciado pela IDE neste projeto.</li>}
          </ul>
        </>
      )}
      <ConfirmDialog
        open={toStop !== null}
        destructive
        title="Parar este processo?"
        description={`“${toStop?.command ?? ''}” (PID ${toStop?.pid ?? '—'}) foi iniciado pela Cactos IDE e será interrompido.`}
        confirmLabel="Parar"
        onCancel={() => setToStop(null)}
        onConfirm={() => { const target = toStop; setToStop(null); if (target) void run(() => stopProcess(project.path, target.id), 'Não foi possível interromper o processo.'); }}
      />
    </div>
  );
}
