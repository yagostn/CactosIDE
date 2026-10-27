import { useContext, useEffect, useState } from 'react';
import { ExternalLink, Loader2, LogOut, Play, RefreshCw } from 'lucide-react';
import { MAIN_AGENTS } from '../../lib/agent-catalog';
import { openAppLink } from '../../lib/app-links';
import { cactosAuthConfigured, logoutCactos } from '../../lib/auth-client';
import { checkAgentAuth, githubAuthStatus, isTauriRuntime, probeExecutable, type AgentAuthState, type GitHubAuthStatus } from '../../lib/runtime';
import { GithubConnectCard } from '../../startup/shared/GithubConnectCard';
import { ProviderIcon } from '../../startup/shared/ProviderIcon';
import { BrandMark } from '../../startup/shared/BrandMark';
import { CactosAuthContext } from '../AuthGate';
import { Badge } from '../ui/Controls';
import { useHostAgents } from './use-host-agents';

type Props = {
  projectPath: string | null;
  onRunAgentLogin?: (agent: { id: string; name: string; path: string; args: readonly string[] }) => void;
  onOpenAgent?: (agent: { id: string; name: string; path: string }) => void;
};

type AuthView = AgentAuthState | 'checking' | undefined;

/** Configurações → Contas de provedores: cada login com o logo do provedor, estado real e Conectar/Reconectar. */
export function AccountsCenter({ projectPath, onRunAgentLogin, onOpenAgent }: Props) {
  const user = useContext(CactosAuthContext);
  const { agents, loading, refresh } = useHostAgents('local');
  const [gh, setGh] = useState<{ status: GitHubAuthStatus | null; path: string | null; loading: boolean }>({ status: null, path: null, loading: true });
  const [auth, setAuth] = useState<Record<string, AuthView>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setGh({ status: null, path: null, loading: true });
    const load = async () => {
      const path = isTauriRuntime ? (await probeExecutable('gh').catch(() => null))?.path ?? null : null;
      const status = projectPath ? await githubAuthStatus(projectPath).catch(() => null) : null;
      if (!cancelled) setGh({ status, path, loading: false });
    };
    void load();
    return () => { cancelled = true; };
  }, [projectPath]);

  const verify = async (id: string) => {
    setAuth((previous) => ({ ...previous, [id]: 'checking' }));
    const state = await checkAgentAuth(id).catch((): AgentAuthState => 'not-confirmed');
    setAuth((previous) => ({ ...previous, [id]: state }));
  };
  const verifiable = MAIN_AGENTS.filter((agent) => agent.statusArgs && agents[agent.id]?.state === 'installed');
  const verifyAll = () => verifiable.forEach((agent) => void verify(agent.id));

  const relogin = async () => {
    setBusy(true);
    try { await logoutCactos(); } finally { window.location.reload(); }
  };

  const installedAgents = MAIN_AGENTS.filter((agent) => agents[agent.id]?.state === 'installed');
  const ghInstalled = Boolean(gh.path) || Boolean(gh.status?.installed);
  const ghConnected = Boolean(gh.status?.authenticated);

  return (
    <div className="ag-center">
      <header className="ag-head">
        <div>
          <h2>Contas e logins</h2>
          <p>Conecte as contas usadas pela IDE e pelos agentes. A Cactos nunca guarda senhas nem tokens dos agentes: o login é feito pela própria ferramenta.</p>
        </div>
        <button type="button" className="settings-reset-button" onClick={() => { refresh(); verifyAll(); }} disabled={loading}>
          {loading ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />} Atualizar
        </button>
      </header>

      <section className="ag-section ed-first" aria-labelledby="ac-cactos">
        <h3 id="ac-cactos">Conta Cactos</h3>
        <ul className="ag-list" aria-label="Conta Cactos">
          <li className="ag-row">
            <div className="ag-row-main">
              <span className="pv-icon" style={{ width: 34, height: 34 }} aria-hidden><BrandMark size={22} /></span>
              <div className="ag-row-copy">
                <strong>Cactos {user ? <Badge tone="success">Conectado</Badge> : cactosAuthConfigured ? <Badge tone="warning">Desconectado</Badge> : <Badge>Modo local</Badge>}</strong>
                <span className="ag-muted">{user ? `${user.name} · ${user.email}${user.emailVerified ? '' : ' (e-mail não verificado)'}` : cactosAuthConfigured ? 'Nenhuma sessão ativa.' : 'A IDE roda sem login Cactos neste build.'}</span>
              </div>
              {user && (
                <>
                  <button type="button" className="settings-reset-button" disabled={busy} onClick={() => void relogin()}><RefreshCw size={12} aria-hidden /> Reconectar</button>
                  <button type="button" className="settings-reset-button" disabled={busy} onClick={() => { setBusy(true); void logoutCactos().finally(() => window.location.reload()); }}><LogOut size={12} aria-hidden /> Sair</button>
                </>
              )}
              {!user && cactosAuthConfigured && <button type="button" className="settings-reset-button" onClick={() => window.location.reload()}>Conectar</button>}
            </div>
          </li>
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="ac-github">
        <h3 id="ac-github">GitHub</h3>
        <ul className="ag-list" aria-label="Contas do GitHub">
          <li className="ag-row">
            <div className="ag-row-main">
              <ProviderIcon kind="integration" id="github" size={34} />
              <div className="ag-row-copy">
                <strong>GitHub CLI (gh) {gh.loading ? <Badge>Verificando…</Badge> : ghConnected ? <Badge tone="success">Conectado</Badge> : ghInstalled ? <Badge tone="warning">Sem login</Badge> : <Badge>Não instalado</Badge>}</strong>
                <span className="ag-muted">{gh.loading ? 'Verificando…' : !projectPath && !ghConnected ? 'Abra um projeto para verificar o login.' : ghConnected ? `Autenticado${gh.status?.user ? ` como ${gh.status.user}` : ''}. Usado para PRs e comandos do Git.` : ghInstalled ? 'Instalado, mas sem login.' : 'Instale o GitHub CLI para criar PRs pela IDE.'}</span>
              </div>
              {ghInstalled && gh.path && onRunAgentLogin && <button type="button" className="settings-reset-button" onClick={() => onRunAgentLogin({ id: 'gh', name: 'GitHub CLI', path: gh.path!, args: ['auth', 'login'] })}><RefreshCw size={12} aria-hidden /> {ghConnected ? 'Reconectar' : 'Conectar'}</button>}
              {!ghInstalled && !gh.loading && <button type="button" className="settings-reset-button" onClick={() => void openAppLink('https://cli.github.com')}><ExternalLink size={12} aria-hidden /> Ver instruções</button>}
            </div>
          </li>
        </ul>
        <GithubConnectCard session={user !== null} />
      </section>

      <section className="ag-section" aria-labelledby="ac-agents">
        <h3 id="ac-agents">Agentes de IA <span className="ag-count">{installedAgents.length}</span></h3>
        <p className="ag-muted">O login abre o fluxo oficial de cada agente num terminal (e o navegador, quando ele pedir). “Verificar” só consulta o comando de status do agente.</p>
        {installedAgents.length === 0 && <p className="ag-muted">{loading ? 'Detectando agentes…' : 'Nenhum agente instalado foi encontrado. Veja a seção Agentes.'}</p>}
        <ul className="ag-list" aria-label="Logins dos agentes">
          {installedAgents.map((agent) => {
            const state = auth[agent.id];
            const path = agents[agent.id]?.path ?? null;
            return (
              <li key={agent.id} className="ag-row">
                <div className="ag-row-main">
                  <ProviderIcon kind="agent" id={agent.id} size={34} />
                  <div className="ag-row-copy">
                    <strong>{agent.name} <span className="ag-vendor">{agent.vendor}</span>{state === 'checking' ? <Badge>Verificando…</Badge> : state === 'authenticated' ? <Badge tone="success">Conectado</Badge> : state === 'not-confirmed' ? <Badge tone="warning">Login não confirmado</Badge> : <Badge>Não verificado</Badge>}</strong>
                    <span className="ag-muted">{agent.statusArgs ? (state === 'authenticated' ? 'Login confirmado pelo comando oficial do agente.' : state === 'not-confirmed' ? 'O agente não confirmou um login ativo. Conecte para continuar.' : 'Clique em Verificar para consultar o estado do login.') : 'Este agente faz o login dentro dele, na primeira execução.'}</span>
                  </div>
                  {agent.statusArgs && <button type="button" className="settings-reset-button" disabled={state === 'checking'} onClick={() => void verify(agent.id)}>Verificar</button>}
                  {agent.loginArgs && path && onRunAgentLogin && <button type="button" className="settings-reset-button" onClick={() => onRunAgentLogin({ id: agent.id, name: agent.name, path, args: agent.loginArgs! })}><RefreshCw size={12} aria-hidden /> {state === 'authenticated' ? 'Reconectar' : 'Conectar'}</button>}
                  {!agent.loginArgs && path && onOpenAgent && <button type="button" className="settings-reset-button" onClick={() => onOpenAgent({ id: agent.id, name: agent.name, path })}><Play size={12} aria-hidden /> Abrir para conectar</button>}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
