import { useContext, useState } from 'react';
import { CactosAuthContext } from '../AuthGate';

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? '')
    .join('');
}

/**
 * Avatar + nome da conta Cactos autenticada. A foto só aparece quando a API da conta
 * fornecer `avatarUrl` https; caso contrário (ou se falhar) usa as iniciais.
 */
export function AccountBadge() {
  const user = useContext(CactosAuthContext);
  const [imageFailed, setImageFailed] = useState(false);
  const name = user?.name?.trim() || 'Conta local';
  const photo = user?.avatarUrl && /^https:\/\//.test(user.avatarUrl) && !imageFailed ? user.avatarUrl : null;
  return (
    <div className="cx-account" title={user?.email ?? 'Conta local (sem login Cactos)'}>
      {photo ? (
        <img className="cx-avatar" style={{ width: 22, height: 22 }} src={photo} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} />
      ) : (
        <span className="cx-avatar cx-avatar--fallback" style={{ width: 22, height: 22, fontSize: 10 }} aria-hidden>
          {initialsOf(name)}
        </span>
      )}
      <span className="cx-account-copy">
        <strong className="cx-truncate">{name}</strong>
        <small className="cx-truncate">{user ? 'Conectado' : 'Somente local'}</small>
      </span>
    </div>
  );
}
