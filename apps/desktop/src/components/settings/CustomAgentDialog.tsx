import { useRef, useState } from 'react';
import { Check, Loader2, TriangleAlert, X } from 'lucide-react';
import type { SshConnection } from '@cactos-ide/shared-types';
import { CUSTOM_ID, newCustomId, parseExtraArgs, validExecutable, type CustomAgent } from '../../lib/agent-settings';
import { DEFAULT_ICON, ICON_PRESETS, ICON_PRESET_IDS, IMAGE_DATA_URL, MAX_ICON_BYTES, iconUrl, type CustomIcon } from '../../lib/custom-agent-icons';
import { probeExecutable, runtimeErrorMessage, type ExecutableProbe } from '../../lib/runtime';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';

/** Argumentos conhecidos por reduzir proteções. Avisamos, mas a decisão é do usuário. */
export const RISKY_ARGS = ['--yolo', '--force', '--no-sandbox', '--dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox', '--trust-all-tools', '--allow-all-tools', '--allow-all-paths'];
export const riskyArgs = (args: string[]) => args.filter((arg) => RISKY_ARGS.includes(arg.split('=')[0]));

/** Comando: nome simples no PATH ou caminho (com / ou \). */
const COMMAND_NAME = /^[A-Za-z0-9._+-]+$/;
/** Caminho: letras, números, espaço e . _ + - \\ / : ~ ( ) @ (nada que o shell interprete). */
const COMMAND_PATH = /^[A-Za-z0-9 ._+\-\\/:~()@]+$/;
export const validCommand = (value: string) => validExecutable(value) && (COMMAND_NAME.test(value) || (/[\\/]/.test(value) && COMMAND_PATH.test(value)));

type Props = {
  open: boolean;
  hostId: string;
  sshConnections: SshConnection[];
  initial: CustomAgent | null;
  onCancel: () => void;
  onSave: (agent: CustomAgent, hostId: string) => void;
};

export function CustomAgentDialog({ open, hostId, sshConnections, initial, onCancel, onSave }: Props) {
  // O conteúdo remonta a cada abertura (chave), então o formulário sempre começa limpo ou com o agente editado.
  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title={initial ? 'Editar agente CLI' : 'Adicionar agente CLI'} description="Conecte à Cactos IDE um agente de IA instalado no seu computador." width={560}>
      {open && <Form key={initial?.id ?? 'novo'} hostId={hostId} sshConnections={sshConnections} initial={initial} onCancel={onCancel} onSave={onSave} />}
    </Modal>
  );
}

function Form({ hostId, sshConnections, initial, onCancel, onSave }: Omit<Props, 'open'>) {
  const [name, setName] = useState(initial?.name ?? '');
  const [command, setCommand] = useState(initial?.executable ?? '');
  const [args, setArgs] = useState(initial?.args ?? '');
  const [path, setPath] = useState(initial?.path ?? '');
  const [checkArgs, setCheckArgs] = useState(initial?.checkArgs ?? '');
  const [host, setHost] = useState(hostId);
  const [icon, setIcon] = useState<CustomIcon>(initial?.icon ?? DEFAULT_ICON);
  const [iconError, setIconError] = useState('');
  const [probe, setProbe] = useState<ExecutableProbe | null>(null);
  const [probing, setProbing] = useState<'detect' | 'test' | null>(null);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const remote = host !== 'local';

  const parsedArgs = parseExtraArgs(args);
  const parsedCheck = parseExtraArgs(checkArgs);
  const risky = riskyArgs(parsedArgs.args);
  const target = path.trim() || command.trim();
  const problems: string[] = [];
  if (!name.trim()) problems.push('Informe o nome do agente.');
  if (name.length > 60) problems.push('O nome pode ter até 60 caracteres.');
  if (!command.trim()) problems.push('Informe o comando executável.');
  else if (!validCommand(command.trim())) problems.push('Comando inválido: use um nome (ex.: meu-agente) ou um caminho, sem espaços ou caracteres de controle.');
  if (parsedArgs.invalid.length) problems.push(`Argumento não permitido: ${parsedArgs.invalid.join(' ')}`);
  if (parsedCheck.invalid.length) problems.push(`Argumento de verificação não permitido: ${parsedCheck.invalid.join(' ')}`);
  if (path.trim() && !validExecutable(path.trim())) problems.push('Caminho do executável inválido.');

  const run = async (kind: 'detect' | 'test') => {
    setProbing(kind);
    setError('');
    setProbe(null);
    try {
      const result = await probeExecutable(target, kind === 'test' ? parsedCheck.args : [], kind === 'test');
      setProbe(result);
      if (kind === 'detect' && result.path) setPath(result.path);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível verificar o executável.'));
    } finally {
      setProbing(null);
    }
  };

  const chooseImage = (selected: File | undefined) => {
    setIconError('');
    if (!selected) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(selected.type)) return setIconError('Use uma imagem PNG, JPEG, WebP ou SVG.');
    if (selected.size > MAX_ICON_BYTES) return setIconError('A imagem deve ter até 80 KB.');
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result);
      if (IMAGE_DATA_URL.test(value)) setIcon({ kind: 'image', value });
      else setIconError('Não foi possível ler a imagem.');
    };
    reader.onerror = () => setIconError('Não foi possível ler a imagem.');
    reader.readAsDataURL(selected);
  };

  const submit = () => {
    if (problems.length) return;
    const agent: CustomAgent = {
      id: initial && CUSTOM_ID.test(initial.id) ? initial.id : newCustomId(),
      name: name.trim(),
      executable: command.trim(),
      path: path.trim() || undefined,
      args: parsedArgs.args.join(' '),
      checkArgs: parsedCheck.args.length ? parsedCheck.args.join(' ') : undefined,
      icon,
    };
    onSave(agent, host);
  };

  return (
    <form className="ag-dialog" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <label className="ag-field">Nome do agente
        <input aria-label="Nome do agente" placeholder="Meu agente" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus />
      </label>
      <label className="ag-field">Comando executável
        <input aria-label="Comando executável" placeholder="meu-agente" value={command} onChange={(event) => { setCommand(event.target.value); setProbe(null); }} spellCheck={false} />
      </label>
      <label className="ag-field">Argumentos de inicialização
        <input aria-label="Argumentos de inicialização" placeholder="--exemplo" value={args} onChange={(event) => setArgs(event.target.value)} spellCheck={false} />
      </label>
      {risky.length > 0 && <p role="alert" className="ag-warn"><TriangleAlert size={12} aria-hidden /> {risky.join(' ')} pode desativar proteções do agente (confirmações ou sandbox). Use apenas se você entende o efeito.</p>}
      <div className="ag-field">
        <span>Caminho do executável</span>
        <div className="ag-inline">
          <input aria-label="Caminho do executável" placeholder="Detectar automaticamente" value={path} onChange={(event) => { setPath(event.target.value); setProbe(null); }} spellCheck={false} />
          <Button onClick={() => void run('detect')} disabled={!command.trim() || remote || Boolean(probing) || !validCommand(command.trim())}>{probing === 'detect' ? <Loader2 size={13} className="fr-spin" aria-hidden /> : null} Detectar</Button>
        </div>
      </div>
      <div className="ag-grid-2">
        <label className="ag-field">Host
          <select aria-label="Host" value={host} onChange={(event) => { setHost(event.target.value); setProbe(null); }}>
            <option value="local">Computador local</option>
            {sshConnections.map((connection) => <option key={connection.id} value={connection.id}>SSH · {connection.name}</option>)}
          </select>
        </label>
        <label className="ag-field">Diretório de trabalho
          <select aria-label="Diretório de trabalho" value="project" disabled><option value="project">Projeto atual</option></select>
        </label>
      </div>
      <div className="ag-field">
        <span>Ícone</span>
        <div className="ag-icons" role="radiogroup" aria-label="Ícone">
          {ICON_PRESET_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={icon.kind === 'preset' && icon.value === id} aria-label={ICON_PRESETS[id].label} title={ICON_PRESETS[id].label} className="ag-icon-choice" onClick={() => setIcon({ kind: 'preset', value: id })}>
              <img src={iconUrl({ kind: 'preset', value: id })} alt="" width={20} height={20} />
            </button>
          ))}
          <button type="button" className="ag-icon-choice ag-icon-upload" onClick={() => file.current?.click()}>Escolher imagem…</button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden aria-label="Imagem do ícone" onChange={(event) => { chooseImage(event.target.files?.[0]); event.target.value = ''; }} />
          <span className="ag-icon-preview" aria-label="Prévia do ícone"><img src={iconUrl(icon)} alt="" width={26} height={26} /></span>
        </div>
        {iconError && <p role="alert" className="cx-form-error">{iconError}</p>}
      </div>
      <label className="ag-field">Permissões
        <select aria-label="Permissões" value="own" disabled><option value="own">Configurações próprias</option></select>
        <small className="ag-muted">Este agente utiliza suas próprias configurações de permissão.</small>
      </label>
      <label className="ag-field">Argumento de verificação (opcional)
        <input aria-label="Argumento de verificação" placeholder="--version" value={checkArgs} onChange={(event) => { setCheckArgs(event.target.value); setProbe(null); }} spellCheck={false} />
        <small className="ag-muted">Nem todo agente aceita --version. “Testar conexão” só o executa se você preencher este campo.</small>
      </label>

      {problems.length > 0 && name + command !== '' && <ul className="ag-problems" role="alert">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {remote && <p className="ag-muted">Hosts SSH: o cadastro é salvo, mas o teste de conexão só está disponível no computador local.</p>}
      {probe && (
        <ul className="ag-results" aria-label="Resultado do teste" aria-live="polite">
          <li data-ok={probe.found || undefined}>{probe.found ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} {probe.found ? <>Executável encontrado: <code>{probe.path}</code></> : 'Executável não encontrado neste computador.'}</li>
          {probe.found && <li data-ok={probe.executable || undefined}>{probe.executable ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} {probe.executable ? 'Pode ser executado.' : 'O arquivo não tem permissão de execução.'}</li>}
          {probe.found && probe.executable && <li data-ok>{<Check size={12} aria-hidden />} Compatível com sessões PTY: abre em um terminal interativo (o agente não é executado neste teste).</li>}
          {probe.checkRan && (probe.version ? <li data-ok><Check size={12} aria-hidden /> Versão: <code>{probe.version}</code></li> : <li><X size={12} aria-hidden /> {probe.checkError ?? 'Não foi possível identificar a versão.'}</li>)}
          {probe.found && !probe.checkRan && <li className="ag-muted">Versão não verificada (nenhum argumento de verificação informado). Isso não impede o cadastro.</li>}
        </ul>
      )}
      <div className="cx-modal-footer cx-modal-footer--split">
        <Button onClick={onCancel}>Cancelar</Button>
        <span className="ds-spacer" />
        <Button onClick={() => void run('test')} disabled={!command.trim() || remote || Boolean(probing) || problems.length > 0} title={checkArgs.trim() ? `Executa uma vez: ${target} ${parsedCheck.args.join(' ')}` : 'Procura o executável sem executá-lo'}>{probing === 'test' ? <Loader2 size={13} className="fr-spin" aria-hidden /> : null} Testar conexão</Button>
        <Button variant="primary" type="submit" disabled={problems.length > 0}>{initial ? 'Salvar alterações' : 'Adicionar agente'}</Button>
      </div>
    </form>
  );
}
