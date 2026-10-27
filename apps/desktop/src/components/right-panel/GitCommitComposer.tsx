import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, GitCommitHorizontal, Loader2, Plus, Sparkles } from 'lucide-react';
import { primaryGitAction } from './git-model';
import type { GitIdentity } from '../../lib/workspace-tools';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';

type GitCommitComposerProps = {
  message: string;
  onMessage: (message: string) => void;
  stagedCount: number;
  pendingCount: number;
  conflicts: number;
  ahead: number;
  behind: number;
  hasUpstream: boolean;
  hasRemote: boolean;
  branchNormal: boolean;
  hasCommits: boolean;
  identity: GitIdentity | null;
  busy: boolean;
  canPush: boolean;
  canAmend: boolean;
  amendReason: string | null;
  onGenerate: () => void;
  onCommit: (options: { amend: boolean; push: boolean }) => void;
  onStageAll: () => void;
  onUnstageAll: () => void;
  onPush: () => void;
  onPull: () => void;
  onFetch: () => void;
};

/** Mensagem de commit + botão principal inteligente (stage → commit → enviar/atualizar) com menu de todas as ações. */
export function GitCommitComposer({ message, onMessage, stagedCount, pendingCount, conflicts, ahead, behind, hasUpstream, hasRemote, branchNormal, hasCommits, identity, busy, canPush, canAmend, amendReason, onGenerate, onCommit, onStageAll, onUnstageAll, onPush, onPull, onFetch }: GitCommitComposerProps) {
  const [amend, setAmend] = useState(false);
  const firstLine = message.split('\n')[0] ?? '';
  const identityMissing = identity !== null && (!identity.name || !identity.email);
  const hasMessage = message.trim().length > 0;
  const primary = primaryGitAction({ conflicts, staged: stagedCount, pending: pendingCount, hasMessage, identityMissing, amend, ahead, behind, hasUpstream, hasRemote, branchNormal, hasCommits });
  const canCommit = hasMessage && !busy && !identityMissing && (amend || stagedCount > 0);
  const primaryDisabled = busy || primary.kind === 'none' || primary.reason !== null;
  const runPrimary = () => {
    if (primaryDisabled) return;
    if (primary.kind === 'stage-all') onStageAll();
    else if (primary.kind === 'commit') onCommit({ amend, push: false });
    else if (primary.kind === 'push' || primary.kind === 'publish') onPush();
    else if (primary.kind === 'pull') onPull();
  };
  const icon = busy ? <Loader2 size={14} className="cx-spin" aria-hidden /> : primary.kind === 'stage-all' ? <Plus size={14} aria-hidden /> : primary.kind === 'push' || primary.kind === 'publish' ? <ArrowUp size={14} aria-hidden /> : primary.kind === 'pull' ? <ArrowDown size={14} aria-hidden /> : <GitCommitHorizontal size={14} aria-hidden />;

  return (
    <div className="cx-composer">
      {identityMissing && (
        <p role="alert" className="cx-form-error">
          Identidade Git ausente ({!identity?.name ? 'user.name' : 'user.email'}). Configure no terminal, por exemplo <code>git config user.name "Seu Nome"</code>; a Cactos não altera sua configuração.
        </p>
      )}
      <div className="cx-composer-box">
        <textarea
          value={message}
          onChange={(event) => onMessage(event.target.value)}
          placeholder="Mensagem do commit (resumo na primeira linha)"
          aria-label="Mensagem do commit"
          rows={3}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canCommit) onCommit({ amend, push: false });
          }}
        />
        <IconButton label="Gerar mensagem com IA…" size="sm" className="cx-composer-ai" onClick={onGenerate} disabled={busy || stagedCount === 0}>
          <Sparkles size={14} aria-hidden />
        </IconButton>
      </div>
      <div className="cx-composer-meta" aria-live="polite">
        <span data-over={firstLine.length > 72 || undefined}>{firstLine.length}/72</span>
        <label className="cx-check" title={amendReason ?? 'Altera o último commit (ainda não enviado)'}>
          <input type="checkbox" checked={amend} disabled={!canAmend} onChange={(event) => setAmend(event.target.checked)} /> Amend
        </label>
      </div>
      <div className="cx-composer-actions cx-composer-split">
        <button type="button" className="cx-button cx-button--primary cx-composer-commit" disabled={primaryDisabled} title={primary.reason ?? undefined} data-action={primary.kind} onClick={runPrimary}>
          {icon}
          {primary.label}
        </button>
        <Menu
          label="Mais ações do Git"
          align="end"
          width={260}
          placement="top"
          trigger={({ open, toggle, ref, menuId }) => (
            <button ref={ref} type="button" className="cx-button cx-button--primary cx-composer-more" aria-label="Mais ações do Git" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><ChevronDown size={14} aria-hidden /></button>
          )}
        >
          {(close) => (
            <>
              <MenuItem disabled={busy || pendingCount === 0} onSelect={() => { close(); onStageAll(); }}>Colocar tudo em stage</MenuItem>
              <MenuItem disabled={busy || stagedCount === 0} onSelect={() => { close(); onUnstageAll(); }}>Remover tudo do stage</MenuItem>
              <MenuSeparator />
              <MenuItem disabled={!canCommit} title={!canCommit ? 'Escreva a mensagem e coloque arquivos em stage' : undefined} onSelect={() => { close(); onCommit({ amend, push: false }); }}>{amend ? 'Alterar commit' : 'Commit'}</MenuItem>
              <MenuItem disabled={!canCommit || !canPush} title={canPush ? undefined : 'Sem remote origin'} onSelect={() => { close(); onCommit({ amend, push: true }); }}>{amend ? 'Alterar e enviar (push)…' : 'Commit e enviar (push)…'}</MenuItem>
              <MenuSeparator />
              <MenuItem disabled={busy || !canPush || !branchNormal} onSelect={() => { close(); onPush(); }}>Enviar (push)…</MenuItem>
              <MenuItem disabled={busy || !canPush || !hasUpstream} onSelect={() => { close(); onPull(); }}>Atualizar (pull)…</MenuItem>
              <MenuItem disabled={busy || !canPush} onSelect={() => { close(); onFetch(); }}>Buscar do remoto (fetch)…</MenuItem>
            </>
          )}
        </Menu>
      </div>
    </div>
  );
}
