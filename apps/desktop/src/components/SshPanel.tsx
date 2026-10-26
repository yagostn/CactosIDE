import { useEffect, useState } from 'react';
import { askConfirm } from './shared/dialogs';
import { CheckCircle2, FolderOpen, Link2, Plus, RefreshCw, SquareTerminal, Trash2, WifiOff } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { createRemoteProject, deleteSshConnection, listSshConnections, runtimeErrorMessage, saveSshConnection, testSshConnection } from '../lib/runtime';

const emptyForm = { name: '', host: '', port: '22', username: '', identityFile: '', forwardAgent: false };

export function SshPanel({ onOpenTerminal, onProjectCreated }: { onOpenTerminal?: (connectionId: string) => void; onProjectCreated?: (project: Project) => void }) {
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [testing, setTesting] = useState<string | null>(null);
  const [remoteProject, setRemoteProject] = useState({ name: '', path: '' });
  const [creatingProject, setCreatingProject] = useState<string | null>(null);

  const refresh = async () => {
    try { setConnections(await listSshConnections()); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível carregar as conexões SSH.')); }
  };
  useEffect(() => { void refresh(); }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(''); setMessage('');
    try {
      await saveSshConnection({ name: form.name, host: form.host, port: Number(form.port), username: form.username, identityFile: form.identityFile || null, forwardAgent: form.forwardAgent });
      setForm(emptyForm); setMessage('Conexão salva sem copiar ou ler a chave privada.'); await refresh();
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível salvar a conexão SSH.')); }
  };

  const test = async (connection: SshConnection) => {
    setTesting(connection.id); setError(''); setMessage('');
    try { setMessage(await testSshConnection(connection.id)); } catch (caught) { setError(runtimeErrorMessage(caught, 'Falha no teste SSH não interativo.')); } finally { setTesting(null); }
  };

  const remove = async (connection: SshConnection) => {
    if (!(await askConfirm({ title: `Remover a conexão ${connection.name}?`, confirmLabel: 'Remover', destructive: true }))) return;
    try { await deleteSshConnection(connection.id); await refresh(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível remover a conexão.')); }
  };

  const createProject = async (event: React.FormEvent, connectionId: string) => {
    event.preventDefault();
    if (!remoteProject.name.trim() || !remoteProject.path.trim()) return;
    setCreatingProject(connectionId); setError(''); setMessage('');
    try {
      const project = await createRemoteProject(remoteProject.name.trim(), connectionId, remoteProject.path.trim());
      setRemoteProject({ name: '', path: '' });
      onProjectCreated?.(project);
      setMessage(`Projeto remoto “${project.name}” aberto.`);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível abrir o projeto remoto.'));
    } finally { setCreatingProject(null); }
  };

  return <section className="agents-panel">
    <div className="agents-toolbar"><span className="muted-text">Remote SSH · sem senha armazenada</span><button className="icon-button" onClick={() => void refresh()} title="Atualizar conexões" aria-label="Atualizar conexões"><RefreshCw size={14} /></button></div>
    {error && <p className="form-error agents-error">{error}</p>}
    {message && <p className="permission-help">{message}</p>}
    <form className="agent-prompt-form" onSubmit={(event) => void save(event)}>
      <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Nome da conexão" aria-label="Nome da conexão" required />
      <div className="ssh-form-grid"><input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} placeholder="Usuário" aria-label="Usuário SSH" required /><input value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} placeholder="Host" aria-label="Host SSH" required /><input value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })} placeholder="Porta" aria-label="Porta SSH" inputMode="numeric" required /></div>
      <input value={form.identityFile} onChange={(event) => setForm({ ...form, identityFile: event.target.value })} placeholder="Caminho absoluto da chave (opcional)" aria-label="Arquivo de identidade SSH" />
      <label className="permission-scope"><input type="checkbox" checked={form.forwardAgent} onChange={(event) => setForm({ ...form, forwardAgent: event.target.checked })} /> <span>Encaminhar SSH agent</span></label>
      <button className="primary-button"><Plus size={13} /> Salvar conexão</button>
    </form>
    {connections.length === 0 ? <div className="empty-panel"><Link2 size={22} /><p>Nenhuma conexão salva. O teste exige host conhecido e autenticação SSH não interativa.</p></div> : <div className="agent-sessions"><div className="section-label"><span>CONEXÕES SALVAS</span></div>{connections.map((connection) => <article className="agent-session ssh-connection-card" key={connection.id}><span className="status-dot amber" /><div><strong>{connection.name}</strong><span>{connection.username}@{connection.host}:{connection.port}</span><small>{connection.identityFile ? 'chave configurada' : 'SSH agent/configuração padrão'}</small></div><button className="icon-button" onClick={() => onOpenTerminal?.(connection.id)} disabled={!onOpenTerminal} title="Abrir terminal remoto" aria-label={`Abrir terminal de ${connection.name}`}><SquareTerminal size={13} /></button><button className="icon-button" onClick={() => void test(connection)} disabled={testing === connection.id} title="Testar conexão" aria-label={`Testar ${connection.name}`}>{testing === connection.id ? <RefreshCw size={13} className="spin" /> : <CheckCircle2 size={13} />}</button><button className="icon-button" onClick={() => void remove(connection)} title="Remover conexão" aria-label={`Remover ${connection.name}`}><Trash2 size={13} /></button><form className="ssh-remote-project-form" onSubmit={(event) => void createProject(event, connection.id)}><input value={remoteProject.name} onChange={(event) => setRemoteProject({ ...remoteProject, name: event.target.value })} placeholder="Nome do projeto" aria-label={`Nome do projeto em ${connection.name}`} required /><input value={remoteProject.path} onChange={(event) => setRemoteProject({ ...remoteProject, path: event.target.value })} placeholder="/srv/app" aria-label={`Diretório remoto em ${connection.name}`} required /><button className="secondary-button" disabled={creatingProject === connection.id}><FolderOpen size={13} /> Abrir projeto remoto</button></form></article>)}</div>}
    <p className="permission-help"><WifiOff size={13} /> O teste e os projetos remotos usam `BatchMode=yes`, `StrictHostKeyChecking=yes` e não abrem prompt de senha. A chave privada nunca é copiada para a IDE; o arquivo referenciado ou o SSH agent existente continua sob controle do sistema.</p>
  </section>;
}
