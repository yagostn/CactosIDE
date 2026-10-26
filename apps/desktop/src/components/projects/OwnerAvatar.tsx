import { useState } from 'react';
import { isGithubAvatarEnabled } from '../../lib/preferences-storage';

const failedOwners = new Set<string>();

function initialsOf(label: string): string {
  const parts = label.replace(/[^\p{L}\p{N}\s_-]/gu, '').split(/[\s_-]+/).filter(Boolean);
  return (parts[0]?.[0] ?? '?').toLocaleUpperCase() + (parts[1]?.[0]?.toLocaleLowerCase() ?? '');
}

/**
 * Avatar do owner (usuário ou organização) do remote GitHub. Só consulta a imagem pública
 * quando há owner conhecido e a preferência de privacidade permite; owners que falharam
 * não são consultados de novo na sessão. Sem owner, mostra iniciais do projeto.
 */
export function OwnerAvatar({
  owner,
  fallbackLabel,
  size = 18,
}: {
  owner: string | null;
  fallbackLabel: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(() => (owner ? failedOwners.has(owner) : false));
  const showImage = Boolean(owner) && !failed && isGithubAvatarEnabled();
  const style = { width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.46)) };
  if (showImage && owner) {
    return (
      <img
        className="cx-avatar"
        style={style}
        src={`https://avatars.githubusercontent.com/${encodeURIComponent(owner)}?size=${size * 2}`}
        alt=""
        aria-hidden
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          failedOwners.add(owner);
          setFailed(true);
        }}
      />
    );
  }
  return (
    <span className="cx-avatar cx-avatar--fallback" style={style} aria-hidden>
      {initialsOf(fallbackLabel)}
    </span>
  );
}
