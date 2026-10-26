import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Loader2, ShieldAlert } from 'lucide-react';
import type { AgentAdapterInfo, Project } from '@cactos-ide/shared-types';
import { buildCommitPrompt, prepareDiffForAi, type AiDiffFile } from '../../lib/diff-secrets';
import { detectAgents, isTauriRuntime, parseAgentEvent, runtimeErrorMessage, startAgentSession, stopAgentSession } from '../../lib/runtime';
import { gitFileDiff } from '../../lib/workspace-tools';
import { Modal } from '../shared/Modal';

type Provider = 'codex' | 'claude' | 'gemini';
const PROVIDERS: Provider[] = ['codex', 'claude', 'gemini'];
const TIMEOUT_MS = 120_000;

type Props = { open: boolean; project: Project; stagedPaths: string[]; onClose: () => void; onUse: (message: string) => void };

/**
 * Gera a mensagem de commit com um agente instalado, só depois de o usuário ver exatamente o que será
 * compartilhado e autorizar. Arquivos sensíveis ou com segredos aparentes nunca entram no envio.
 */
export function CommitMessageAiDialog({ open, project, stagedPaths, onClose, onUse }: Props) {
  const [agents, setAgents] = useState<AgentAdapterInfo[]>([]);
  const [provider, setProvider] = useState<Provider | ''>('');
  const [files, setFiles] = useState<AiDiffFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [running, setRunning] = useState(false);
  const [suggestion, setSuggestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setConsent(false);
    setSuggestion('');
    setError(null);
    setFiles(null);
    setLoadError(null);
    let cancelled = false;
    void detectAgents(project.path).then((list) => {
      if (cancelled) return;
      const installed = list.filter((adapter) => adapter.installed && PROVIDERS.includes(adapter.id as Provider));
      setAgents(installed);
      setProvider((installed[0]?.id as Provider | undefined) ?? '');
    }).catch(() => !cancelled && setAgents([]));
    void Promise.all(stagedPaths.map(async (path) => ({ path, diff: await gitFileDiff(project.path, path, true).catch(() => '') })))
      .then((result) => !cancelled && setFiles(result))
      .catch((caught) => !cancelled && setLoadError(runtimeErrorMessage(caught, 'Não foi possível ler o diff staged.')));
    return () => { cancelled = true; };
  }, [open, project.path, stagedPaths]);

  const prepared = useMemo(() => (files ? prepareDiffForAi(files) : null), [files]);

  const stop = () => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) void stopAgentSession(project.path, session).catch(() => undefined);
  };
  useEffect(() => () => stop(), []);  

  const generate = async () => {
    if (!prepared || !provider || prepared.included.length === 0) return;
    setRunning(true);
    setError(null);
    setSuggestion('');
    let collected = '';
    let unlistenEvent: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    try {
      const session = await startAgentSession(project.path, provider, buildCommitPrompt(prepared), 'read-only');
      sessionRef.current = session.id;
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('O agente não respondeu em 2 minutos.')), TIMEOUT_MS);
        const finish = () => { window.clearTimeout(timer); resolve(); };
        void listen<unknown>('agent-event', (event) => {
          const parsed = parseAgentEvent(event.payload);
          if (parsed.sessionId !== session.id || !parsed.content) return;
          collected += `${parsed.content}\n`;
          setSuggestion(collected.trim());
        }).then((cleanup) => { unlistenEvent = cleanup; });
        void listen<{ sessionId: string }>('agent-session-exit', (event) => { if (event.payload.sessionId === session.id) finish(); }).then((cleanup) => { unlistenExit = cleanup; });
      });
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível gerar a mensagem.'));
      stop();
    } finally {
      unlistenEvent?.();
      unlistenExit?.();
      sessionRef.current = null;
      setRunning(false);
    }
  };

  const noAgent = open && agents.length === 0 && files !== null;
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) { stop(); onClose(); } }} title="Gerar mensagem de commit com IA" width={680}>
      {!isTauriRuntime && <p className="cx-form-error" role="alert">Este recurso exige a janela desktop.</p>}
      {noAgent && <p className="cx-form-error" role="alert">Nenhum CLI de agente (Codex, Claude Code ou Gemini) foi detectado neste computador. Instale um para usar este recurso.</p>}
      {loadError && <p className="cx-form-error" role="alert">{loadError}</p>}
      <label className="cx-field">
        <span className="cx-label">Agente</span>
        <select className="cx-select" value={provider} disabled={running || agents.length === 0} onChange={(event) => setProvider(event.target.value as Provider)}>
          {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.displayName}</option>)}
        </select>
      </label>
      <div className="cx-ai-share" aria-label="O que será compartilhado">
        <div className="cx-label">O que será compartilhado com o agente</div>
        {!prepared ? <p className="cx-hint"><Loader2 size={12} className="cx-spin" aria-hidden /> Lendo o diff staged…</p> : (
          <>
            <ul className="cx-ai-files">
              {prepared.included.map((file) => <li key={file.path}><code>{file.path}</code> <span className="cx-muted">{new TextEncoder().encode(file.diff).length} bytes</span></li>)}
              {prepared.included.length === 0 && <li className="cx-muted">Nenhum arquivo elegível.</li>}
            </ul>
            {(prepared.excludedSensitive.length > 0 || prepared.excludedSecrets.length > 0 || prepared.truncated) && (
              <div className="cx-ai-excluded" role="note">
                <ShieldAlert size={14} aria-hidden />
                <div>
                  {prepared.excludedSensitive.length > 0 && <p>Excluídos por serem sensíveis: {prepared.excludedSensitive.join(', ')}.</p>}
                  {prepared.excludedSecrets.map((entry) => <p key={entry.path}>Excluído por parecer conter segredo ({entry.findings.join(', ')}): {entry.path}.</p>)}
                  {prepared.truncated && <p>Parte do diff foi omitida por tamanho (limite de 60 KB).</p>}
                </div>
              </div>
            )}
            <details>
              <summary>Ver o diff exato que será enviado ({prepared.bytes} bytes)</summary>
              <pre className="cx-diff cx-diff--small" tabIndex={0}>{prepared.included.map((file) => `### ${file.path}\n${file.diff}`).join('\n') || '—'}</pre>
            </details>
          </>
        )}
      </div>
      <label className="cx-check">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} disabled={running} />
        Autorizo enviar exatamente este diff ao agente selecionado. Isso pode consumir cota ou créditos do provedor.
      </label>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {(suggestion || running) && (
        <label className="cx-field">
          <span className="cx-label">Sugestão (editável)</span>
          <textarea className="cx-input cx-textarea" rows={5} value={suggestion} onChange={(event) => setSuggestion(event.target.value)} aria-label="Mensagem sugerida" />
        </label>
      )}
      <div className="cx-modal-footer">
        <button type="button" className="cx-button" onClick={() => { stop(); onClose(); }}>Cancelar</button>
        <button type="button" className="cx-button" disabled={!consent || running || !provider || !prepared || prepared.included.length === 0} onClick={() => void generate()}>
          {running && <Loader2 size={14} className="cx-spin" aria-hidden />} {suggestion ? 'Gerar novamente' : 'Gerar'}
        </button>
        <button type="button" className="cx-button cx-button--primary" disabled={!suggestion.trim() || running} onClick={() => { onUse(suggestion.trim()); onClose(); }}>Usar mensagem</button>
      </div>
    </Modal>
  );
}
