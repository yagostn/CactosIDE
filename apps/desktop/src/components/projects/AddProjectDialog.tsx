import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CornerDownLeft, FolderOpen, Globe, Loader2, Plus } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { basename } from '../../lib/agent-meta';
import { isTauriRuntime, addExistingProject, cloneProject, createProject, createRemoteProject, listSshConnections, runtimeErrorMessage, selectDirectory } from '../../lib/runtime';
import { joinPath, repoNameFromUrl, validateAbsolutePath, validateGitUrl, validateProjectName } from '../../lib/project-validation';
import { desktopOs } from '../../lib/platform';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import { RemoteFolderBrowser } from './RemoteFolderBrowser';

type Mode = 'menu' | 'remote-folder' | 'remote-browser' | 'clone' | 'create';

type AddProjectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode?: 'menu' | 'clone' | 'create' | 'remote-folder';
  /** Chamado com o projeto já persistido pelo backend. */
  onProjectAdded: (project: Project) => void | Promise<void>;
};

const LOCAL_LABEL = { macos: 'Local Mac', windows: 'Local Windows', linux: 'Local Linux', unknown: 'Local' }[desktopOs];

export function AddProjectDialog({ open, onOpenChange, initialMode = 'menu', onProjectAdded }: AddProjectDialogProps) {
  const [mode, setMode] = useState<Mode>('menu');
  const [hostId, setHostId] = useState<string>('local');
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState({ name: '', url: '', parent: '', remotePath: '' });
  const remote = hostId !== 'local';

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setError(null);
    setBusy(false);
    setFields({ name: '', url: '', parent: '', remotePath: '' });
    void listSshConnections()
      .then((items) => {
        setConnections(items);
        // Atalho "Conectar a um host SSH" da Home: pré-seleciona o primeiro host (sem conectar).
        if (initialMode === 'remote-folder' && items[0]) setHostId(items[0].id);
      })
      .catch(() => setConnections([]));
  }, [open, initialMode]);

  const finish = async (project: Project) => {
    await onProjectAdded(project);
    onOpenChange(false);
  };

  const run = async (action: () => Promise<Project>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await finish(await action());
    } catch (caught) {
      setError(runtimeErrorMessage(caught, fallback));
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    if (remote) {
      setMode('remote-folder');
      return;
    }
    if (!isTauriRuntime) {
      setError('Selecionar pastas exige a janela desktop da Cactos IDE.');
      return;
    }
    setError(null);
    const selected = await selectDirectory('Escolher a pasta do projeto');
    if (!selected) return; // cancelado: nada muda
    await run(() => addExistingProject(selected, basename(selected)), 'Não foi possível abrir a pasta.');
  };

  const pickParent = async () => {
    const selected = await selectDirectory('Escolher a pasta onde o projeto ficará');
    if (selected) setFields((current) => ({ ...current, parent: selected }));
  };

  const submitRemoteFolder = (event: FormEvent) => {
    event.preventDefault();
    const problem = validateAbsolutePath(fields.remotePath, 'remote');
    if (problem) return setError(problem);
    const name = fields.name.trim() || basename(fields.remotePath);
    void run(() => createRemoteProject(name, hostId, fields.remotePath.trim()), 'Não foi possível abrir o projeto remoto.');
  };

  const submitClone = (event: FormEvent) => {
    event.preventDefault();
    const urlProblem = validateGitUrl(fields.url);
    if (urlProblem) return setError(urlProblem);
    const name = fields.name.trim() || repoNameFromUrl(fields.url);
    const nameProblem = validateProjectName(name);
    if (nameProblem) return setError(nameProblem);
    const destination = remote ? fields.remotePath.trim() : fields.parent ? joinPath(fields.parent, name) : '';
    const pathProblem = validateAbsolutePath(destination, remote ? 'remote' : 'local');
    if (pathProblem) return setError(remote ? pathProblem : 'Escolha a pasta de destino.');
    void run(() => cloneProject(name, fields.url.trim(), destination, remote ? hostId : null), 'Não foi possível clonar o repositório.');
  };

  const submitCreate = (event: FormEvent) => {
    event.preventDefault();
    const nameProblem = validateProjectName(fields.name);
    if (nameProblem) return setError(nameProblem);
    if (remote) return setError('Criar projeto vazio em hosts SSH ainda não é suportado; use “Navegar pela pasta” com um diretório existente.');
    if (!fields.parent) return setError('Escolha a pasta onde o projeto será criado.');
    void run(() => createProject(fields.name.trim(), joinPath(fields.parent, fields.name)), 'Não foi possível criar o projeto.');
  };

  const title = mode === 'menu' ? 'Adicionar um projeto' : mode === 'clone' ? 'Clonar de URL' : mode === 'create' ? 'Criar novo projeto' : mode === 'remote-browser' ? 'Navegar pelas pastas do host' : 'Abrir pasta remota';
  const set = (key: keyof typeof fields) => (value: string) => setFields((current) => ({ ...current, [key]: value }));

  return (
    <Modal open={open} onOpenChange={(next) => !busy && onOpenChange(next)} title={title} width={mode === 'remote-browser' ? 700 : 560}>
      <div className="cx-form-row">
        <label htmlFor="add-project-host" className="cx-label">Host</label>
        <select id="add-project-host" className="cx-select" value={hostId} disabled={busy} onChange={(event) => {
          if (event.target.value !== hostId) setFields((current) => ({ ...current, remotePath: '' }));
          setHostId(event.target.value);
          if (event.target.value === 'local' && mode === 'remote-browser') setMode('menu');
          setError(null);
        }}>
          <option value="local">{LOCAL_LABEL}</option>
          {connections.map((connection) => (
            <option key={connection.id} value={connection.id}>SSH · {connection.name} ({connection.host})</option>
          ))}
        </select>
        {mode !== 'menu' && (
          <Button variant="ghost" disabled={busy} icon={<ArrowLeft size={14} aria-hidden />} onClick={() => { setMode(mode === 'remote-browser' ? 'remote-folder' : 'menu'); setError(null); }}>
            Voltar
          </Button>
        )}
      </div>

      {mode === 'menu' && (
        <>
          <button type="button" className="cx-option cx-option--primary" disabled={busy} onClick={() => void browse()} autoFocus>
            <span className="cx-option-icon">{busy ? <Loader2 className="cx-spin" size={18} /> : <FolderOpen size={18} />}</span>
            <span className="cx-option-copy">
              <strong>Navegar pela pasta</strong>
              <small>{remote ? 'Procurar uma pasta existente no host ou informar o caminho absoluto' : 'Projeto local, repositório Git ou pasta com vários repositórios'}</small>
            </span>
            <kbd><CornerDownLeft size={13} aria-hidden /></kbd>
          </button>
          <div className="cx-section-label">Outras formas de adicionar</div>
          <div className="cx-option-group">
            <button type="button" className="cx-option" onClick={() => { setMode('clone'); setError(null); }}>
              <span className="cx-option-icon"><Globe size={18} /></span>
              <span className="cx-option-copy"><strong>Clonar de URL</strong><small>Clonar um repositório Git remoto</small></span>
            </button>
            <button type="button" className="cx-option" onClick={() => { setMode('create'); setError(null); }}>
              <span className="cx-option-icon"><Plus size={18} /></span>
              <span className="cx-option-copy"><strong>Criar novo projeto</strong><small>Iniciar a partir de uma pasta vazia</small></span>
            </button>
          </div>
        </>
      )}

      {mode === 'remote-folder' && (
        <form className="cx-form" onSubmit={submitRemoteFolder} noValidate>
          <p className="cx-hint">O host precisa estar acessível sem senha (BatchMode). A Cactos valida o diretório com <code>test -d</code> antes de registrar o projeto.</p>
          <div className="cx-field">
            <label htmlFor="add-project-remote-path" className="cx-label">Caminho absoluto no host</label>
            <div className="cx-input-group">
              <input id="add-project-remote-path" className="cx-input cx-mono" value={fields.remotePath} onChange={(event) => set('remotePath')(event.target.value)} placeholder="/srv/meu-app" autoFocus spellCheck={false} />
              <Button disabled={busy || !remote} icon={<FolderOpen size={14} aria-hidden />} onClick={() => { setMode('remote-browser'); setError(null); }}>Procurar</Button>
            </div>
          </div>
          <Field label="Nome do projeto (opcional)" value={fields.name} onChange={set('name')} placeholder={fields.remotePath ? basename(fields.remotePath) : 'meu-app'} />
          <FormFooter busy={busy} submitLabel="Abrir projeto remoto" onCancel={() => onOpenChange(false)} />
        </form>
      )}

      {mode === 'remote-browser' && remote && (
        <RemoteFolderBrowser
          key={hostId}
          connectionId={hostId}
          initialPath={fields.remotePath}
          onBack={() => setMode('remote-folder')}
          onSelect={(path) => { setFields((current) => ({ ...current, remotePath: path })); setMode('remote-folder'); setError(null); }}
        />
      )}

      {mode === 'clone' && (
        <form className="cx-form" onSubmit={submitClone} noValidate>
          <Field label="URL do repositório" value={fields.url} onChange={(value) => setFields((current) => ({ ...current, url: value, name: current.name || '' }))} placeholder="https://github.com/org/repo.git" autoFocus mono />
          <Field label="Nome do projeto" value={fields.name} onChange={set('name')} placeholder={repoNameFromUrl(fields.url) || 'repo'} />
          {remote ? (
            <Field label="Destino absoluto no host" value={fields.remotePath} onChange={set('remotePath')} placeholder="/srv/repo" mono />
          ) : (
            <FolderField label="Clonar dentro de" value={fields.parent} onPick={() => void pickParent()} disabled={busy} />
          )}
          <p className="cx-hint">A Cactos valida a URL e não sobrescreve um destino existente. O clone roda no host escolhido; credenciais continuam sob controle do Git/SSH do sistema.</p>
          <FormFooter busy={busy} submitLabel="Clonar projeto" onCancel={() => onOpenChange(false)} />
        </form>
      )}

      {mode === 'create' && (
        <form className="cx-form" onSubmit={submitCreate} noValidate>
          <Field label="Nome do projeto" value={fields.name} onChange={set('name')} placeholder="meu-projeto" autoFocus />
          {remote ? (
            <p className="cx-hint" role="note">Criar projeto vazio em hosts SSH ainda não é suportado. Crie o diretório no host e use “Navegar pela pasta”.</p>
          ) : (
            <FolderField label="Criar dentro de" value={fields.parent} onPick={() => void pickParent()} disabled={busy} />
          )}
          <FormFooter busy={busy} disabled={remote} submitLabel="Criar projeto" onCancel={() => onOpenChange(false)} />
        </form>
      )}

      {error && <p role="alert" className="cx-form-error">{error}</p>}
    </Modal>
  );
}

function Field({ label, value, onChange, placeholder, autoFocus, mono }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; autoFocus?: boolean; mono?: boolean }) {
  return (
    <label className="cx-field">
      <span className="cx-label">{label}</span>
      <input className={`cx-input ${mono ? 'cx-mono' : ''}`} value={value} placeholder={placeholder} autoFocus={autoFocus} spellCheck={false} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function FolderField({ label, value, onPick, disabled }: { label: string; value: string; onPick: () => void; disabled?: boolean }) {
  return (
    <div className="cx-field">
      <span className="cx-label">{label}</span>
      <div className="cx-input-group">
        <input className="cx-input cx-mono" value={value} readOnly placeholder="Nenhuma pasta escolhida" aria-label={label} />
        <Button disabled={disabled} icon={<FolderOpen size={14} aria-hidden />} onClick={onPick}>Procurar</Button>
      </div>
    </div>
  );
}

function FormFooter({ busy, disabled, submitLabel, onCancel }: { busy: boolean; disabled?: boolean; submitLabel: string; onCancel: () => void }) {
  return (
    <div className="cx-modal-footer">
      <Button onClick={onCancel} disabled={busy}>Cancelar</Button>
      <Button type="submit" variant="primary" loading={busy} disabled={disabled}>{busy ? 'Aguarde…' : submitLabel}</Button>
    </div>
  );
}
