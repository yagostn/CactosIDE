import { useEffect, useRef, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Bug, ChevronRight, CircleDot, Pause, Play, RotateCcw, SkipBack, Square, StepForward } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import {
  isTauriRuntime,
  runtimeErrorMessage,
  sendDebugAdapterMessage,
  startDebugAdapter,
  stopDebugAdapter,
  type DebugAdapterInfo,
  type DebugAdapterMessageEvent,
} from '../lib/runtime';

type DebugEvent = { sessionId: string; error?: string };
type DapMessage = { type?: string; event?: string; command?: string; success?: boolean; body?: Record<string, unknown>; message?: string };
type DapThread = { id: number; name: string };
type DapStackFrame = { id: number; name: string; line: number; column: number; source?: { name?: string; path?: string } };
type DapScope = { name: string; variablesReference: number; expensive?: boolean };
type DapVariable = { name: string; value: string; type?: string; variablesReference?: number };
type DapBreakpoint = { id?: number; verified?: boolean; line?: number; message?: string };

const initialLaunch = JSON.stringify({
  type: 'python',
  request: 'launch',
  name: 'Cactos · arquivo atual',
  program: '${file}',
  cwd: '${workspaceFolder}',
}, null, 2);

function stringifyMessage(value: unknown): string {
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseThreads(value: unknown): DapThread[] {
  const body = asRecord(value);
  return Array.isArray(body?.threads) ? body.threads.flatMap((item) => {
    const thread = asRecord(item);
    const id = numberValue(thread?.id);
    return id === null ? [] : [{ id, name: String(thread?.name ?? `Thread ${id}`) }];
  }) : [];
}

function parseStackFrames(value: unknown): DapStackFrame[] {
  const body = asRecord(value);
  return Array.isArray(body?.stackFrames) ? body.stackFrames.flatMap((item) => {
    const frame = asRecord(item);
    const id = numberValue(frame?.id);
    const line = numberValue(frame?.line);
    const column = numberValue(frame?.column);
    if (id === null || line === null || column === null) return [];
    const source = asRecord(frame?.source);
    return [{ id, line, column, name: String(frame?.name ?? 'Frame'), source: source ? { name: typeof source.name === 'string' ? source.name : undefined, path: typeof source.path === 'string' ? source.path : undefined } : undefined }];
  }) : [];
}

function parseScopes(value: unknown): DapScope[] {
  const body = asRecord(value);
  return Array.isArray(body?.scopes) ? body.scopes.flatMap((item) => {
    const scope = asRecord(item);
    const variablesReference = numberValue(scope?.variablesReference);
    return variablesReference === null ? [] : [{ name: String(scope?.name ?? 'Escopo'), variablesReference, expensive: scope?.expensive === true }];
  }) : [];
}

function parseVariables(value: unknown): DapVariable[] {
  const body = asRecord(value);
  return Array.isArray(body?.variables) ? body.variables.flatMap((item) => {
    const variable = asRecord(item);
    if (!variable || typeof variable.name !== 'string') return [];
    return [{ name: variable.name, value: String(variable.value ?? ''), type: typeof variable.type === 'string' ? variable.type : undefined, variablesReference: numberValue(variable.variablesReference) ?? undefined }];
  }) : [];
}

function parseBreakpoints(value: unknown): DapBreakpoint[] {
  const body = asRecord(value);
  return Array.isArray(body?.breakpoints) ? body.breakpoints.flatMap((item) => {
    const breakpoint = asRecord(item);
    return breakpoint ? [{ id: numberValue(breakpoint.id) ?? undefined, verified: breakpoint.verified === true, line: numberValue(breakpoint.line) ?? undefined, message: typeof breakpoint.message === 'string' ? breakpoint.message : undefined }] : [];
  }) : [];
}

function projectFilePath(project: Project, filePath: string | null): string | null {
  if (!filePath) return null;
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(filePath)) return filePath;
  const root = projectExecutionRoot(project.path);
  return `${root.replace(/[\\/]$/, '')}/${filePath.replace(/^[/\\]+/, '').replaceAll('\\', '/')}`;
}

function projectExecutionRoot(projectPath: string): string {
  if (!projectPath.startsWith('ssh://')) return projectPath;
  const rest = projectPath.slice('ssh://'.length);
  const separator = rest.indexOf('/');
  return separator >= 0 ? rest.slice(separator) : '/';
}

function sourceToProjectFile(project: Project, sourcePath: string | undefined): string | null {
  if (!sourcePath) return null;
  let decoded = sourcePath;
  if (decoded.startsWith('file://')) {
    try { decoded = decodeURIComponent(decoded.replace(/^file:\/\//, '')); } catch { return null; }
  }
  const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '');
  const source = normalize(decoded);
  const projectPath = normalize(project.path);
  if (projectPath.startsWith('ssh://')) {
    const remoteRootStart = projectPath.indexOf('/', 'ssh://'.length);
    const remoteRoot = remoteRootStart >= 0 ? projectPath.slice(remoteRootStart) : '/';
    const normalizedRoot = remoteRoot === '/' ? '' : remoteRoot.replace(/\/$/, '');
    if (!normalizedRoot) return source.startsWith('/') ? source.slice(1) : source;
    if (source === normalizedRoot) return '';
    if (source.startsWith(`${normalizedRoot}/`)) return source.slice(normalizedRoot.length + 1);
    return source.startsWith('/') ? null : source;
  }
  const comparableSource = source.toLowerCase();
  const comparableRoot = projectPath.toLowerCase();
  if (comparableSource === comparableRoot) return '';
  if (comparableSource.startsWith(`${comparableRoot}/`)) return source.slice(projectPath.length + 1);
  return source.startsWith('/') || /^[A-Za-z]:\//.test(source) ? null : source;
}

function resolveLaunchValue(value: unknown, project: Project, activeFile: string | null): unknown {
  if (typeof value === 'string') return value.replaceAll('${workspaceFolder}', projectExecutionRoot(project.path)).replaceAll('${file}', projectFilePath(project, activeFile) ?? '${file}');
  if (Array.isArray(value)) return value.map((item) => resolveLaunchValue(item, project, activeFile));
  const record = asRecord(value);
  if (!record) return value;
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, resolveLaunchValue(item, project, activeFile)]));
}

export function DebugPanel({ project, activeFile, onOpenFile }: { project: Project | null; activeFile?: string | null; onOpenFile?: (filePath: string, line?: number) => void }) {
  const [adapterId, setAdapterId] = useState<'debugpy' | 'netcoredbg'>('debugpy');
  const [session, setSession] = useState<DebugAdapterInfo | null>(null);
  const [launchConfig, setLaunchConfig] = useState(initialLaunch);
  const [events, setEvents] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [threads, setThreads] = useState<DapThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<number | null>(null);
  const [stackFrames, setStackFrames] = useState<DapStackFrame[]>([]);
  const [scopes, setScopes] = useState<DapScope[]>([]);
  const [variables, setVariables] = useState<DapVariable[]>([]);
  const [breakpointLines, setBreakpointLines] = useState<number[]>([]);
  const [breakpointInput, setBreakpointInput] = useState('');
  const [adapterBreakpoints, setAdapterBreakpoints] = useState<DapBreakpoint[]>([]);
  const sequence = useRef(1);
  const sessionRef = useRef<DebugAdapterInfo | null>(null);
  const requestRef = useRef<(command: string, args?: Record<string, unknown>) => void>(() => undefined);
  const selectedThreadRef = useRef<number | null>(null);
  const threadsRef = useRef<DapThread[]>([]);
  const breakpointsRequestRef = useRef<() => Record<string, unknown>>(() => ({}));

  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { selectedThreadRef.current = selectedThreadId; }, [selectedThreadId]);
  useEffect(() => { threadsRef.current = threads; }, [threads]);
  useEffect(() => { setBreakpointLines([]); setAdapterBreakpoints([]); }, [activeFile, project?.path]);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlistenMessage: UnlistenFn | undefined;
    let unlistenError: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    const handleMessage = (message: DapMessage) => {
      if (message.type === 'response') {
        if (message.success === false) setError(message.message ?? `O adapter recusou ${message.command ?? 'a solicitação'}.`);
        if (message.command === 'threads') setThreads(parseThreads(message.body));
        if (message.command === 'stackTrace') setStackFrames(parseStackFrames(message.body));
        if (message.command === 'scopes') setScopes(parseScopes(message.body));
        if (message.command === 'variables') setVariables(parseVariables(message.body));
        if (message.command === 'setBreakpoints') setAdapterBreakpoints(parseBreakpoints(message.body));
      }
      if (message.type === 'event') {
        if (message.event === 'initialized') {
          const breakpoints = breakpointsRequestRef.current();
          if (Object.keys(breakpoints).length > 0) requestRef.current('setBreakpoints', breakpoints);
          requestRef.current('configurationDone');
          requestRef.current('threads');
        } else if (message.event === 'stopped') {
          const stopped = asRecord(message.body);
          const threadId = numberValue(stopped?.threadId) ?? selectedThreadRef.current ?? threadsRef.current[0]?.id ?? null;
          if (threadId !== null) {
            setSelectedThreadId(threadId);
            requestRef.current('threads');
            requestRef.current('stackTrace', { threadId, startFrame: 0, levels: 50 });
          }
        } else if (message.event === 'continued') {
          setStackFrames([]); setScopes([]); setVariables([]);
        } else if (message.event === 'terminated' || message.event === 'exited') {
          setThreads([]); setStackFrames([]); setScopes([]); setVariables([]);
        }
      }
    };
    void Promise.all([
      listen<DebugAdapterMessageEvent>('debug-adapter-message', (event) => {
        if (!disposed && event.payload.sessionId === sessionRef.current?.sessionId) {
          const message = asRecord(event.payload.message) as DapMessage | null;
          if (message) { setEvents((current) => [...current.slice(-99), stringifyMessage(message)]); handleMessage(message); }
        }
      }),
      listen<DebugEvent>('debug-adapter-error', (event) => {
        if (!disposed && event.payload.sessionId === sessionRef.current?.sessionId) setEvents((current) => [...current.slice(-99), `erro: ${event.payload.error ?? 'erro desconhecido'}`]);
      }),
      listen<{ sessionId: string; code: number | null }>('debug-adapter-exit', (event) => {
        if (!disposed && event.payload.sessionId === sessionRef.current?.sessionId) {
          setEvents((current) => [...current.slice(-99), `adaptador encerrado (código ${event.payload.code ?? 'desconhecido'})`]);
          sessionRef.current = null; setSession(null); setThreads([]); setStackFrames([]); setScopes([]); setVariables([]);
        }
      }),
    ]).then(([message, adapterError, exit]) => {
      if (disposed) { message(); adapterError(); exit(); } else { unlistenMessage = message; unlistenError = adapterError; unlistenExit = exit; }
    }).catch(() => undefined);
    return () => { disposed = true; unlistenMessage?.(); unlistenError?.(); unlistenExit?.(); };
  }, []);

  useEffect(() => () => {
    const current = sessionRef.current;
    if (current && project) void stopDebugAdapter(current.sessionId, project.path).catch(() => undefined);
  }, [project]);

  const sendRequest = async (command: string, args?: Record<string, unknown>) => {
    const current = sessionRef.current;
    if (!current || !project) return;
    const message = { seq: sequence.current++, type: 'request', command, ...(args ? { arguments: args } : {}) };
    try { await sendDebugAdapterMessage(current.sessionId, project.path, message); setEvents((items) => [...items.slice(-99), `→ ${stringifyMessage(message)}`]); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível enviar a mensagem DAP.')); }
  };
  requestRef.current = (command, args) => { void sendRequest(command, args); };

  const currentBreakpointsRequest = () => {
    const path = project && projectFilePath(project, activeFile ?? null);
    return path ? { source: { path, name: activeFile ?? path }, breakpoints: breakpointLines.map((line) => ({ line })) } : {};
  };
  breakpointsRequestRef.current = currentBreakpointsRequest;

  const start = async () => {
    if (!project) return;
    setError(''); setEvents([]); setThreads([]); setStackFrames([]); setScopes([]); setVariables([]); setBreakpointLines([]); setAdapterBreakpoints([]);
    try {
      const info = await startDebugAdapter(adapterId, project.path);
      sessionRef.current = info; setSession(info); sequence.current = 1;
      await sendDebugAdapterMessage(info.sessionId, project.path, { seq: sequence.current++, type: 'request', command: 'initialize', arguments: { clientID: 'cactos-ide', clientName: 'Cactos IDE', adapterID: adapterId, linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsRunInTerminalRequest: false, supportsVariablePaging: true, supportsMemoryReferences: false } });
      setEvents([`adaptador ${adapterId} iniciado`, '→ initialize']);
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível iniciar o adaptador DAP.')); }
  };

  const stop = async () => {
    const current = sessionRef.current;
    if (!current || !project) return;
    try { await sendRequest('disconnect', { restart: false, terminateDebuggee: true }); await stopDebugAdapter(current.sessionId, project.path); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível encerrar a sessão DAP.')); }
    finally { sessionRef.current = null; setSession(null); }
  };

  const launch = () => {
    if (!project) return;
    try {
      const parsed = JSON.parse(launchConfig) as Record<string, unknown>;
      void sendRequest('launch', resolveLaunchValue(parsed, project, activeFile ?? null) as Record<string, unknown>);
    } catch { setError('A configuração de launch precisa ser um JSON válido.'); }
  };

  const addBreakpoint = () => {
    const line = Number.parseInt(breakpointInput.trim(), 10);
    if (!activeFile || !Number.isInteger(line) || line < 1) { setError('Informe um número de linha válido e mantenha um arquivo ativo.'); return; }
    const next = [...new Set([...breakpointLines, line])].sort((left, right) => left - right);
    setBreakpointLines(next); setBreakpointInput('');
    if (sessionRef.current) void sendRequest('setBreakpoints', { ...currentBreakpointsRequest(), breakpoints: next.map((item) => ({ line: item })) });
  };

  const removeBreakpoint = (line: number) => {
    const next = breakpointLines.filter((item) => item !== line);
    setBreakpointLines(next);
    if (sessionRef.current) void sendRequest('setBreakpoints', { ...currentBreakpointsRequest(), breakpoints: next.map((item) => ({ line: item })) });
  };

  const execution = (command: 'continue' | 'pause' | 'next' | 'stepIn' | 'stepOut') => {
    const threadId = selectedThreadId ?? threads[0]?.id;
    if (command !== 'pause' && threadId === undefined) { setError('O adapter ainda não informou uma thread executável.'); return; }
    void sendRequest(command, threadId === undefined ? undefined : { threadId });
  };

  if (!project) return <div className="empty-panel">Selecione um projeto para iniciar uma sessão de depuração.</div>;
  const executionContext = project.path.startsWith('ssh://') ? 'no host SSH do projeto' : 'no ambiente local do projeto';
  return <section className="debug-panel">
    <div className="debug-toolbar"><Bug size={14} /><strong>Depuração DAP</strong><span className={session ? 'process-health healthy' : 'process-health'}>{session ? `${adapterId} ativo` : 'inativa'}</span></div>
    <p className="dialog-help">O adapter é iniciado {executionContext} e recebe mensagens DAP reais. Threads, stack, variáveis e breakpoints só aparecem quando o adapter responder; nenhum programa é executado sem um launch confirmado.</p>
    <div className="debug-controls">
      <select value={adapterId} onChange={(event) => setAdapterId(event.target.value as 'debugpy' | 'netcoredbg')} disabled={Boolean(session)} aria-label="Adaptador DAP">
        <option value="debugpy">Python · debugpy</option><option value="netcoredbg">.NET · netcoredbg</option>
      </select>
      {!session ? <button className="primary-button" onClick={() => void start()} disabled={!isTauriRuntime}><Play size={13} />Iniciar adapter</button> : <button className="secondary-button" onClick={() => void stop()}><Square size={13} />Encerrar</button>}
    </div>
    {session && <>
      <label className="debug-label" htmlFor="dap-launch">Configuração de launch (JSON DAP)</label>
      <textarea id="dap-launch" className="debug-config" value={launchConfig} onChange={(event) => setLaunchConfig(event.target.value)} spellCheck={false} />
      <div className="debug-actions"><button className="primary-button" onClick={launch}><Play size={13} />Enviar launch</button><button className="secondary-button" onClick={() => void sendRequest('configurationDone')}><RotateCcw size={13} />configurationDone</button><button className="secondary-button" onClick={() => execution('continue')}><Play size={13} />Continuar</button><button className="secondary-button" onClick={() => execution('pause')}><Pause size={13} />Pausar</button><button className="secondary-button" onClick={() => execution('next')}><StepForward size={13} />Step over</button><button className="secondary-button" onClick={() => execution('stepIn')}><StepForward size={13} />Step in</button><button className="secondary-button" onClick={() => execution('stepOut')}><SkipBack size={13} />Step out</button></div>
      <div className="debug-breakpoint-row"><input value={breakpointInput} onChange={(event) => setBreakpointInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') addBreakpoint(); }} placeholder={activeFile ? `Linha em ${activeFile}` : 'Arquivo ativo'} inputMode="numeric" aria-label="Linha do breakpoint" /><button type="button" className="secondary-button" onClick={addBreakpoint}><CircleDot size={13} />Adicionar breakpoint</button></div>
      {breakpointLines.length > 0 && <div className="debug-breakpoints">{breakpointLines.map((line) => <button type="button" key={line} className="debug-breakpoint" onClick={() => removeBreakpoint(line)} title="Remover breakpoint">linha {line}{adapterBreakpoints.find((item) => item.line === line)?.verified ? ' · confirmado' : ''} ×</button>)}</div>}
      <div className="debug-grid">
        <section className="debug-card"><div className="debug-card-title">Threads</div>{threads.length === 0 ? <span className="debug-muted">Nenhuma thread informada.</span> : threads.map((thread) => <button type="button" className={`debug-list-item ${thread.id === selectedThreadId ? 'active' : ''}`} key={thread.id} onClick={() => { setSelectedThreadId(thread.id); void sendRequest('stackTrace', { threadId: thread.id, startFrame: 0, levels: 50 }); }}><span>{thread.name}</span><small>#{thread.id}</small></button>)}</section>
        <section className="debug-card"><div className="debug-card-title">Stack frames</div>{stackFrames.length === 0 ? <span className="debug-muted">Pause o programa para consultar a stack.</span> : stackFrames.map((frame) => { const file = sourceToProjectFile(project, frame.source?.path); return <button type="button" className="debug-list-item" key={frame.id} onClick={() => { void sendRequest('scopes', { frameId: frame.id }); if (file !== null) onOpenFile?.(file, frame.line); }} title={file !== null ? `Abrir ${file || 'raiz do projeto'} na linha ${frame.line}` : 'Fonte fora do projeto ou sem caminho navegável'}><span><ChevronRight size={11} />{frame.name}</span><small>{frame.source?.name ?? frame.source?.path ?? 'fonte'}:{frame.line}:{frame.column}</small></button>; })}</section>
      </div>
      <section className="debug-card"><div className="debug-card-title">Escopos e variáveis</div>{scopes.length === 0 && variables.length === 0 ? <span className="debug-muted">Selecione um frame para consultar os escopos.</span> : <>{scopes.map((scope) => <button type="button" className="debug-list-item" key={`${scope.name}-${scope.variablesReference}`} onClick={() => void sendRequest('variables', { variablesReference: scope.variablesReference })}><span>{scope.name}</span><small>{scope.expensive ? 'caro' : 'expandir'}</small></button>)}{variables.map((variable) => <div className="debug-variable" key={`${variable.name}-${variable.value}`}><span>{variable.name}{variable.type ? `: ${variable.type}` : ''}</span><code>{variable.value}</code>{variable.variablesReference ? <button type="button" className="icon-button" onClick={() => void sendRequest('variables', { variablesReference: variable.variablesReference })} title="Expandir variável"><ChevronRight size={12} /></button> : null}</div>)}</>}</section>
    </>}
    {error && <p className="form-error process-error" role="alert">{error}</p>}
    <details className="debug-details"><summary>Eventos DAP brutos</summary><pre className="debug-log">{events.length ? events.join('\n\n') : 'Aguardando eventos do adaptador…'}</pre></details>
  </section>;
}
