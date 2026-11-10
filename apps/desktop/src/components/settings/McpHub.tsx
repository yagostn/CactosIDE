import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, FileDown, Loader2, Pencil, Play, Plus, RefreshCw, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { SshConnection } from '@cactos-ide/shared-types';
import { MAIN_AGENTS } from '../../lib/agent-catalog';
import { openAppLink } from '../../lib/app-links';
import {
  MCP_CATALOG, SYNC_CLIENTS, environmentLabel, mcpHubAgentSupport, mcpHubSessionPreview, mcpLogo, mcpHubBackups, mcpHubDelete, mcpHubImport, mcpHubList, mcpHubRestore, mcpHubSave,
  mcpHubScanClients, mcpHubSyncApply, mcpHubSyncPreview, mcpHubTest, originLabel,
  type AgentSupport, type BackupInfo, type CatalogEntry, type SessionPlan, type ClientScan, type ImportReport, type McpServer, type SyncPreview, type SyncReport,
} from '../../lib/mcp-hub';
import { isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { Modal } from '../shared/Modal';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { Badge, Switch } from '../ui/Controls';
import { McpServerDialog } from './McpServerDialog';

function McpLogo({ name, size = 32 }: { name: string; size?: number }) {
  const logo = mcpLogo(name);
  return <span className="pv-icon mcp-logo" style={{ width: size, height: size }} aria-hidden><img src={logo.src} alt="" width={size - 10} height={size - 10} /></span>;
}

type Props = { sshConnections: SshConnection[]; projectPath: string | null };

const entryKey = (entry: { client: string; name: string; scope: string; projectPath: string | null }) => `${entry.client}|${entry.scope}|${entry.projectPath ?? ''}|${entry.name}`;

/** Configurações → MCP Hub: catálogo, meus servidores, matriz MCP × agente × ambiente, importação e sincronização reversível. */
export function McpHub({ sshConnections, projectPath }: Props) {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<{ initial: McpServer | null; catalog: CatalogEntry | null } | null>(null);
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [scan, setScan] = useState<ClientScan[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [sync, setSync] = useState<{ client: string; label: string; preview: SyncPreview; report: SyncReport | null; applying: boolean } | null>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [support, setSupport] = useState<AgentSupport[]>([]);
  const [previewSandbox, setPreviewSandbox] = useState<'workspace-write' | 'read-only'>('workspace-write');
  const [previews, setPreviews] = useState<Record<string, SessionPlan>>({});
  const hosts = sshConnections.map((connection) => ({ id: connection.id, name: connection.name }));

  const refresh = useCallback(async () => {
    try {
      setServers(await mcpHubList());
      setBackups(isTauriRuntime ? await mcpHubBackups() : []);
      setSupport(await mcpHubAgentSupport().catch(() => []));
      setError('');
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar os servidores MCP.'));
      setServers((current) => current ?? []);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const save = async (server: McpServer, secrets: Record<string, string>) => {
    await mcpHubSave(server, secrets);
    setDialog(null);
    setNotice(`Servidor “${server.name}” salvo.`);
    await refresh();
  };
  const patch = async (server: McpServer, change: Partial<McpServer>) => {
    try { await mcpHubSave({ ...server, ...change }, {}); await refresh(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível salvar.')); }
  };
  const remove = async (server: McpServer) => {
    const ok = await askConfirm({ title: `Remover ${server.name}?`, description: 'Remove o cadastro e os segredos guardados no cofre. Configurações já gravadas no Claude/Codex não são alteradas (restaure um backup para reverter).', confirmLabel: 'Remover', destructive: true });
    if (!ok) return;
    try { await mcpHubDelete(server.id); await refresh(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível remover.')); }
  };
  const test = async (server: McpServer) => {
    setTesting((current) => ({ ...current, [server.id]: true }));
    setError('');
    try { await mcpHubTest(server.id); setExpanded(server.id); await refresh(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Falha ao testar.')); } finally { setTesting((current) => ({ ...current, [server.id]: false })); }
  };
  const toggleAgent = (server: McpServer, id: string) => void patch(server, { agents: server.agents.includes(id) ? server.agents.filter((agent) => agent !== id) : [...server.agents, id] });

  const readClients = async () => {
    setScanning(true);
    setImportReport(null);
    try {
      const result = await mcpHubScanClients();
      setScan(result);
      setPicked(new Set(result.flatMap((client) => client.entries.filter((entry) => !entry.alreadyInHub && ['stdio', 'http'].includes(entry.transport)).map(entryKey))));
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível ler as configurações dos clientes.')); } finally { setScanning(false); }
  };
  const importPicked = async () => {
    const selections = (scan ?? []).flatMap((client) => client.entries.filter((entry) => picked.has(entryKey(entry))).map((entry) => ({ client: entry.client, name: entry.name, scope: entry.scope, projectPath: entry.projectPath })));
    try {
      const report = await mcpHubImport(selections);
      await refresh();
      await readClients();
      setImportReport(report);
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Falha ao importar.')); }
  };

  const openSync = async (client: (typeof SYNC_CLIENTS)[number]) => {
    try {
      const preview = await mcpHubSyncPreview(client.id, (servers ?? []).map((server) => server.id));
      setSync({ client: client.id, label: client.label, preview, report: null, applying: false });
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível preparar a sincronização.')); }
  };
  const applySync = async () => {
    if (!sync) return;
    setSync({ ...sync, applying: true });
    try {
      const report = await mcpHubSyncApply(sync.client, (servers ?? []).map((server) => server.id));
      setSync({ ...sync, report, applying: false });
      await refresh();
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Falha ao sincronizar.')); setSync(null); }
  };
  const restore = async (backup: BackupInfo) => {
    const ok = await askConfirm({ title: 'Restaurar backup?', description: `O arquivo ${backup.path} voltará ao estado anterior à sincronização de ${new Date(backup.createdAt).toLocaleString('pt-BR')}. Alterações feitas nele depois disso serão perdidas.`, confirmLabel: 'Restaurar', destructive: true });
    if (!ok) return;
    try { await mcpHubRestore(backup.id); setNotice('Backup restaurado.'); await refresh(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Falha ao restaurar.')); }
  };

  const inHub = useMemo(() => new Set((servers ?? []).map((server) => server.origin).concat((servers ?? []).map((server) => `name:${server.name}`))), [servers]);
  const pickedCount = picked.size;
  const sessionAgents = (servers ?? []).length ? MAIN_AGENTS.filter((agent) => (servers ?? []).some((server) => server.agents.includes(agent.id))) : [];
  const supportOf = (id: string) => support.find((item) => item.agentId === id);
  const previewDelivery = async () => {
    const next: Record<string, SessionPlan> = {};
    for (const agent of sessionAgents) {
      try { next[agent.id] = await mcpHubSessionPreview({ agentId: agent.id, projectPath, sandbox: previewSandbox, delivery: 'process' }); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível pré-visualizar a entrega.')); }
    }
    setPreviews(next);
  };

  return (
    <div className="ag-center mcp-hub">
      <header className="ag-head">
        <div>
          <h2>MCP Hub</h2>
          <p>Cadastre servidores MCP uma vez e libere para os agentes. O MCP é separado do login do agente: autenticar o Claude ou o Codex não conecta nenhum servidor aqui.</p>
        </div>
        <Button variant="primary" onClick={() => setDialog({ initial: null, catalog: null })} disabled={!isTauriRuntime}><Plus size={13} aria-hidden /> Adicionar servidor</Button>
      </header>
      {!isTauriRuntime && <p className="ag-warn" role="status">O MCP Hub só funciona na janela desktop (acesso ao cofre do sistema e a processos).</p>}
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {notice && <p role="status" className="ag-muted">{notice}</p>}

      <section className="ag-section ed-first" aria-labelledby="mcp-mine">
        <h3 id="mcp-mine">Meus MCPs <span className="ag-count">{servers?.length ?? 0}</span></h3>
        {servers === null && <p className="ag-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Carregando…</p>}
        {servers?.length === 0 && <p className="ag-muted">Nenhum servidor ainda. Adicione do catálogo abaixo, importe do Claude/Codex ou cadastre um manualmente.</p>}
        <ul className="ag-list" aria-label="Meus MCPs">
          {(servers ?? []).map((server) => {
            const result = server.lastTest;
            const open = expanded === server.id;
            return (
              <li key={server.id} className="ag-row" data-enabled={server.enabled || undefined}>
                <div className="ag-row-main">
                  <McpLogo name={server.name} />
                  <div className="ag-row-copy">
                    <strong>{server.name} <Badge>{server.transport === 'http' ? 'HTTP' : 'stdio'}</Badge><Badge>{environmentLabel(server.environment, hosts)}</Badge>{server.scope === 'project' && <Badge title={server.projectPath ?? undefined}>Projeto</Badge>}{result ? <Badge tone={result.ok ? 'success' : 'danger'}>{result.ok ? `Teste OK · ${result.tools.length} ferramentas` : 'Teste falhou'}</Badge> : <Badge>Nunca testado</Badge>}</strong>
                    <span className="ag-muted"><code>{server.transport === 'http' ? server.url : [server.command, ...server.args].join(' ')}</code> · {originLabel(server.origin)}{server.secretKeys.length > 0 && ` · ${server.secretKeys.length} segredo(s) no cofre`}</span>
                  </div>
                  <div className="ag-row-actions">
                    <Button onClick={() => void test(server)} disabled={testing[server.id]}>{testing[server.id] ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Play size={12} aria-hidden />} Testar</Button>
                    <Button onClick={() => setDialog({ initial: server, catalog: null })} aria-label={`Editar ${server.name}`}><Pencil size={12} aria-hidden /> Editar</Button>
                    <Button onClick={() => void remove(server)} aria-label={`Remover ${server.name}`}><Trash2 size={12} aria-hidden /> Remover</Button>
                    <span className="ag-row-sep" aria-hidden />
                    <Switch checked={server.enabled} onChange={(enabled) => void patch(server, { enabled })} label={`${server.enabled ? 'Desativar' : 'Ativar'} ${server.name}`} />
                    <button type="button" className="ag-expand" aria-expanded={open} aria-label={`Detalhes de ${server.name}`} onClick={() => setExpanded(open ? null : server.id)}><ChevronDown size={15} aria-hidden data-open={open} /></button>
                  </div>
                </div>
                {open && (
                  <div className="ag-details">
                    <div className="mcp-matrix" role="group" aria-label={`Agentes autorizados em ${server.name}`}>
                      <span className="ag-muted">Agentes autorizados · {environmentLabel(server.environment, hosts)}</span>
                      <div className="mcp-agent-chips">
                        {MAIN_AGENTS.map((agent) => (
                          <button key={agent.id} type="button" className="ag-chip" aria-pressed={server.agents.includes(agent.id)} data-active={server.agents.includes(agent.id) || undefined} title={supportOf(agent.id) ? `Entrega por sessão: ${supportOf(agent.id)?.how}` : 'Sem entrega por sessão: configure o MCP no próprio agente'} onClick={() => toggleAgent(server, agent.id)}>{agent.name}{!supportOf(agent.id) && ' ·manual'}</button>
                        ))}
                      </div>
                    </div>
                    {result ? (
                      <div className="mcp-result" data-ok={result.ok || undefined}>
                        <p><strong>{result.ok ? 'Handshake concluído' : 'Falha no teste'}</strong> · {new Date(result.at).toLocaleString('pt-BR')} — {result.message}</p>
                        {result.serverName && <p className="ag-muted">Servidor: {result.serverName}{result.serverVersion ? ` ${result.serverVersion}` : ''} · protocolo {result.protocolVersion ?? '—'}{result.resources !== null ? ` · ${result.resources} recurso(s)` : ''}{result.prompts !== null ? ` · ${result.prompts} prompt(s)` : ''}</p>}
                        {result.tools.length > 0 && <ul className="mcp-tools" aria-label={`Ferramentas de ${server.name}`}>{result.tools.map((tool) => <li key={tool.name}><code>{tool.name}</code>{tool.description && <span className="ag-muted"> — {tool.description}</span>}</li>)}</ul>}
                        {result.log.length > 0 && <details><summary>Log sanitizado ({result.log.length})</summary><pre className="mcp-log">{result.log.join('\n')}</pre></details>}
                      </div>
                    ) : <p className="ag-muted">Ainda não testado. “Testar” faz o handshake MCP real e lista as ferramentas.{server.transport === 'stdio' && ' Servidores stdio são executados uma vez para o teste.'}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="mcp-catalog">
        <h3 id="mcp-catalog">Catálogo sugerido</h3>
        <p className="ag-muted">Endereços e comandos públicos dos projetos. A compatibilidade com a sua máquina só é confirmada ao <strong>Testar</strong> depois de adicionar.</p>
        <ul className="ag-list" aria-label="Catálogo de MCPs">
          {MCP_CATALOG.map((entry) => {
            const added = inHub.has(`catalog:${entry.id}`) || inHub.has(`name:${entry.name}`);
            return (
              <li key={entry.id} className="ag-row">
                <div className="ag-row-main">
                  <McpLogo name={entry.id} />
                  <div className="ag-row-copy">
                    <strong>{entry.name} <Badge>{entry.transport === 'http' ? 'HTTP' : 'stdio'}</Badge><Badge>{entry.accessLabel}</Badge>{added && <Badge tone="success">Adicionado</Badge>}</strong>
                    <span className="ag-muted">{entry.description}</span>
                    <span className="ag-muted">{entry.notes.join(' ')}</span>
                  </div>
                  <div className="ag-row-actions">
                    <Button onClick={() => void openAppLink(entry.docsUrl)}><ExternalLink size={12} aria-hidden /> Documentação</Button>
                    <Button onClick={() => setDialog({ initial: null, catalog: entry })} disabled={added || !isTauriRuntime} aria-label={`Adicionar ${entry.name} do catálogo`}><Plus size={12} aria-hidden /> Adicionar</Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="mcp-delivery">
        <h3 id="mcp-delivery">Entrega nas sessões dos agentes</h3>
        <p className="ag-muted">Ao abrir um agente (chat, aba de terminal ou painel do Canvas), a Cactos entrega por sessão os MCPs ativos, autorizados para ele, do projeto e do ambiente atuais — sem alterar a configuração global do agente. Em sessões somente leitura só vão os MCPs marcados como permitidos nelas. Em projetos SSH a entrega ainda não existe.</p>
        <div className="ag-actions">
          <label className="mcp-inline">Permissão da sessão
            <select aria-label="Permissão da sessão" value={previewSandbox} onChange={(event) => setPreviewSandbox(event.target.value as 'workspace-write' | 'read-only')}>
              <option value="workspace-write">Escrita no projeto</option>
              <option value="read-only">Somente leitura</option>
            </select>
          </label>
          <Button onClick={() => void previewDelivery()} disabled={sessionAgents.length === 0 || !isTauriRuntime}>Pré-visualizar entrega</Button>
        </div>
        {sessionAgents.length === 0 && <p className="ag-muted">Autorize ao menos um agente em um servidor para pré-visualizar.</p>}
        <ul className="ag-list" aria-label="Entrega por agente">
          {sessionAgents.map((agent) => {
            const plan = previews[agent.id];
            const how = supportOf(agent.id)?.how;
            return (
              <li key={agent.id} className="ag-row"><div className="ag-row-main">
                <div className="ag-row-copy">
                  <strong>{agent.name} {how ? <Badge tone="success">Entrega por sessão</Badge> : <Badge>Manual</Badge>}</strong>
                  <span className="ag-muted">{how ?? 'Sem mecanismo por sessão verificado nesta CLI: configure o MCP no próprio agente.'}</span>
                  {plan && (
                    <span className="mcp-plan">
                      {plan.injected.length > 0 ? <span>Recebe: <strong>{plan.injected.join(', ')}</strong></span> : <span className="ag-muted">Não recebe nenhum MCP.</span>}
                      {plan.skipped.map((item) => <span key={item.name} className="ag-warn">Bloqueado “{item.name}”: {item.reason}</span>)}
                      {plan.outOfScope.map((item) => <span key={item.name} className="ag-muted">Fora do escopo “{item.name}”: {item.reason}</span>)}
                    </span>
                  )}
                </div>
              </div></li>
            );
          })}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="mcp-import">
        <h3 id="mcp-import">Importar do Claude Code e do Codex</h3>
        <p className="ag-muted">Lê (sem alterar) <code>~/.claude.json</code> e <code>~/.codex/config.toml</code>. A prévia mostra só os nomes das variáveis; os valores vão direto ao cofre ao importar. O SSE legado não é importado.</p>
        <div className="ag-actions"><Button onClick={() => void readClients()} disabled={scanning || !isTauriRuntime}>{scanning ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <FileDown size={12} aria-hidden />} Ler configurações</Button></div>
        {scan?.map((client) => (
          <div key={client.client} className="mcp-scan" aria-label={`Configuração do ${client.client === 'claude' ? 'Claude Code' : 'Codex'}`}>
            <p className="ag-muted"><strong>{client.client === 'claude' ? 'Claude Code' : 'Codex'}</strong> · <code>{client.path}</code> · {client.error ? <span className="cx-form-error">{client.error}</span> : client.found ? `${client.entries.length} servidor(es)` : 'arquivo não encontrado'}</p>
            <ul className="ag-list">
              {client.entries.map((entry) => {
                const importable = ['stdio', 'http'].includes(entry.transport) && !entry.alreadyInHub;
                return (
                  <li key={entryKey(entry)} className="ag-row"><div className="ag-row-main">
                    <label className="mcp-pick"><input type="checkbox" aria-label={`Importar ${entry.name} (${client.client})`} disabled={!importable} checked={picked.has(entryKey(entry))} onChange={(event) => setPicked((current) => { const next = new Set(current); if (event.target.checked) next.add(entryKey(entry)); else next.delete(entryKey(entry)); return next; })} /></label>
                    <McpLogo name={entry.name} size={28} />
                    <div className="ag-row-copy">
                      <strong>{entry.name} <Badge>{entry.transport}</Badge>{entry.scope === 'project' && <Badge title={entry.projectPath ?? undefined}>Projeto</Badge>}{entry.alreadyInHub && <Badge tone="success">Já no Hub</Badge>}</strong>
                      <span className="ag-muted"><code>{entry.transport === 'http' ? entry.url : entry.command}</code>{[...entry.envKeys, ...entry.headerKeys].length > 0 && ` · segredos: ${[...entry.envKeys, ...entry.headerKeys].join(', ')} (ocultos)`}</span>
                      {entry.notes.map((note) => <span key={note} className="ag-warn">{note}</span>)}
                    </div>
                  </div></li>
                );
              })}
            </ul>
          </div>
        ))}
        {scan && <div className="ag-actions"><Button variant="primary" onClick={() => void importPicked()} disabled={pickedCount === 0}><Upload size={12} aria-hidden /> Importar {pickedCount} selecionado(s)</Button></div>}
        {importReport && (
          <div role="status" className="mcp-result" data-ok={importReport.imported.length > 0 || undefined}>
            <p><strong>{importReport.imported.length} importado(s)</strong>{importReport.imported.length > 0 && `: ${importReport.imported.join(', ')}`}</p>
            {importReport.skipped.map((item) => <p key={item.name} className="ag-muted">Ignorado “{item.name}”: {item.reason}</p>)}
          </div>
        )}
      </section>

      <section className="ag-section" aria-labelledby="mcp-sync">
        <h3 id="mcp-sync">Sincronizar com os clientes</h3>
        <p className="ag-muted">Grava os servidores ativos e autorizados no arquivo do cliente. Sempre mostramos a prévia, fazemos backup antes e você pode restaurar. Só o computador local é sincronizado.</p>
        <div className="ag-actions">
          {SYNC_CLIENTS.map((client) => <Button key={client.id} onClick={() => void openSync(client)} disabled={!servers?.length || !isTauriRuntime}><RefreshCw size={12} aria-hidden /> Sincronizar com {client.label}</Button>)}
        </div>
        {backups.length > 0 && (
          <ul className="ag-list" aria-label="Backups das configurações">
            {backups.slice(0, 8).map((backup) => (
              <li key={backup.id} className="ag-row"><div className="ag-row-main">
                <div className="ag-row-copy"><strong>{backup.client === 'claude' ? 'Claude Code' : 'Codex'} <span className="ag-muted">{new Date(backup.createdAt).toLocaleString('pt-BR')}</span></strong><span className="ag-muted"><code>{backup.path}</code>{!backup.existed && ' · o arquivo não existia (restaurar o remove)'}</span></div>
                <Button onClick={() => void restore(backup)} aria-label={`Restaurar backup de ${new Date(backup.createdAt).toLocaleString('pt-BR')}`}><RotateCcw size={12} aria-hidden /> Restaurar</Button>
              </div></li>
            ))}
          </ul>
        )}
      </section>

      <McpServerDialog open={Boolean(dialog)} initial={dialog?.initial ?? null} catalog={dialog?.catalog ?? null} sshConnections={sshConnections} projectPath={projectPath} onCancel={() => setDialog(null)} onSave={save} />

      <Modal open={Boolean(sync)} onOpenChange={(next) => !next && setSync(null)} title={`Sincronizar com ${sync?.label ?? ''}`} description={sync?.preview.path} width={600}>
        {sync && (
          <div className="mcp-sync-body">
            {sync.report ? (
              <div role="status" className="mcp-result" data-ok>
                <p><strong>Sincronizado.</strong> Backup criado: <code>{sync.report.backup.id}</code>. Reinicie o {sync.label} para ele carregar as mudanças.</p>
              </div>
            ) : (
              <>
                {sync.preview.add.length > 0 && <p><strong>Adicionar:</strong> {sync.preview.add.join(', ')}</p>}
                {sync.preview.update.length > 0 && <p><strong>Atualizar:</strong> {sync.preview.update.join(', ')}</p>}
                {sync.preview.add.length + sync.preview.update.length === 0 && <p className="ag-muted">Nada para sincronizar.</p>}
                {sync.preview.skipped.map((item) => <p key={item.name} className="ag-muted">Ignorado “{item.name}”: {item.reason}</p>)}
                {sync.preview.writesSecrets && <p className="ag-warn" role="alert">Atenção: valores secretos (tokens/chaves) serão gravados em texto no arquivo do {sync.label}, que é como esse cliente lê a configuração.</p>}
                <p className="ag-muted">{sync.preview.exists ? 'Um backup do arquivo atual é criado antes de qualquer escrita.' : 'O arquivo ainda não existe e será criado; restaurar o backup o remove.'} Se o {sync.label} estiver aberto, ele pode sobrescrever o arquivo; feche-o antes.</p>
              </>
            )}
            <div className="cx-modal-footer cx-modal-footer--split">
              <Button onClick={() => setSync(null)}>{sync.report ? 'Fechar' : 'Cancelar'}</Button>
              <span className="ds-spacer" />
              {!sync.report && <Button variant="primary" onClick={() => void applySync()} disabled={sync.applying || sync.preview.add.length + sync.preview.update.length === 0}>{sync.applying ? 'Gravando…' : 'Confirmar e sincronizar'}</Button>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
