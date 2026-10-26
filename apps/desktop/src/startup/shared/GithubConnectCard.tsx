import { CheckCircle2, CircleAlert, ExternalLink, Loader2, Settings2 } from 'lucide-react';
import { OwnerAvatar } from '../../components/projects/OwnerAvatar';
import { openAppLink } from '../../lib/app-links';
import { askConfirm } from '../../components/shared/dialogs';
import { ProviderIcon } from './ProviderIcon';
import { useGithubConnection } from './use-github-connection';

/** Estado real do GitHub com ações explícitas. Sem sessão Cactos não há como autorizar: o texto diz isso. */
export function GithubConnectCard({ session }: { session: boolean }) {
  const { state, connect, cancel, disconnect } = useGithubConnection(session);
  const retry = state.kind === 'denied' || state.kind === 'expired' || state.kind === 'failed';
  const confirmDisconnect = async (connectionId: string, login: string) => {
    if (await askConfirm({ title: `Desconectar @${login}?`, description: 'O Cactos deixa de acessar o GitHub com esta conta. Você pode reconectar quando quiser.', confirmLabel: 'Desconectar' })) await disconnect(connectionId);
  };
  return (
    <div className="fr-panel fr-account" aria-live="polite" data-github-state={state.kind}>
      {state.kind === 'connected' ? <OwnerAvatar owner={state.login} fallbackLabel={state.login} size={36} /> : <ProviderIcon kind="integration" id="github" size={36} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>{state.kind === 'connected' ? (state.name ?? state.login) : 'GitHub'}</strong>
        <div className="fr-muted">
          {!session && 'Entre na conta Cactos para autorizar o GitHub; sua escolha fica guardada.'}
          {session && state.kind === 'unknown' && 'Verificando…'}
          {session && state.kind === 'unconfigured' && 'Integração ainda não configurada neste ambiente (credenciais OAuth do GitHub ausentes no servidor). Nada foi conectado.'}
          {session && state.kind === 'disconnected' && 'Não conectado. A autorização abre o navegador e pede a sua confirmação.'}
          {state.kind === 'waiting' && 'Conectando… conclua a autorização no navegador.'}
          {state.kind === 'connected' && <><CheckCircle2 size={13} className="fr-ok" aria-hidden /> Conectado · @{state.login}</>}
          {state.kind === 'revoked' && <span role="alert"><CircleAlert size={13} className="fr-warn" aria-hidden /> A autorização de @{state.login} expirou ou foi revogada. Reconecte.</span>}
          {retry && <span role="alert"><CircleAlert size={13} className="fr-warn" aria-hidden /> {state.message}</span>}
        </div>
      </div>
      {session && state.kind === 'waiting' && <><Loader2 size={14} className="fr-spin" aria-hidden /><button type="button" className="fr-btn fr-btn--ghost" onClick={() => void cancel()}>Cancelar</button></>}
      {session && (state.kind === 'disconnected' || retry || state.kind === 'revoked') && <button type="button" className="fr-btn fr-btn--primary" onClick={() => void connect()}><ExternalLink size={13} aria-hidden /> {state.kind === 'disconnected' ? 'Conectar GitHub' : retry ? 'Tentar novamente' : 'Reconectar'}</button>}
      {session && state.kind === 'revoked' && <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void confirmDisconnect(state.connectionId, state.login)}>Desconectar</button>}
      {session && state.kind === 'connected' && (
        <>
          <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void openAppLink('https://github.com/settings/applications')}><Settings2 size={13} aria-hidden /> Gerenciar conta</button>
          <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void connect()}>Trocar conta</button>
          <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void confirmDisconnect(state.connectionId, state.login)}>Desconectar</button>
        </>
      )}
    </div>
  );
}
