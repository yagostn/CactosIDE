import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Check, ChevronDown, Loader2, Search } from 'lucide-react';
import { listAgentModels, runtimeErrorMessage, type AgentModelList } from '../../lib/runtime';
import { Menu } from '../shared/Menu';

type Props = {
  projectId?: string | undefined;
  provider: string;
  value: string;
  onChange: (model: string) => void;
  /** null = o agente não tem nível de esforço; '' = padrão da CLI. */
  effort: string | null;
  onEffortChange: (effort: string) => void;
};

const EFFORTS = [['low', 'Baixo'], ['medium', 'Médio'], ['high', 'Alto'], ['xhigh', 'Extra'], ['max', 'Máximo']] as const;

/** Cache por sessão do app: reabrir o menu mostra a lista na hora e só reatualiza em segundo plano. */
const cache = new Map<string, AgentModelList>();
const HEADLESS_WITH_MODEL = new Set(['copilot', 'cursor-agent', 'kiro-cli', 'antigravity', 'grok']);
const validModelId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(id);

/** Aliases gravados por versões anteriores. */
const ALIASES: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

/** Modelo do agente. Sem escolha anterior válida, fica o primeiro modelo da lista. */
export function ModelPicker({ projectId, provider, value, onChange, effort, onEffortChange }: Props) {
  const effortLabel = EFFORTS.find(([id]) => id === effort)?.[1];
  const [list, setList] = useState<AgentModelList | undefined>(() => cache.get(provider));
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  // Resolve com o menu fechado, depois que o chat já restaurou o último modelo usado.
  useEffect(() => {
    let cancelled = false;
    setList(cache.get(provider));
    Promise.resolve(listAgentModels(provider))
      .then((next) => {
        if (cancelled || !next) return;
        cache.set(provider, next);
        setList(next);
        const current = latest.current.value;
        const known = (id: string | undefined) => next.models.some((item) => item.id === id);
        // CLIs headless aceitam um ID digitado que não está na lista.
        if (next.models.length === 0 || known(current) || (current && HEADLESS_WITH_MODEL.has(provider))) return;
        latest.current.onChange(known(ALIASES[current]) ? ALIASES[current]! : next.models[0]!.id);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [projectId, provider]);

  const current = list?.models.find((item) => item.id === value)?.label ?? (value || 'automático');

  return (
    <Menu
      label="Escolher modelo"
      placement="top"
      width={300}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-model-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={`Modelo: ${current}`} onClick={toggle}>
          <span>{current}{effortLabel && <em> · {effortLabel}</em>}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          <ModelMenu provider={provider} value={value} onPick={(model) => { onChange(model); close(); }} />
          {effort !== null && <EffortSlider value={effort} onChange={onEffortChange} />}
        </>
      )}
    </Menu>
  );
}

/** O menu continua aberto enquanto o nível é ajustado; o valor vale a partir da próxima mensagem. */
function EffortSlider({ value, onChange }: { value: string; onChange: (effort: string) => void }) {
  const [current, setCurrent] = useState(value);
  const index = EFFORTS.findIndex(([id]) => id === current);
  const label = EFFORTS[index]?.[1] ?? 'Padrão';
  const position = index < 0 ? 1 : index;
  const pick = (next: number) => { const id = EFFORTS[next]![0]; setCurrent(id); onChange(id); };
  return (
    <div className="chat-effort" data-unset={index < 0 || undefined}>
      <span><small>Nível</small><strong>{label}</strong></span>
      <input type="range" min={0} max={EFFORTS.length - 1} step={1} value={position} aria-label="Nível de esforço" aria-valuetext={label} style={{ '--fill': `${(position / (EFFORTS.length - 1)) * 100}%` } as CSSProperties}
        onChange={(event) => pick(Number(event.target.value))}
        onClick={(event) => { if (index < 0) pick(Number(event.currentTarget.value)); }}
        onKeyDown={(event) => { if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation(); }} />
    </div>
  );
}

function ModelMenu({ provider, value, onPick }: { provider: string; value: string; onPick: (model: string) => void }) {
  const [list, setList] = useState<AgentModelList | undefined>(() => cache.get(provider));
  const [error, setError] = useState('');
  const [customId, setCustomId] = useState('');
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matches = list?.models.filter((model) => `${model.label} ${model.id}`.toLowerCase().includes(needle)) ?? [];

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
      {list && list.models.length > 0 && (
        <label className="chat-model-search"><Search size={14} aria-hidden /><input type="search" aria-label="Buscar modelos" placeholder="Buscar modelos…" value={query} onChange={(event) => setQuery(event.target.value)} spellCheck={false} autoComplete="off" /></label>
      )}
      {!list && !error && <p className="cx-menu-empty"><Loader2 size={12} className="fr-spin" aria-hidden /> Carregando modelos…</p>}
      {error && <p role="alert" className="cx-menu-empty">{error}</p>}
      {list && list.models.length > 0 && matches.length === 0 && <p className="cx-menu-empty">Nenhum modelo encontrado.</p>}
      {matches.map((model) => (
        <button key={model.id} type="button" role="menuitemradio" aria-checked={value === model.id} className="chat-model-option" title={model.note ?? model.id} onClick={() => onPick(model.id)}>
          <span className="chat-model-copy"><strong>{model.label}</strong></span>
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
