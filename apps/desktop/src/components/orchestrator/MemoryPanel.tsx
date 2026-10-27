import { useEffect, useState } from 'react';
import { Archive, Brain, History, Pin, Plus } from 'lucide-react';
import { MEMORY_LABEL, orch, useOrchestrator, type MemoryEntry, type MemoryKind } from '../../lib/orchestrator';
import { agentDisplayName } from '../../lib/agent-meta';
import { isTauriRuntime } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Controls';
import { Input, Select, Textarea } from '../ui/Inputs';

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
type Props = { projectPath: string | null; unavailableReason?: string | null };

/** Memória compartilhada do projeto: objetivos, decisões, convenções e resultados. Versionada e enviada aos agentes só quando relevante. */
export function MemoryPanel({ projectPath, unavailableReason = null }: Props) {
  const enabled = Boolean(projectPath) && isTauriRuntime && !unavailableReason;
  const { snapshot, error, act } = useOrchestrator(enabled ? projectPath : null);
  const [draft, setDraft] = useState<{ key: string | null; kind: MemoryKind; title: string; content: string; tags: string; pinned: boolean } | null>(null);
  const [history, setHistory] = useState<{ key: string; versions: MemoryEntry[] } | null>(null);
  useEffect(() => { setDraft(null); setHistory(null); }, [projectPath]);

  if (unavailableReason) return <div className="orch-panel"><p className="ag-muted" role="status">{unavailableReason}</p></div>;
  if (!projectPath) return <div className="orch-panel"><p className="ag-muted" role="status">Abra um projeto para usar a memória compartilhada.</p></div>;
  if (!isTauriRuntime) return <div className="orch-panel"><p className="ag-muted" role="status">A orquestração exige a janela desktop do Cactos IDE.</p></div>;

  const save = async () => {
    if (!draft) return;
    const saved = await act(() => orch.saveMemory(projectPath, { key: draft.key, kind: draft.kind, title: draft.title, content: draft.content, pinned: draft.pinned, tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean) }));
    if (saved) setDraft(null);
  };
  const archive = async (entry: MemoryEntry) => {
    if (await askConfirm({ title: `Arquivar “${entry.title}”?`, description: 'Deixa de ser enviada aos agentes. As versões continuam consultáveis.', confirmLabel: 'Arquivar', destructive: true })) await act(() => orch.archiveMemory(projectPath, entry.key));
  };
  const showHistory = async (entry: MemoryEntry) => {
    if (history?.key === entry.key) return setHistory(null);
    setHistory({ key: entry.key, versions: await orch.memoryHistory(projectPath, entry.key).catch(() => []) });
  };

  return (
    <div className="orch-panel">
      <p className="ag-muted">Cada agente recebe só as entradas relevantes para a tarefa, dentro de um orçamento. Resultados de tarefas entram aqui automaticamente.</p>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {!draft && <Button type="button" variant="primary" onClick={() => setDraft({ key: null, kind: 'decision', title: '', content: '', tags: '', pinned: false })}><Plus size={12} aria-hidden /> Nova memória</Button>}
      {draft && (
        <form className="orch-form" aria-label="Memória" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="orch-form-grid">
            <label>Tipo<Select aria-label="Tipo de memória" value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as MemoryKind })}>{(Object.keys(MEMORY_LABEL) as MemoryKind[]).map((kind) => <option key={kind} value={kind}>{MEMORY_LABEL[kind]}</option>)}</Select></label>
            <label className="orch-inline"><input type="checkbox" checked={draft.pinned} onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })} /> Fixar (sempre enviada)</label>
          </div>
          <Input aria-label="Título da memória" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Título" maxLength={160} />
          <Textarea aria-label="Conteúdo da memória" value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} rows={4} placeholder="Conteúdo (sem segredos: isto é enviado aos agentes)" />
          <Input aria-label="Tags" value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} placeholder="tags, separadas por vírgula" />
          <div className="orch-actions"><Button type="submit" variant="primary" disabled={!draft.title.trim() || !draft.content.trim()}>{draft.key ? 'Salvar nova versão' : 'Salvar'}</Button><Button type="button" onClick={() => setDraft(null)}>Cancelar</Button></div>
        </form>
      )}
      <ul className="orch-memory" aria-label="Memória do projeto">
        {(snapshot?.memory ?? []).map((entry) => (
          <li key={entry.id}>
            <header><Brain size={13} aria-hidden /><strong>{entry.title}</strong><Badge>{MEMORY_LABEL[entry.kind]}</Badge>{entry.pinned && <Pin size={11} aria-label="fixada" />}<span className="ag-muted">v{entry.version} · {agentDisplayName(entry.author)} · {when(entry.createdAt)}</span></header>
            <p>{entry.content}</p>
            {entry.tags.length > 0 && <div>{entry.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>}
            <div className="orch-actions">
              <Button type="button" size="sm" onClick={() => setDraft({ key: entry.key, kind: entry.kind, title: entry.title, content: entry.content, tags: entry.tags.join(', '), pinned: entry.pinned })}>Editar</Button>
              <Button type="button" size="sm" onClick={() => void showHistory(entry)} aria-expanded={history?.key === entry.key}><History size={11} aria-hidden /> Versões</Button>
              <Button type="button" size="sm" onClick={() => void archive(entry)}><Archive size={11} aria-hidden /> Arquivar</Button>
            </div>
            {history?.key === entry.key && <ol className="orch-events" aria-label={`Versões de ${entry.title}`}>{history.versions.map((version) => <li key={version.id}><Badge>v{version.version}</Badge> <span>{version.content.slice(0, 160)}</span> <span className="ag-muted">· {agentDisplayName(version.author)} · {when(version.createdAt)}</span></li>)}</ol>}
          </li>
        ))}
        {snapshot && snapshot.memory.length === 0 && <li className="ag-muted">Nenhuma memória ainda.</li>}
      </ul>
    </div>
  );
}
