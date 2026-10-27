import { useEffect, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { listAgentModels, runtimeErrorMessage, type AgentModelList } from '../../lib/runtime';
import { Menu } from '../shared/Menu';

type Props = { projectId?: string | undefined; provider: string; value: string; onChange: (model: string) => void };

/** Cache por sessão do app: reabrir o menu mostra a lista na hora e só reatualiza em segundo plano. */
const cache = new Map<string, AgentModelList>();
const HEADLESS_WITH_MODEL = new Set(['copilot', 'cursor-agent', 'kiro-cli', 'antigravity', 'grok']);
const validModelId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(id);

/** Modelo do agente: o menu lista os modelos do agente escolhido. "Padrão" deixa a escolha com a CLI. */
export function ModelPicker({ provider, value, onChange }: Props) {

  const labelOf = (list: AgentModelList | undefined) => list?.models.find((item) => item.id === value)?.label ?? value;

  return (
    <Menu
      label="Escolher modelo"
      placement="top"
      width={300}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-model-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={`Modelo: ${value ? labelOf(cache.get(provider)) : 'padrão'}`} onClick={toggle}>
          <span>Modelo: {value ? labelOf(cache.get(provider)) : 'padrão'}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
      )}
    >
      {(close) => <ModelMenu provider={provider} value={value} onPick={(model) => { onChange(model); close(); }} />}
    </Menu>
  );
}

function ModelMenu({ provider, value, onPick }: { provider: string; value: string; onPick: (model: string) => void }) {
  const [list, setList] = useState<AgentModelList | undefined>(() => cache.get(provider));
  const [error, setError] = useState('');
  const [customId, setCustomId] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');
    listAgentModels(provider)
      .then((next) => { cache.set(provider, next); if (!cancelled) setList(next); })
      .catch((caught) => { if (!cancelled) setError(runtimeErrorMessage(caught, 'Não foi possível carregar os modelos.')); });
    return () => { cancelled = true; };
  }, [provider]);

  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    const id = customId.trim();
    if (validModelId(id)) onPick(id);
  };
  const showCustom = HEADLESS_WITH_MODEL.has(provider) || (list?.models.length === 0);

  return (
    <div className="chat-model-menu">
      <button type="button" role="menuitemradio" aria-checked={value === ''} className="chat-model-option" onClick={() => onPick('')}>
        <span className="chat-model-copy"><strong>Padrão do agente</strong><small>A CLI escolhe o modelo</small></span>
        {value === '' && <Check size={14} aria-hidden />}
      </button>
      {!list && !error && <p className="cx-menu-empty"><Loader2 size={12} className="fr-spin" aria-hidden /> Carregando modelos…</p>}
      {error && <p role="alert" className="cx-menu-empty">{error}</p>}
      {list?.models.map((model) => (
        <button key={model.id} type="button" role="menuitemradio" aria-checked={value === model.id} className="chat-model-option" onClick={() => onPick(model.id)}>
          <span className="chat-model-copy"><strong>{model.label}</strong><small>{model.id}{model.note ? ` · ${model.note}` : ''}</small></span>
          {value === model.id && <Check size={14} aria-hidden />}
        </button>
      ))}
      {list && list.models.length === 0 && <p className="cx-menu-empty">{list.sourceNote}</p>}
      {HEADLESS_WITH_MODEL.has(provider) && list && list.models.length > 0 && <p className="chat-model-note">{list.sourceNote}</p>}
      {showCustom && (
        <form className="chat-model-custom" onSubmit={submitCustom}>
          <input aria-label="ID de outro modelo" value={customId} onChange={(event) => setCustomId(event.target.value)} placeholder="ID de outro modelo" spellCheck={false} autoComplete="off" />
          <button type="submit" disabled={!validModelId(customId.trim())}>Usar</button>
        </form>
      )}
      {showCustom && <p className="chat-model-note">Use um ID aceito pela CLI e pela sua conta. A escolha será validada ao enviar.</p>}
    </div>
  );
}
