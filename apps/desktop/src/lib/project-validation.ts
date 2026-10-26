const GIT_URL_PATTERNS = [
  /^https?:\/\/[^\s/@]+(?::\d+)?\/[^\s]+$/i,
  /^ssh:\/\/(?:[^\s@/]+@)?[^\s/]+(?::\d+)?\/[^\s]+$/i,
  /^[\w.-]+@[\w.-]+:[^\s]+$/,
];

export function validateGitUrl(value: string): string | null {
  const url = value.trim();
  if (!url) return 'Informe a URL do repositório.';
  if (url.startsWith('-')) return 'A URL não pode começar com “-”.';
  if (!GIT_URL_PATTERNS.some((pattern) => pattern.test(url)))
    return 'Use uma URL https://, ssh:// ou git@host:org/repo.';
  return null;
}

export function validateProjectName(value: string): string | null {
  const name = value.trim();
  if (!name) return 'Informe um nome.';
  if (name.length > 160) return 'O nome pode ter no máximo 160 caracteres.';
  if (/[\\/\0\n\r]/.test(name) || name === '.' || name === '..') return 'O nome não pode conter barras ou ser “.”/“..”.';
  return null;
}

export function validateAbsolutePath(value: string, kind: 'local' | 'remote'): string | null {
  const path = value.trim();
  if (!path) return 'Informe o caminho.';
  if (/[\0\n\r]/.test(path)) return 'O caminho contém caracteres inválidos.';
  const absolute = path.startsWith('/') || (kind === 'local' && (/^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('~')));
  return absolute ? null : 'Use um caminho absoluto.';
}

export function joinPath(parent: string, name: string): string {
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
  return `${parent.replace(/[\\/]+$/, '')}${separator}${name.trim()}`;
}

export function repoNameFromUrl(url: string): string {
  const last = url.trim().replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/i, '');
}
