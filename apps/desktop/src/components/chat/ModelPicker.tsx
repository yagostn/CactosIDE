import { useEffect, useState } from 'react';

type Props = { projectId: string | undefined; provider: string; value: string; onChange: (model: string) => void };
const safeList = (value: string | null): string[] => {
  try {
    const parsed: unknown = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(item)).slice(0, 8) : [];
  } catch { return []; }
};

/** Modelo é passado à CLI escolhida; a lista só contém IDs que o próprio usuário já informou. */
export function ModelPicker({ projectId, provider, value, onChange }: Props) {
  const storageKey = `cactos-ide.chat-model-options.v1:${projectId ?? 'none'}:${provider}`;
  const listId = `chat-models-${provider}`;
  const [options, setOptions] = useState<string[]>([]);

  useEffect(() => {
    try { setOptions(safeList(localStorage.getItem(storageKey))); } catch { setOptions([]); }
  }, [storageKey]);

  const update = (raw: string) => {
    const model = raw.trim();
    if (model && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(model)) return;
    onChange(model);
    if (!model) return;
    const next = [model, ...options.filter((item) => item !== model)].slice(0, 8);
    setOptions(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* histórico local opcional */ }
  };

  return (
    <span className="chat-model-picker">
      <input
        className="chat-model-input"
        aria-label="Modelo de IA"
        title="Escolha um ID salvo ou digite um modelo aceito pela CLI. Vazio usa o padrão do agente."
        placeholder="Modelo: padrão"
        value={value}
        list={listId}
        onChange={(event) => update(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <datalist id={listId}>{options.map((option) => <option value={option} key={option} />)}</datalist>
    </span>
  );
}
