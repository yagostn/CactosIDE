import type { GitBranch, GitHubPullRequest } from '@cactos-ide/shared-types';
import { basename } from './agent-meta';

export function slugifyBranch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9/_.-]+/g, '-')
    .replace(/-*\/-*/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/-{2,}/g, '-')
    .replace(/^[-./]+|[-./]+$/g, '');
}

/** Regras do git check-ref-format que importam aqui (o backend ainda valida de novo). */
export function validateBranchName(name: string): string | null {
  const branch = name.trim();
  if (!branch) return 'Informe um nome de branch.';
  if (branch.startsWith('-')) return 'A branch não pode começar com “-”.';
  const hasControlCharacter = Array.from(branch).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
  const hasGitSpecialCharacter = ['~', '^', ':', '?', '*', '[', '\\'].some((character) =>
    branch.includes(character),
  );
  if (/\s/.test(branch) || hasControlCharacter || hasGitSpecialCharacter)
    return 'A branch contém caracteres inválidos.';
  if (branch.includes('..') || branch.includes('@{') || branch === '@') return 'A branch contém uma sequência inválida.';
  if (branch.endsWith('/') || branch.endsWith('.') || branch.endsWith('.lock') || branch.startsWith('/'))
    return 'A branch termina ou começa de forma inválida.';
  return null;
}

/** Nome da pasta irmã do projeto onde o worktree será criado (relativo: o backend resolve ao lado do projeto). */
export function defaultWorktreeFolder(projectPath: string, branch: string): string {
  return `${basename(projectPath)}-${branch.replace(/\//g, '-')}`;
}

export function resolveWorktreePath(projectPath: string, folderOrPath: string): string {
  const value = folderOrPath.trim();
  if (value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value)) return value;
  const parent = projectPath.replace(/[\\/]+$/, '').split(/[\\/]/).slice(0, -1).join('/');
  return `${parent || ''}/${value}`;
}

export type SmartTarget =
  | { kind: 'pr'; pr: GitHubPullRequest; branch: string }
  | { kind: 'branch'; branch: string }
  | { kind: 'name'; branch: string }
  | { kind: 'error'; message: string };

export function resolveSmartInput(
  input: string,
  branches: GitBranch[],
  pullRequests: GitHubPullRequest[] | null,
): SmartTarget | null {
  const value = input.trim();
  if (!value) return null;
  const prNumber = value.match(/^#(\d+)$/)?.[1] ?? value.match(/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/i)?.[1];
  if (prNumber) {
    if (pullRequests === null) return { kind: 'error', message: 'Para usar #número ou URL de PR, conecte o GitHub CLI (gh auth login).' };
    const pr = pullRequests.find((candidate) => String(candidate.number) === prNumber);
    return pr
      ? { kind: 'pr', pr, branch: pr.headRefName }
      : { kind: 'error', message: `PR #${prNumber} não encontrado entre os PRs abertos deste repositório.` };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value))
    return { kind: 'error', message: 'Só URLs de Pull Request do GitHub são reconhecidas; GitLab e Jira não são suportados.' };
  const existing = branches.find((branch) => branch.name === value);
  if (existing) return { kind: 'branch', branch: existing.name };
  const slug = slugifyBranch(value);
  return slug ? { kind: 'name', branch: slug } : { kind: 'error', message: 'Não foi possível derivar um nome de branch.' };
}
