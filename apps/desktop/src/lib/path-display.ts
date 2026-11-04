/** Raiz de usuário reconhecida em macOS, Linux e Windows; vira `~` na exibição. */
const HOME_PREFIX = /^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)(?=[\\/]|$)/;

/**
 * Caminho curto para listas: a pasta do usuário vira `~` e caminhos longos perdem o MEIO (começo e fim ficam legíveis).
 * Só para exibição; o valor original continua sendo o usado para abrir o projeto.
 */
export function abbreviatePath(path: string, max = 56): string {
  const text = path.replace(HOME_PREFIX, '~');
  if (text.length <= max) return text;
  const sep = text.includes('\\') && !text.includes('/') ? '\\' : '/';
  const parts = text.split(/[\\/]/).filter((part) => part.length > 0);
  if (parts.length <= 3) return `${text.slice(0, Math.max(8, max - 12))}…${text.slice(-10)}`;
  const head = text.startsWith('/') ? `${sep}${parts[0]}` : parts[0];
  const tail = parts.slice(-2).join(sep);
  const short = `${head}${sep}…${sep}${tail}`;
  return short.length <= max ? short : `${head}${sep}…${sep}${parts[parts.length - 1]}`.slice(-max);
}

/** "SSH · servidor/pasta" a partir de `ssh://servidor/pasta`. */
export const sshLabel = (path: string): string => path.replace(/^ssh:\/\//, '');
