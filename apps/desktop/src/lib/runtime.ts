import type { Project, Workspace, WorkspacePanel } from '@workflow-ide/shared-types';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

export const isTauriRuntime = '__TAURI_INTERNALS__' in window;

export type RuntimeInfo = { databasePath: string; platform: string };
export type FileEntry = { name: string; relativePath: string; kind: 'file' | 'directory'; size: number };
export type FileContent = { relativePath: string; content: string };
export type FileChangeEvent = { projectPath: string; paths: string[]; kind: string };
export type EditorState = { openFiles: string[]; activeFile: string | null };
export type TerminalInfo = { id: string; cwd: string; shell: string };
export type TerminalRecord = { id: string; projectPath: string; cwd: string; shell: string; status: string; createdAt: string; endedAt: string | null };
export type ProcessRecord = { id: string; projectPath: string; cwd: string; command: string; status: string; pid: number | null; detectedPort: number | null; createdAt: string; endedAt: string | null };
export type GitChange = { path: string; indexStatus: string; worktreeStatus: string; conflicted: boolean };
export type GitStatus = { branch: string; upstream: string | null; ahead: number; behind: number; changes: GitChange[] };
export type GitBranch = { name: string; current: boolean };
export type GitWorktree = { path: string; head: string; branch: string | null; bare: boolean };
export type GitCommit = { hash: string; shortHash: string; subject: string; author: string; date: string };
export type GitHubAuthStatus = { installed: boolean; authenticated: boolean; user: string | null };
export type GitHubRepository = { name: string; nameWithOwner: string; description: string | null; isPrivate: boolean; url: string };
export type GitHubPullRequest = { number: number; title: string; state: string; url: string; headRefName: string; baseRefName: string; author: { login: string } | null };
export type SearchResult = { path: string; line: number; column: number; preview: string };

export async function initializeRuntime(): Promise<RuntimeInfo> {
  if (!isTauriRuntime) return { databasePath: 'browser-development', platform: navigator.platform };
  return invoke<RuntimeInfo>('initialize_runtime');
}

export async function listProjects(): Promise<Project[]> {
  if (!isTauriRuntime) return [];
  return invoke<Project[]>('list_projects');
}

export async function createProject(name: string, path: string): Promise<Project> {
  if (!isTauriRuntime) {
    return { id: crypto.randomUUID(), name, path, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }
  return invoke<Project>('create_project', { name, path });
}

export async function selectDirectory(): Promise<string | null> {
  if (!isTauriRuntime) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Selecionar diretório do projeto',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function touchProject(projectId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('touch_project', { projectId });
}

export async function listDirectory(projectPath: string, relativePath = ''): Promise<FileEntry[]> {
  if (!isTauriRuntime) return [];
  return invoke<FileEntry[]>('list_directory', { projectPath, relativePath });
}

export async function readProjectFile(projectPath: string, relativePath: string): Promise<FileContent> {
  if (!isTauriRuntime) return { relativePath, content: '' };
  return invoke<FileContent>('read_file', { projectPath, relativePath });
}

export async function writeProjectFile(projectPath: string, relativePath: string, content: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('write_file', { projectPath, relativePath, content });
}

export async function watchProjectFiles(projectPath: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('watch_project_files', { projectPath });
}

export async function unwatchProjectFiles(projectPath: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('unwatch_project_files', { projectPath });
}

export async function createTerminal(projectPath: string, rows: number, cols: number): Promise<TerminalInfo> {
  if (!isTauriRuntime) return { id: 'browser-terminal', cwd: projectPath, shell: 'browser' };
  return invoke<TerminalInfo>('create_terminal', { projectPath, rows, cols });
}

export async function writeTerminal(sessionId: string, data: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('write_terminal', { sessionId, data });
}

export async function resizeTerminal(sessionId: string, rows: number, cols: number): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('resize_terminal', { sessionId, rows, cols });
}

export async function terminateTerminal(sessionId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('terminate_terminal', { sessionId });
}

export async function listTerminals(projectPath: string): Promise<TerminalRecord[]> {
  if (!isTauriRuntime) return [];
  return invoke<TerminalRecord[]>('list_terminals', { projectPath });
}

export async function startProcess(projectPath: string, command: string): Promise<ProcessRecord> {
  if (!isTauriRuntime) return { id: crypto.randomUUID(), projectPath, cwd: projectPath, command, status: 'running', pid: null, detectedPort: null, createdAt: new Date().toISOString(), endedAt: null };
  return invoke<ProcessRecord>('start_process', { projectPath, command });
}

export async function stopProcess(projectPath: string, processId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_process', { projectPath, processId });
}

export async function restartProcess(projectPath: string, processId: string): Promise<ProcessRecord> {
  if (!isTauriRuntime) return { id: crypto.randomUUID(), projectPath, cwd: projectPath, command: '', status: 'running', pid: null, detectedPort: null, createdAt: new Date().toISOString(), endedAt: null };
  return invoke<ProcessRecord>('restart_process', { projectPath, processId });
}

export async function listProcesses(projectPath: string): Promise<ProcessRecord[]> {
  if (!isTauriRuntime) return [];
  return invoke<ProcessRecord[]>('list_processes', { projectPath });
}

export async function checkProcessHealth(projectPath: string, port: number): Promise<boolean> {
  if (!isTauriRuntime) return false;
  return invoke<boolean>('check_process_health', { projectPath, port });
}

export async function gitStatus(projectPath: string): Promise<GitStatus> {
  if (!isTauriRuntime) return { branch: 'browser', upstream: null, ahead: 0, behind: 0, changes: [] };
  return invoke<GitStatus>('git_status', { projectPath });
}

export async function gitBranches(projectPath: string): Promise<GitBranch[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitBranch[]>('git_branches', { projectPath });
}

export async function gitCheckout(projectPath: string, branch: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_checkout', { projectPath, branch });
}

export async function gitFetch(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_fetch', { projectPath });
}

export async function gitPull(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_pull', { projectPath });
}

export async function gitPush(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_push', { projectPath });
}

export async function gitWorktrees(projectPath: string): Promise<GitWorktree[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitWorktree[]>('git_worktrees', { projectPath });
}

export async function gitHistory(projectPath: string, limit = 30): Promise<GitCommit[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitCommit[]>('git_history', { projectPath, limit });
}

export async function githubAuthStatus(projectPath: string): Promise<GitHubAuthStatus> {
  if (!isTauriRuntime) return { installed: false, authenticated: false, user: null };
  return invoke<GitHubAuthStatus>('github_auth_status', { projectPath });
}

export async function githubRepositories(projectPath: string): Promise<GitHubRepository[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitHubRepository[]>('github_repositories', { projectPath });
}

export async function githubPullRequests(projectPath: string): Promise<GitHubPullRequest[]> {
  if (!isTauriRuntime) return [];
  return invoke<GitHubPullRequest[]>('github_pull_requests', { projectPath });
}

export async function githubCreatePullRequest(projectPath: string, title: string, body: string, base: string, head: string): Promise<GitHubPullRequest> {
  if (!isTauriRuntime) return { number: 0, title, state: 'DRAFT', url: '', headRefName: head, baseRefName: base, author: null };
  return invoke<GitHubPullRequest>('github_create_pull_request', { projectPath, title, body, base, head });
}

export async function gitCreateWorktree(projectPath: string, path: string, branch: string): Promise<GitWorktree> {
  if (!isTauriRuntime) return { path, branch, head: '', bare: false };
  return invoke<GitWorktree>('git_create_worktree', { projectPath, path, branch });
}

export async function gitDiff(projectPath: string, staged = false): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_diff', { projectPath, staged });
}

export async function gitShowFile(projectPath: string, path: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_show_file', { projectPath, path });
}

export async function gitStage(projectPath: string, path: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('git_stage', { projectPath, path });
}

export async function gitUnstage(projectPath: string, path: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('git_unstage', { projectPath, path });
}

export async function gitCommit(projectPath: string, message: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('git_commit', { projectPath, message });
}

export async function searchProject(projectPath: string, query: string): Promise<SearchResult[]> {
  if (!isTauriRuntime) return [];
  return invoke<SearchResult[]>('search_project', { projectPath, query });
}

export async function listWorkspacePanels(workspaceId: string): Promise<WorkspacePanel[]> {
  if (!isTauriRuntime) return [];
  return invoke<WorkspacePanel[]>('list_workspace_panels', { workspaceId });
}

export async function saveWorkspacePanel(panel: WorkspacePanel): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('save_workspace_panel', { panel });
}

export async function loadEditorState(workspaceId: string): Promise<EditorState | null> {
  if (!isTauriRuntime) return null;
  return invoke<EditorState | null>('load_editor_state', { workspaceId });
}

export async function saveEditorState(workspaceId: string, editorState: EditorState): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('save_editor_state', { workspaceId, editorState });
}

export async function createWorkspace(projectId: string, name: string): Promise<Workspace> {
  if (!isTauriRuntime) {
    return { id: crypto.randomUUID(), projectId, name, layout: '{}', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }
  return invoke<Workspace>('create_workspace', { projectId, name });
}

export async function listWorkspaces(projectId: string): Promise<Workspace[]> {
  if (!isTauriRuntime) return [];
  return invoke<Workspace[]>('list_workspaces', { projectId });
}

type PersistedWorkspacePanel = Omit<WorkspacePanel, 'data'> & { data: string };

export async function loadWorkspacePanels(workspaceId: string): Promise<WorkspacePanel[]> {
  if (!isTauriRuntime) return [];
  const panels = await invoke<PersistedWorkspacePanel[]>('list_workspace_panels', { workspaceId });
  return panels.map((panel) => ({ ...panel, data: JSON.parse(panel.data) as Record<string, unknown> }));
}
