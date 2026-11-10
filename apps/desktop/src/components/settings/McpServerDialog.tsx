import { useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import type { SshConnection } from '@cactos-ide/shared-types';
import { MAIN_AGENTS } from '../../lib/agent-catalog';
import { SYNC_AGENT_IDS, validateMcpForm, type CatalogEntry, type McpServer, type McpTransport } from '../../lib/mcp-hub';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import { Badge, Switch } from '../ui/Controls';
import { Input, Select, Textarea } from '../ui/Inputs';

type Row = { key: string; value: string; secret: boolean; stored: boolean; required: boolean; hint?: string };

type Props = {
  open: boolean;
  initial: McpServer | null;
  catalog: CatalogEntry | null;
  sshConnections: SshConnection[];
  projectPath: string | null;
  onCancel: () => void;
  onSave: (server: McpServer, secrets: Record<string, string>) => Promise<void> | void;
};

export function McpServerDialog({ open, initial, catalog, sshConnections, projectPath, onCancel, onSave }: Props) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title={initial ? 'Editar servidor MCP' : catalog ? `Adicionar ${catalog.name}` : 'Adicionar servidor MCP'} description="Cadastre uma vez e libere para os agentes que você escolher. Segredos ficam no cofre do sistema." width={640}>
      {open && <Form key={initial?.id ?? catalog?.id ?? 'novo'} initial={initial} catalog={catalog} sshConnections={sshConnections} projectPath={projectPath} onCancel={onCancel} onSave={onSave} />}
    </Modal>
  );
}

function initialRows(initial: McpServer | null, catalog: CatalogEntry | null): Row[] {
  if (initial) {
    const plain = Object.entries(initial.transport === 'http' ? initial.headers : initial.env).map(([key, value]) => ({ key, value, secret: false, stored: false, required: true }));
    return [...plain, ...initial.secretKeys.map((key) => ({ key, value: '', secret: true, stored: true, required: true }))];
  }
  return (catalog?.requires ?? []).map((item) => ({ key: item.key, value: '', secret: true, stored: false, required: !item.optional, hint: item.hint }));
}

function Form({ initial, catalog, sshConnections, projectPath, onCancel, onSave }: Omit<Props, 'open'>) {
  const [name, setName] = useState(initial?.name ?? catalog?.name ?? '');
  const [transport, setTransport] = useState<McpTransport>(initial?.transport ?? catalog?.transport ?? 'stdio');
  const [command, setCommand] = useState(initial?.command ?? catalog?.command ?? '');
  const [args, setArgs] = useState((initial?.args ?? catalog?.args ?? []).join('\n'));
  const [url, setUrl] = useState(initial?.url ?? catalog?.url ?? '');
  const [rows, setRows] = useState<Row[]>(() => initialRows(initial, catalog));
  const [scope, setScope] = useState<'global' | 'project'>(initial?.scope ?? 'global');
  const [environment, setEnvironment] = useState(initial?.environment ?? 'local');
  const [agents, setAgents] = useState<string[]>(initial?.agents ?? []);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [allowReadOnly, setAllowReadOnly] = useState(initial?.allowReadOnly ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const problems = validateMcpForm({ name, transport, command, url, keys: rows.map((row) => row.key.trim()) });
  const projectScope = scope === 'project' ? (initial?.projectPath ?? projectPath) : null;
  if (scope === 'project' && !projectScope) problems.push('Abra um projeto para usar o escopo de projeto.');
  const keyLabel = transport === 'http' ? 'Cabeçalho' : 'Variável';

  const setRow = (index: number, patch: Partial<Row>) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const toggleAgent = (id: string) => setAgents((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (problems.length) return;
    const filled = rows.filter((row) => row.key.trim());
    const secrets: Record<string, string> = {};
    const plain: Record<string, string> = {};
    const secretKeys: string[] = [];
    for (const row of filled) {
      const key = row.key.trim();
      if (row.secret) {
        if (row.value) { secretKeys.push(key); secrets[key] = row.value; }
        else if (row.stored) secretKeys.push(key);
        else if (row.required) { setError(`Informe o valor de ${key} ou desmarque “Secreto”.`); return; }
      } else plain[key] = row.value;
    }
    const server: McpServer = {
      id: initial?.id ?? '', name: name.trim(), transport,
      command: transport === 'stdio' ? command.trim() : null,
      args: transport === 'stdio' ? args.split('\n').map((line) => line.trim()).filter(Boolean) : [],
      env: transport === 'stdio' ? plain : {}, url: transport === 'http' ? url.trim() : null, headers: transport === 'http' ? plain : {},
      secretKeys, scope, projectPath: projectScope, environment, agents, enabled, allowReadOnly,
      origin: initial?.origin ?? (catalog ? `catalog:${catalog.id}` : 'manual'), lastTest: initial?.lastTest ?? null,
    };
    setBusy(true);
    setError('');
    try { await onSave(server, secrets); } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); } finally { setBusy(false); }
  };

  return (
    <form className="mcp-form" onSubmit={(event) => void submit(event)} aria-label="Servidor MCP">
      {catalog && catalog.notes.map((note) => <p key={note} className="ag-muted">ℹ {note}</p>)}
      <div className="mcp-grid">
        <label className="ag-field">Nome<Input aria-label="Nome" value={name} onChange={(event) => setName(event.target.value)} placeholder="github" spellCheck={false} /></label>
        <label className="ag-field">Transporte
          <Select aria-label="Transporte" value={transport} onChange={(event) => setTransport(event.target.value as McpTransport)}>
            <option value="stdio">stdio (comando local)</option>
            <option value="http">Streamable HTTP (URL)</option>
          </Select>
        </label>
      </div>
      {transport === 'stdio' ? (
        <>
          <label className="ag-field">Comando<Input aria-label="Comando" value={command ?? ''} onChange={(event) => setCommand(event.target.value)} placeholder="npx" spellCheck={false} /></label>
          <label className="ag-field">Argumentos (um por linha)<Textarea aria-label="Argumentos" rows={3} value={args} onChange={(event) => setArgs(event.target.value)} placeholder={'-y\n@scope/pacote-mcp'} spellCheck={false} /></label>
        </>
      ) : (
        <label className="ag-field">URL do servidor<Input aria-label="URL" value={url ?? ''} onChange={(event) => setUrl(event.target.value)} placeholder="https://mcp.exemplo.com/mcp" spellCheck={false} /></label>
      )}

      <fieldset className="mcp-rows">
        <legend>{transport === 'http' ? 'Cabeçalhos' : 'Variáveis de ambiente'}</legend>
        {rows.length === 0 && <p className="ag-muted">Nenhum. Adicione tokens ou chaves aqui; valores secretos vão para o cofre do sistema.</p>}
        {rows.map((row, index) => (
          <div key={index} className="mcp-row">
            <Input aria-label={`${keyLabel} ${index + 1}`} value={row.key} onChange={(event) => setRow(index, { key: event.target.value })} placeholder={transport === 'http' ? 'Authorization' : 'API_KEY'} spellCheck={false} />
            <Input aria-label={`Valor de ${row.key || keyLabel.toLowerCase()} ${index + 1}`} type={row.secret ? 'password' : 'text'} value={row.value} onChange={(event) => setRow(index, { value: event.target.value })} placeholder={row.stored ? '•••• guardado no cofre (vazio = manter)' : row.hint ?? 'valor'} title={row.hint} autoComplete="off" spellCheck={false} />
            <label className="mcp-secret" title="Secreto: o valor é guardado no cofre do sistema e nunca volta para a tela"><input type="checkbox" checked={row.secret} onChange={(event) => setRow(index, { secret: event.target.checked, stored: event.target.checked ? row.stored : false })} /><Lock size={12} aria-hidden /> Secreto</label>
            <button type="button" className="ag-expand" aria-label={`Remover ${row.key || 'linha'} ${index + 1}`} onClick={() => setRows((current) => current.filter((_, i) => i !== index))}><Trash2 size={13} aria-hidden /></button>
          </div>
        ))}
        <Button type="button" onClick={() => setRows((current) => [...current, { key: '', value: '', secret: true, stored: false, required: true }])}><Plus size={12} aria-hidden /> Adicionar {transport === 'http' ? 'cabeçalho' : 'variável'}</Button>
      </fieldset>

      <div className="mcp-grid">
        <label className="ag-field">Escopo
          <Select aria-label="Escopo" value={scope} onChange={(event) => setScope(event.target.value as 'global' | 'project')}>
            <option value="global">Global (todos os projetos)</option>
            <option value="project" disabled={!projectPath && !initial?.projectPath}>Só o projeto atual</option>
          </Select>
        </label>
        <label className="ag-field">Ambiente
          <Select aria-label="Ambiente" value={environment} onChange={(event) => setEnvironment(event.target.value)}>
            <option value="local">Computador local</option>
            {sshConnections.map((connection) => <option key={connection.id} value={`ssh:${connection.id}`}>SSH · {connection.name}</option>)}
          </Select>
        </label>
      </div>
      {environment !== 'local' && <p className="ag-muted">Servidores de hosts SSH são cadastrados e ficam separados dos locais, mas teste e sincronização só existem para o computador local.</p>}

      <fieldset className="mcp-agents">
        <legend>Agentes autorizados</legend>
        <div className="mcp-agent-chips">
          {MAIN_AGENTS.map((agent) => (
            <button key={agent.id} type="button" className="ag-chip" aria-pressed={agents.includes(agent.id)} data-active={agents.includes(agent.id) || undefined} onClick={() => toggleAgent(agent.id)}>{agent.name}</button>
          ))}
        </div>
        <small className="ag-muted">A sincronização automática existe para {SYNC_AGENT_IDS.join(' e ')}. Os demais agentes ficam registrados na matriz, mas você precisa configurá-los no próprio agente.</small>
      </fieldset>

      <div className="mcp-enabled"><Switch checked={enabled} onChange={setEnabled} label="Ativado" /> <span>{enabled ? 'Ativado' : 'Desativado'}</span> {initial && <Badge>{initial.id}</Badge>}</div>
      <div className="mcp-enabled"><Switch checked={allowReadOnly} onChange={setAllowReadOnly} label="Permitir em sessões somente leitura" /> <span>Permitir em sessões somente leitura</span></div>
      <small className="ag-muted">Por padrão, sessões de agente em modo somente leitura NÃO recebem este MCP, porque as ferramentas dele podem escrever fora do projeto. Ative só se o servidor for seguro nesse modo.</small>
      {problems.length > 0 && name + (command ?? '') + url !== '' && <ul className="ag-problems" role="alert">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      <div className="cx-modal-footer cx-modal-footer--split">
        <Button type="button" onClick={onCancel}>Cancelar</Button>
        <span className="ds-spacer" />
        <Button variant="primary" type="submit" disabled={problems.length > 0 || busy}>{busy ? 'Salvando…' : initial ? 'Salvar alterações' : 'Adicionar servidor'}</Button>
      </div>
    </form>
  );
}
