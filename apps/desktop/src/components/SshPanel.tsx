import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, FolderOpen, KeyRound, Plus, RefreshCw, Server, SquareTerminal, Trash2, WifiOff } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { createRemoteProject, deleteSshConnection, listSshConfigHosts, listSshConnections, runtimeErrorMessage, saveSshConnection, testSshConnection, type SshConfigHost } from '../lib/runtime';
import { Modal } from './shared/Modal';
import { askConfirm } from './shared/dialogs';
import { RemoteFolderBrowser } from './projects/RemoteFolderBrowser';

const emptyForm = { name: '', host: '', port: '22', username: '', identityFile: '', forwardAgent: false };
type HostForm = typeof emptyForm;
type ConnectionStatus = 'testing' | 'verified' | 'failed';

export function SshPanel({ onOpenTerminal, onProjectCreated }: { onOpenTerminal?: (connectionId: string) => void; onProjectCreated?: (project: Project) => void }) {
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [form, setForm] = useState<HostForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [configHosts, setConfigHosts] = useState<SshConfigHost[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statuses, setStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [remoteProject, setRemoteProject] = useState({ name: '', path: '' });
  const [projectFor, setProjectFor] = useState<string | null>(null);
  const [browsingFor, setBrowsingFor] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState<string | null>(null);

  const refresh = async () => {
    try { setConnections(await listSshConnections()); setError(''); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível carregar os hosts SSH.')); }
  };
  useEffect(() => { void refresh(); }, []);

  const openForm = (connection?: SshConnection) => {
    setEditingId(connection?.id ?? null);
    setForm(connection ? { name: connection.name, host: connection.host, port: String(connection.port), username: connection.username, identityFile: connection.identityFile ?? '', forwardAgent: connection.forwardAgent !== 0 } : emptyForm);
    setError('');
    setFormOpen(true);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const saved = await saveSshConnection({ id: editingId, name: form.name.trim(), host: form.host.trim(), port: Number(form.port), username: form.username.trim(), identityFile: form.identityFile.trim() || null, forwardAgent: form.forwardAgent });
      setStatuses((current) => { const next = { ...current }; delete next[saved.id]; return next; });
      setFormOpen(false);
      setMessage(`Host “${saved.name}” salvo. Use Testar para verificar a conexão.`);
      await refresh();
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível salvar o host SSH.')); }
    finally { setSaving(false); }
  };

  const test = async (connection: SshConnection) => {
    setStatuses((current) => ({ ...current, [connection.id]: 'testing' }));
    setError(''); setMessage('');
    try {
      setMessage(await testSshConnection(connection.id));
      setStatuses((current) => ({ ...current, [connection.id]: 'verified' }));
    } catch (caught) {
      setError(runtimeErrorMessage(caught, `Não foi possível conectar ao host “${connection.name}”.`));
      setStatuses((current) => ({ ...current, [connection.id]: 'failed' }));
    }
  };

  const remove = async (connection: SshConnection) => {
    if (!(await askConfirm({ title: `Remover o host ${connection.name}?`, confirmLabel: 'Remover', destructive: true }))) return;
    try { await deleteSshConnection(connection.id); await refresh(); setMessage(`Host “${connection.name}” removido da IDE.`); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível remover o host.')); }
  };

  const openImport = async () => {
    setImportOpen(true); setLoadingConfig(true); setError('');
    try { setConfigHosts(await listSshConfigHosts()); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível ler ~/.ssh/config.')); setImportOpen(false); }
    finally { setLoadingConfig(false); }
  };

  const importHost = (host: SshConfigHost) => {
    const existing = connections.find((connection) => connection.host === host.alias);
    setEditingId(existing?.id ?? null);
    setForm({ name: existing?.name ?? host.alias, host: host.alias, port: String(host.port ?? 22), username: host.username ?? existing?.username ?? '', identityFile: existing?.identityFile ?? '', forwardAgent: existing?.forwardAgent !== undefined && existing.forwardAgent !== 0 });
    setError('');
    setImportOpen(false);
    setFormOpen(true);
  };

  const createProject = async (event: FormEvent, connectionId: string) => {
    event.preventDefault();
    if (!remoteProject.name.trim() || !remoteProject.path.trim()) return;
    setCreatingProject(connectionId); setError(''); setMessage('');
    try {
      const project = await createRemoteProject(remoteProject.name.trim(), connectionId, remoteProject.path.trim());
      setRemoteProject({ name: '', path: '' }); setProjectFor(null); setBrowsingFor(null);
      onProjectCreated?.(project);
      setMessage(`Projeto remoto “${project.name}” aberto.`);
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível abrir o projeto remoto.')); }
    finally { setCreatingProject(null); }
  };

  return <section className="cx-ssh">
    <div className="cx-ssh-intro">
      <p>Use máquinas existentes via SSH para arquivos, terminais, Git e projetos.</p>
      <div className="cx-ssh-toolbar">
        <button type="button" className="cx-button" onClick={() => void openImport()}><RefreshCw size={16} aria-hidden /> Importar de ~/.ssh/config</button>
        <button type="button" className="cx-button cx-button--primary" onClick={() => openForm()}><Plus size={16} aria-hidden /> Adicionar host</button>
        <button type="button" className="cx-icon-button cx-icon-button--md" onClick={() => void refresh()} aria-label="Atualizar conexões" title="Atualizar hosts"><RefreshCw size={16} aria-hidden /></button>
      </div>
    </div>

    {error && <p className="cx-ssh-feedback cx-ssh-feedback--error" role="alert">{error}</p>}
    {message && <p className="cx-ssh-feedback" role="status">{message}</p>}

    <div className="cx-ssh-list-head">{connections.length} host{connections.length === 1 ? '' : 's'} salvo{connections.length === 1 ? '' : 's'}</div>
    {connections.length === 0 ? (
      <div className="cx-ssh-empty"><Server size={22} aria-hidden /><strong>Nenhum host SSH adicionado</strong><p>Adicione uma conexão ou importe aliases do seu arquivo SSH local.</p></div>
    ) : (
      <div className="cx-ssh-list">
        <div className="cx-ssh-list-label">Adicionados na Cactos · {connections.length}</div>
        {connections.map((connection) => {
          const status = statuses[connection.id];
          return <article className="cx-ssh-host" key={connection.id}>
            <div className="cx-ssh-host-info"><Server size={17} aria-hidden /><div><strong>{connection.name}</strong><small>{connection.username}@{connection.host}:{connection.port} · {connection.identityFile ? 'chave configurada' : 'SSH agent/config'}</small></div></div>
            <span className="cx-ssh-status" data-status={status ?? 'idle'}>{status === 'testing' ? 'Testando…' : status === 'verified' ? 'Teste aprovado' : status === 'failed' ? 'Falhou' : 'Não testado'}</span>
            <div className="cx-ssh-host-actions">
              <button type="button" className="cx-button" onClick={() => void test(connection)} disabled={status === 'testing'} aria-label={`Testar ${connection.name}`}><CheckCircle2 size={14} aria-hidden /> Testar</button>
              <button type="button" className="cx-button" onClick={() => onOpenTerminal?.(connection.id)} disabled={!onOpenTerminal} aria-label={`Abrir terminal de ${connection.name}`}><SquareTerminal size={14} aria-hidden /> Terminal</button>
              <button type="button" className="cx-button" onClick={() => { const next = projectFor === connection.id ? null : connection.id; setProjectFor(next); setBrowsingFor(null); setRemoteProject({ name: '', path: '' }); }} aria-expanded={projectFor === connection.id} aria-label={`Abrir projeto em ${connection.name}`}><FolderOpen size={14} aria-hidden /> Projeto</button>
              <button type="button" className="cx-button" onClick={() => openForm(connection)} aria-label={`Editar ${connection.name}`}>Editar</button>
              <button type="button" className="cx-icon-button cx-icon-button--md" onClick={() => void remove(connection)} aria-label={`Remover ${connection.name}`} title="Remover host"><Trash2 size={15} aria-hidden /></button>
            </div>
            {projectFor === connection.id && !browsingFor && <form className="cx-ssh-project-form" onSubmit={(event) => void createProject(event, connection.id)}>
              <label>Nome do projeto<input className="cx-input" value={remoteProject.name} onChange={(event) => setRemoteProject({ ...remoteProject, name: event.target.value })} required /></label>
              <label>Diretório remoto<input className="cx-input" value={remoteProject.path} onChange={(event) => setRemoteProject({ ...remoteProject, path: event.target.value })} placeholder="/srv/app" required /></label>
              <button type="button" className="cx-button" onClick={() => setBrowsingFor(connection.id)}><FolderOpen size={14} aria-hidden /> Procurar</button>
              <button type="submit" className="cx-button cx-button--primary" disabled={creatingProject === connection.id}>Abrir projeto</button>
            </form>}
            {projectFor === connection.id && browsingFor === connection.id && <div className="cx-ssh-project-browser">
              <RemoteFolderBrowser connectionId={connection.id} initialPath={remoteProject.path} onBack={() => setBrowsingFor(null)} onSelect={(path) => { setRemoteProject((current) => ({ ...current, path, name: current.name || path.split('/').filter(Boolean).at(-1) || '' })); setBrowsingFor(null); }} />
            </div>}
          </article>;
        })}
      </div>
    )}
    <p className="cx-ssh-note"><WifiOff size={14} aria-hidden /> Testes e projetos remotos exigem chave de host já confiável e autenticação SSH sem senha. Se este for o primeiro acesso, confirme a fingerprint em um terminal do sistema antes de usar a IDE. A Cactos não copia sua chave privada.</p>

    <Modal open={formOpen} onOpenChange={setFormOpen} title={editingId ? 'Editar host SSH' : 'Adicionar host SSH'} description="Cadastre uma máquina que você acessa por SSH." width={600}>
      <form className="cx-ssh-form" onSubmit={(event) => void save(event)}>
        <div className="cx-ssh-fields">
          <label>Rótulo<input className="cx-input" autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Meu servidor" required /></label>
          <label>Host ou alias *<input className="cx-input" value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} placeholder="servidor.exemplo.com" required /></label>
          <label>Nome de usuário<input className="cx-input" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} placeholder="deploy" required /></label>
          <label>Porta<input className="cx-input" type="number" min={1} max={65535} value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })} required /></label>
          <label className="cx-ssh-full"><span><KeyRound size={15} aria-hidden /> Arquivo de identidade</span><input className="cx-input" value={form.identityFile} onChange={(event) => setForm({ ...form, identityFile: event.target.value })} placeholder="/Users/voce/.ssh/id_ed25519" /><small>Opcional. Use caminho absoluto; vazio utiliza o SSH agent ou sua configuração SSH.</small></label>
        </div>
        <label className="cx-ssh-forward"><input type="checkbox" checked={form.forwardAgent} onChange={(event) => setForm({ ...form, forwardAgent: event.target.checked })} /> Encaminhar SSH agent para este host</label>
        {error && <p className="cx-ssh-feedback cx-ssh-feedback--error" role="alert">{error}</p>}
        <div className="cx-modal-footer"><button type="button" className="cx-button" onClick={() => setFormOpen(false)}>Cancelar</button><button type="submit" className="cx-button cx-button--primary" disabled={saving}>{saving ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Adicionar host'}</button></div>
      </form>
    </Modal>

    <Modal open={importOpen} onOpenChange={setImportOpen} title="Importar hosts SSH" description="Aliases simples do ~/.ssh/config. Escolha um host para adicioná-lo à Cactos; o arquivo original não será alterado." width={560}>
      {loadingConfig ? <p className="cx-ssh-note">Lendo configuração SSH…</p> : configHosts.length === 0 ? <p className="cx-ssh-note">Nenhum alias explícito encontrado em ~/.ssh/config.</p> : <div className="cx-ssh-import-list">
        {configHosts.map((host) => <button type="button" key={host.alias} className="cx-ssh-import-row" onClick={() => importHost(host)}><Server size={16} aria-hidden /><span><strong>{host.alias}</strong><small>{host.username ? `${host.username}@` : ''}{host.host}:{host.port ?? 22}</small></span><Plus size={16} aria-hidden /></button>)}
      </div>}
      {error && <p className="cx-ssh-feedback cx-ssh-feedback--error" role="alert">{error}</p>}
      <p className="cx-ssh-note">Hosts com padrões (*, ?) e diretivas Include não são importados. Suas chaves privadas permanecem no sistema.</p>
    </Modal>
  </section>;
}
