export type GitHubRemote = { owner: string; repo: string };

/** Extrai owner/repo de remotes GitHub (https, ssh e scp-like). Retorna null para outros hosts. */
export function parseGitHubRemote(url: string | null | undefined): GitHubRemote | null {
  if (!url) return null;
  const trimmed = url.trim();
  const match =
    trimmed.match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i) ??
    null;
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}
