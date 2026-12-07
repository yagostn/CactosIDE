import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime';

/** Ligações tipadas com os comandos Rust do painel direito (busca, arquivos, Git extras e processos). */

export type SearchOptions = {
  regex?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  includeHidden?: boolean;
  respectGitignore?: boolean;
  /** Glob patterns separated by commas/newlines; applied to returned paths. */
  includeFiles?: string;
  excludeFiles?: string;
  maxResults?: number;
};
export type ContentMatch = { path: string; line: number; column: number; length: number; preview: string };
export type ContentSearchOutcome = {
  matches: ContentMatch[];
  filesScanned: number;
  skippedBinary: number;
  skippedLarge: number;
  skippedEncoding: number;
  truncated: boolean;
  cancelled: boolean;
  remote: boolean;
};
export type NameMatch = { path: string; name: string };
export type NameSearchOutcome = { matches: NameMatch[]; truncated: boolean; cancelled: boolean };
export type GitNumstat = { path: string; additions: number | null; deletions: number | null; binary: boolean };
export type GitIdentity = { name: string | null; email: string | null };
export type GitRef = { name: string; kind: 'branch' | 'remote' | 'tag' };
export type GitComparedFile = { path: string; status: string; additions: number | null; deletions: number | null };
export type GitComparison = { base: string; mergeBase: string; files: GitComparedFile[] };
export type ListeningPort = {
  pid: number;
  processName: string;
  command: string;
  user: string;
  protocol: string;
  address: string;
  port: number;
  startedAt: string | null;
  uptime: string | null;
  cwd: string | null;
  signature: string;
  paused: boolean;
  ownedByCurrentUser: boolean;
  protectedReason: string | null;
  /** Conexões abertas na porta no momento da leitura. */
  connections?: number;
  clients?: string[];
  launchedBy?: string | null;
};
export type TerminateOutcome = { signal: 'TERM' | 'KILL'; stillRunning: boolean };

const requireTauri = () => {
  if (!isTauriRuntime) throw new Error('Este recurso exige a janela desktop da Cactos IDE.');
};

export async function searchContent(projectPath: string, query: string, options: SearchOptions, searchId: string) {
  requireTauri();
  return invoke<ContentSearchOutcome>('search_content', { projectPath, query, options, searchId });
}
export async function searchFileNames(projectPath: string, query: string, options: SearchOptions, searchId: string) {
  requireTauri();
  return invoke<NameSearchOutcome>('search_file_names', { projectPath, query, options, searchId });
}
export async function cancelSearch(searchId: string): Promise<void> {
  if (isTauriRuntime) await invoke('cancel_search', { searchId });
}
export async function createDirectory(projectPath: string, relativePath: string): Promise<void> {
  requireTauri();
  await invoke('create_directory', { projectPath, relativePath });
}
export async function renamePath(projectPath: string, from: string, to: string): Promise<void> {
  requireTauri();
  await invoke('rename_path', { projectPath, from, to });
}
export async function deletePath(projectPath: string, relativePath: string): Promise<void> {
  requireTauri();
  await invoke('delete_path', { projectPath, relativePath });
}
export async function copyPath(projectPath: string, from: string, to: string): Promise<void> {
  requireTauri();
  await invoke('copy_path', { projectPath, from, to });
}
export async function revealInFileManager(projectPath: string, relativePath: string): Promise<void> {
  requireTauri();
  await invoke('reveal_in_file_manager', { projectPath, relativePath });
}
export async function gitNumstat(projectPath: string, staged: boolean): Promise<GitNumstat[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitNumstat[]>('git_numstat', { projectPath, staged });
}
export async function gitFileDiff(projectPath: string, path: string, staged: boolean): Promise<string> {
  requireTauri();
  return invoke<string>('git_file_diff', { projectPath, path, staged });
}
export async function gitDiscard(projectPath: string, path: string, untracked: boolean): Promise<void> {
  requireTauri();
  await invoke('git_discard', { projectPath, path, untracked });
}
export async function gitIdentity(projectPath: string): Promise<GitIdentity> {
  if (!isTauriRuntime) return { name: null, email: null };
  return invoke<GitIdentity>('git_identity', { projectPath });
}
export async function gitRefs(projectPath: string): Promise<GitRef[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitRef[]>('git_refs', { projectPath });
}
export async function gitCompare(projectPath: string, base: string): Promise<GitComparison> {
  requireTauri();
  return invoke<GitComparison>('git_compare', { projectPath, base });
}
export async function gitShowFileAt(projectPath: string, rev: string, path: string): Promise<string> {
  requireTauri();
  return invoke<string>('git_show_file_at', { projectPath, rev, path });
}
export async function gitCheckIgnored(projectPath: string, paths: string[]): Promise<string[]> {
  if (!isTauriRuntime || paths.length === 0) return [];
  return invoke<string[]>('git_check_ignored', { projectPath, paths });
}
export async function gitCommitWithOptions(projectPath: string, message: string, amend: boolean): Promise<string> {
  requireTauri();
  return invoke<string>('git_commit', { projectPath, message, amend });
}
export async function listListeningPorts(): Promise<ListeningPort[]> {
  requireTauri();
  return invoke<ListeningPort[]>('list_listening_ports');
}
export async function terminateHostProcess(pid: number, signature: string, force: boolean): Promise<TerminateOutcome> {
  requireTauri();
  return invoke<TerminateOutcome>('terminate_host_process', { pid, signature, force });
}
export async function pauseHostProcess(pid: number, signature: string, pause: boolean): Promise<boolean> {
  requireTauri();
  return invoke<boolean>('pause_host_process', { pid, signature, pause });
}
export async function gitApplyHunk(projectPath: string, patch: string, unstage: boolean): Promise<void> {
  requireTauri();
  await invoke('git_apply_hunk', { projectPath, patch, unstage });
}
