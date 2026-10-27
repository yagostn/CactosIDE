import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, FileDiff, History, Loader2, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import {
  changeLabel, checkpointChanges, checkpointCreate, checkpointDelete, checkpointList, checkpointOriginal, checkpointPrune, checkpointRestore,
  readCheckpointSettings, writeCheckpointSettings, type Change, type Checkpoint, type CheckpointSettings,
} from '../../lib/checkpoints';
import { agentDisplayName } from '../../lib/agent-meta';
import { isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { Badge, Switch } from '../ui/Controls';
import { Input } from '../ui/Inputs';

type Props = {
  projectPath: string | null;
  /** Abre o diff (checkpoint → arquivo atual) no editor da IDE. */
  onOpenDiff?: (path: string, original: string) => void;
  /** Texto exibido quando o painel não pode operar (ex.: projeto SSH). */
  unavailableReason?: string | null;
};

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Checkpoints do projeto: criar, comparar com o estado atual, restaurar (total ou por arquivo) e podar. */
export function CheckpointsPanel({ projectPath, onOpenDiff, unavailableReason = null }: Props) {
  const [items, setItems] = useState<Checkpoint[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [open, setOpen] = useState<{ id: string; changes: Change[] | null; picked: Set<string>; removeNew: boolean } | null>(null);
  const [settings, setSettings] = useState<CheckpointSettings>(() => readCheckpointSettings());
  const enabled = Boolean(projectPath) && isTauriRuntime && !unavailableReason;

  const refresh = useCallback(async () => {
    if (!projectPath || !enabled) { setItems([]); return; }
    try {
      setItems(await checkpointList(projectPath));
      setError('');
    } catch (caught) {
      setItems([]);
      setError(runtimeErrorMessage(caught, 'Não foi possível listar os checkpoints.'));
    }
  }, [projectPath, enabled]);
  useEffect(() => { setOpen(null); setNotice(''); void refresh(); }, [refresh]);

  const run = async (key: string, job: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try { await job(); } catch (caught) { setError(runtimeErrorMessage(caught, 'A operação falhou.')); } finally { setBusy(null); }
  };

  const create = () => run('create', async () => {
    const result = await checkpointCreate(projectPath as string, label.trim() || 'Checkpoint manual', 'criado pelo usuário');
    setLabel('');
    setNotice(result.deduplicated ? 'Nada mudou desde o último checkpoint: ele continua valendo.' : 'Checkpoint criado.');
    await refresh();
  });

  const compare = (checkpoint: Checkpoint) => {
    if (open?.id === checkpoint.id) return setOpen(null);
    setOpen({ id: checkpoint.id, changes: null, picked: new Set(), removeNew: false });
    void run(`cmp-${checkpoint.id}`, async () => {
      const changes = await checkpointChanges(projectPath as string, checkpoint.id);
      setOpen({ id: checkpoint.id, changes, picked: new Set(changes.map((change) => change.path)), removeNew: false });
    });
  };

  const showDiff = (checkpoint: Checkpoint, change: Change) => run(`diff-${change.path}`, async () => {
    const original = (await checkpointOriginal(projectPath as string, checkpoint.id, change.path)) ?? '';
    if (onOpenDiff) onOpenDiff(change.path, original);
    else setNotice('Abra o painel no Canvas ou na IDE para ver o diff no editor.');
  });

  const restore = async (checkpoint: Checkpoint) => {
    if (!open || open.changes === null) return;
    const all = open.picked.size === open.changes.length;
    const selected = open.changes.filter((change) => open.picked.has(change.path));
    const toWrite = selected.filter((change) => change.status !== 'added').length;
    const toRemove = open.removeNew ? selected.filter((change) => change.status === 'added').length : 0;
    if (selected.length === 0) return setError('Selecione ao menos um arquivo.');
    const ok = await askConfirm({
      title: `Restaurar “${checkpoint.label}”?`,
      description: `${toWrite} arquivo(s) voltam ao estado do checkpoint${toRemove ? ` e ${toRemove} arquivo(s) criado(s) depois serão removidos` : ''}. Antes disso a Cactos cria um checkpoint “Antes de restaurar”, então você pode desfazer. O índice e as branches do Git não são alterados.`,
      confirmLabel: 'Restaurar',
      destructive: true,
    });
    if (!ok) return;
    await run(`restore-${checkpoint.id}`, async () => {
      const report = await checkpointRestore(projectPath as string, checkpoint.id, all ? null : selected.map((change) => change.path), open.removeNew);
      setNotice(`${report.restored} arquivo(s) restaurado(s)${report.removed ? `, ${report.removed} removido(s)` : ''}${report.keptNew ? `, ${report.keptNew} novo(s) mantido(s)` : ''}. Para desfazer, restaure o checkpoint “Antes de restaurar”.`);
      setOpen(null);
      await refresh();
    });
  };

  const remove = async (checkpoint: Checkpoint) => {
    const ok = await askConfirm({ title: `Excluir “${checkpoint.label}”?`, description: 'Só o ponto de restauração é removido; seus arquivos e o histórico do Git não são tocados.', confirmLabel: 'Excluir', destructive: true });
    if (!ok) return;
    await run(`del-${checkpoint.id}`, async () => { await checkpointDelete(projectPath as string, checkpoint.id); await refresh(); });
  };

  const prune = () => run('prune', async () => {
    const removed = await checkpointPrune(projectPath as string, settings.keep);
    setNotice(removed ? `${removed} checkpoint(s) antigo(s) removido(s).` : `Nada a podar (limite: ${settings.keep}).`);
    await refresh();
  });

  const update = (next: CheckpointSettings) => { setSettings(next); writeCheckpointSettings(next); };
  const total = useMemo(() => items?.length ?? 0, [items]);

  return (
    <div className="ck-panel">
      {unavailableReason && <p className="ag-muted" role="status">{unavailableReason}</p>}
      {!unavailableReason && !projectPath && <p className="ag-muted" role="status">Abra um projeto para usar checkpoints.</p>}
      <form className="ck-create" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <Input aria-label="Nome do checkpoint" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Nome do checkpoint (opcional)" maxLength={120} disabled={!enabled} />
        <Button type="submit" variant="primary" disabled={!enabled || busy !== null}>{busy === 'create' ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Plus size={12} aria-hidden />} Criar</Button>
        <Button type="button" onClick={() => void refresh()} disabled={!enabled} aria-label="Atualizar lista"><RefreshCw size={12} aria-hidden /></Button>
      </form>
      <div className="ck-settings">
        <label className="ck-switch"><Switch checked={settings.auto} onChange={(auto) => update({ ...settings, auto })} label="Checkpoint automático antes de sessões de agente" /> <span>Automático antes de sessões de agente</span></label>
        <label className="ck-keep">Manter <Input aria-label="Quantidade a manter" type="number" min={1} max={500} value={settings.keep} onChange={(event) => update({ ...settings, keep: Number(event.target.value) || settings.keep })} /> <Button type="button" onClick={() => void prune()} disabled={!enabled || busy !== null || total <= settings.keep}>Podar</Button></label>
      </div>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {notice && <p role="status" className="ag-muted">{notice}</p>}
      {items === null && <p className="ag-muted"><Loader2 size={12} className="fr-spin" aria-hidden /> Carregando…</p>}
      {items?.length === 0 && enabled && !error && <p className="ag-muted"><History size={13} aria-hidden /> Nenhum checkpoint ainda. Crie um antes de uma mudança grande.</p>}
      <ul className="ck-list" aria-label="Checkpoints">
        {(items ?? []).map((checkpoint) => {
          const expanded = open?.id === checkpoint.id;
          return (
            <li key={checkpoint.id} className="ck-item" data-open={expanded || undefined}>
              <div className="ck-row">
                <div className="ck-copy">
                  <strong title={checkpoint.label}>{checkpoint.label}</strong>
                  <span className="ag-muted">{when(checkpoint.createdAt)}{checkpoint.agentId && <> · <Bot size={11} aria-hidden /> {agentDisplayName(checkpoint.agentId)}</>}{checkpoint.auto && <> <Badge>auto</Badge></>}{checkpoint.excluded.length > 0 && <> <Badge tone="warning" title={checkpoint.excluded.join(', ')}>{checkpoint.excluded.length} arquivo(s) grande(s) fora</Badge></>}</span>
                </div>
                <Button type="button" onClick={() => compare(checkpoint)} disabled={busy !== null && busy !== `cmp-${checkpoint.id}`} aria-expanded={expanded} aria-label={`Comparar ${checkpoint.label}`}><FileDiff size={12} aria-hidden /> {expanded ? 'Fechar' : 'Comparar'}</Button>
                <Button type="button" onClick={() => void remove(checkpoint)} disabled={busy !== null} aria-label={`Excluir ${checkpoint.label}`}><Trash2 size={12} aria-hidden /></Button>
              </div>
              {expanded && (
                <div className="ck-compare">
                  {open.changes === null && <p className="ag-muted"><Loader2 size={12} className="fr-spin" aria-hidden /> Comparando com o estado atual…</p>}
                  {open.changes?.length === 0 && <p className="ag-muted">O projeto está idêntico a este checkpoint.</p>}
                  {open.changes && open.changes.length > 0 && (
                    <>
                      <ul className="ck-changes" aria-label={`Mudanças desde ${checkpoint.label}`}>
                        {open.changes.map((change) => (
                          <li key={change.path} data-status={change.status}>
                            <label><input type="checkbox" checked={open.picked.has(change.path)} onChange={(event) => setOpen((current) => { if (!current) return current; const picked = new Set(current.picked); if (event.target.checked) picked.add(change.path); else picked.delete(change.path); return { ...current, picked }; })} aria-label={`Restaurar ${change.path}`} /></label>
                            <code title={change.path}>{change.path}</code>
                            <Badge tone={change.status === 'deleted' ? 'danger' : change.status === 'added' ? 'success' : 'warning'}>{changeLabel[change.status]}</Badge>
                            {change.status !== 'added' && <button type="button" className="ck-diff" onClick={() => void showDiff(checkpoint, change)} aria-label={`Ver diff de ${change.path}`}>diff</button>}
                          </li>
                        ))}
                      </ul>
                      {open.changes.some((change) => change.status === 'added') && (
                        <label className="ck-remove-new"><input type="checkbox" checked={open.removeNew} onChange={(event) => setOpen((current) => (current ? { ...current, removeNew: event.target.checked } : current))} /> Remover também os arquivos criados depois do checkpoint</label>
                      )}
                      <div className="ck-actions"><Button type="button" variant="primary" onClick={() => void restore(checkpoint)} disabled={busy !== null || open.picked.size === 0}><RotateCcw size={12} aria-hidden /> Restaurar {open.picked.size} arquivo(s)…</Button></div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
