import { Check, FilePenLine, Hand, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';
import type { Preferences } from '../settings/preferences';

export type PermissionChoice = 'read-only' | Preferences['agentPermissionMode'];

const OPTIONS = [
  { id: 'read-only', label: 'Somente leitura', hint: 'Analisa sem alterar arquivos', Icon: Shield },
  { id: 'ask', label: 'Pedir aprovação', hint: 'Confirma antes de escrever', Icon: Hand },
  { id: 'edits', label: 'Aceitar edições', hint: 'Edita arquivos do projeto sozinho', Icon: FilePenLine },
  { id: 'auto', label: 'Aprovar por mim', hint: 'A CLI revisa e aprova o que for seguro', Icon: ShieldCheck },
  { id: 'full', label: 'Acesso total', hint: 'Sem aprovações e sem sandbox', Icon: ShieldAlert },
] as const;

export function PermissionMenu({ value, remote, onSelect }: { value: PermissionChoice; remote: boolean; onSelect: (value: PermissionChoice) => void }) {
  const current = OPTIONS.find((option) => option.id === value) ?? OPTIONS[0];
  return (
    <Menu
      label="Permissões do agente"
      placement="top"
      width={300}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-composer-icon" data-danger={value === 'full' || undefined} aria-label={`Permissão: ${current.label.toLowerCase()}`} title={`Permissão: ${current.label}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>
          <current.Icon size={15} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <div className="chat-permission-menu">
          {OPTIONS.map(({ id, label, hint, Icon }) => (
            <div key={id} className="chat-permission-option" data-danger={id === 'full' || undefined} data-selected={id === value || undefined}>
              <MenuItem icon={<Icon size={15} />} disabled={id === 'full' && remote} trailing={id === value ? <Check size={13} /> : undefined} onSelect={() => { close(); onSelect(id); }}>
                <span className="chat-permission-copy"><strong>{label}</strong><small>{id === 'full' && remote ? 'Indisponível em projetos SSH' : hint}</small></span>
              </MenuItem>
            </div>
          ))}
          <MenuSeparator />
          <p>Vale para as próximas mensagens. Conversas já iniciadas mantêm leitura ou escrita.</p>
        </div>
      )}
    </Menu>
  );
}
