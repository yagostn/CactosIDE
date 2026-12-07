import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, SquareTerminal } from 'lucide-react';
import type { BackgroundCommand } from '../../lib/background-commands';

const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

export function BackgroundCommands({ commands }: { commands: BackgroundCommand[] }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // O relógio só roda com a lista aberta.
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);
  if (commands.length === 0) return null;
  const label = `${commands.length} ${commands.length === 1 ? 'comando' : 'comandos'} em segundo plano`;
  return (
    <div className="chat-bg">
      {open && (
        <ul className="chat-bg-list" aria-label="Comandos em segundo plano">
          {commands.map((item) => (
            <li key={item.id}><code title={item.command}>{item.command}</code><small>{elapsed(now - item.startedAt)}</small></li>
          ))}
        </ul>
      )}
      <button type="button" className="chat-bg-pill" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <SquareTerminal size={14} aria-hidden /><span>{label}</span>
        {open ? <ChevronDown size={13} aria-hidden /> : <ChevronUp size={13} aria-hidden />}
      </button>
    </div>
  );
}
