import { useState } from 'react';
import { ChevronDown, GitCommitHorizontal, Loader2, Sparkles } from 'lucide-react';
import type { GitIdentity } from '../../lib/workspace-tools';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';

type GitCommitComposerProps = {
  message: string;
  onMessage: (message: string) => void;
  stagedCount: number;
  identity: GitIdentity | null;
  busy: boolean;
  canPush: boolean;
  canAmend: boolean;
  amendReason: string | null;
  onGenerate: () => void;
  onCommit: (options: { amend: boolean; push: boolean }) => void;
};

/** Mensagem de commit multilinha + commit seguro (exige staged, mensagem e identidade Git). */
export function GitCommitComposer({ message, onMessage, stagedCount, identity, busy, canPush, canAmend, amendReason, onGenerate, onCommit }: GitCommitComposerProps) {
  const [amend, setAmend] = useState(false);
  const firstLine = message.split('\n')[0] ?? '';
  const identityMissing = identity !== null && (!identity.name || !identity.email);
  const hasMessage = message.trim().length > 0;
  const canCommit = hasMessage && !busy && !identityMissing && (amend || stagedCount > 0);
  const reason = identityMissing
    ? 'Configure user.name e user.email do Git'
    : !hasMessage
      ? 'Escreva a mensagem do commit'
      : !amend && stagedCount === 0
        ? 'Adicione arquivos ao stage'
        : '';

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
      <div className="cx-composer-actions">
        <button type="button" className="cx-button cx-button--primary cx-composer-commit" disabled={!canCommit} title={reason || undefined} onClick={() => onCommit({ amend, push: false })}>
          {busy ? <Loader2 size={14} className="cx-spin" aria-hidden /> : <GitCommitHorizontal size={14} aria-hidden />}
          {amend ? 'Alterar commit' : `Commit${stagedCount ? ` (${stagedCount})` : ''}`}
        </button>
        <Menu
          label="Mais opções de commit"
          align="end"
          width={240}
          trigger={({ open, toggle, ref, menuId }) => (
            <IconButton ref={ref} label="Mais opções de commit" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} disabled={!canCommit} onClick={toggle}><ChevronDown size={14} aria-hidden /></IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem onSelect={() => { close(); onCommit({ amend, push: false }); }}>{amend ? 'Alterar commit' : 'Commit'}</MenuItem>
              <MenuSeparator />
              <MenuItem disabled={!canPush} title={canPush ? undefined : 'Sem remote origin'} onSelect={() => { close(); onCommit({ amend, push: true }); }}>{amend ? 'Alterar e enviar (push)…' : 'Commit e enviar (push)…'}</MenuItem>
            </>
          )}
        </Menu>
      </div>
    </div>
  );
}
