import { SHORTCUTS, shortcutLabel, type ShortcutId } from '../../lib/shortcuts';

const TIPS: ShortcutId[] = ['command-palette', 'new-terminal', 'toggle-sidebar'];

/**
 * Projeto aberto, nenhuma aba selecionada. Só apresentação: não cria canvas, terminal, agente nem processo.
 * As dicas vêm da tabela real de atalhos (`SHORTCUTS`), então nunca mostram um atalho que não existe.
 */
export function CanvasEmptyState() {
  const tips = TIPS.map((id) => SHORTCUTS.find((shortcut) => shortcut.id === id)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  return (
    <div className="cv-empty" role="status">
      <img src="/brand/cactos-mark-green.png" alt="" width={64} height={64} />
      <h1>Cactos IDE</h1>
      <p>Selecione uma ferramenta ou abra um Canvas para começar</p>
      <ul className="cv-empty-tips" aria-label="Atalhos">
        {tips.map((tip) => (
          <li key={tip.id}><kbd className="ds-kbd">{shortcutLabel(tip)}</kbd><span>{tip.label}</span></li>
        ))}
      </ul>
    </div>
  );
}
