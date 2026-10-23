import type { AgentAdapterInfo, AgentEvent, AgentSessionRecord, ApprovalRecord, GitBranch, GitCommit, GitHubAuthStatus, GitHubPullRequest, GitHubRepository, GitStatus, GitWorktree, MessageBusRecord, MessageType, PermissionPolicy, ProcessRecord, Project, SharedContextInput, SharedContextRecord, TerminalRecord, Workspace, WorkspacePanel, WorkspaceConnection } from '@workflow-ide/shared-types';
export type { AgentAdapterInfo, AgentEvent, AgentSessionRecord, ApprovalRecord, GitBranch, GitChange, GitCommit, GitHubAuthStatus, GitHubPullRequest, GitHubRepository, GitStatus, GitWorktree, MessageBusRecord, MessageType, PermissionPolicy, ProcessRecord, SharedContextInput, SharedContextRecord, TerminalRecord, WorkspaceConnection } from '@workflow-ide/shared-types';
import { agentAdapterInfoSchema, agentEventSchema, agentSessionRecordSchema, approvalRecordSchema, gitBranchSchema, gitCommitSchema, githubAuthStatusSchema, githubPullRequestSchema, githubRepositorySchema, gitStatusSchema, gitWorktreeSchema, messageBusRecordSchema, permissionPolicySchema, processRecordSchema, sharedContextRecordSchema, terminalRecordSchema } from '@workflow-ide/shared-types';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

export const isTauriRuntime = '__TAURI_INTERNALS__' in window;

export function runtimeErrorMessage(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message.trim()) return caught.message;
  if (typeof caught === 'string' && caught.trim()) return caught;
  if (caught && typeof caught === 'object') {
    const record = caught as Record<string, unknown>;
    for (const key of ['message', 'error', 'reason']) {
      if (typeof record[key] === 'string' && record[key].trim()) return record[key];
    }
    try {
      const serialized = JSON.stringify(caught);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // Mantém a mensagem de fallback quando o erro não pode ser serializado.
    }
  }
  return fallback;
}

export type RuntimeInfo = { databasePath: string; platform: string };
export type FileEntry = { name: string; relativePath: string; kind: 'file' | 'directory'; size: number };
export type FileContent = { relativePath: string; content: string };
export type FileChangeEvent = { projectPath: string; paths: string[]; kind: string };
export type EditorState = { openFiles: string[]; activeFile: string | null };
export type TerminalInfo = { id: string; cwd: string; shell: string };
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

export async function agentWriteFile(projectPath: string, sessionId: string, relativePath: string, content: string, approvalId?: string | null): Promise<void> {
  if (!isTauriRuntime) throw new Error('Ferramentas de agentes exigem a janela Tauri.');
  await invoke('agent_write_file', { projectPath, sessionId, relativePath, content, approvalId });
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
  return terminalRecordSchema.array().parse(await invoke<unknown[]>('list_terminals', { projectPath }));
}

export async function startProcess(projectPath: string, command: string): Promise<ProcessRecord> {
  if (!isTauriRuntime) return { id: crypto.randomUUID(), projectPath, cwd: projectPath, command, status: 'running', pid: null, detectedPort: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null };
  return processRecordSchema.parse(await invoke<unknown>('start_process', { projectPath, command }));
}

export async function agentExecuteCommand(projectPath: string, sessionId: string, command: string, approvalId?: string | null): Promise<ProcessRecord> {
  if (!isTauriRuntime) throw new Error('Ferramentas de agentes exigem a janela Tauri.');
  return processRecordSchema.parse(await invoke<unknown>('agent_execute_command', { projectPath, sessionId, command, approvalId }));
}

export async function stopProcess(projectPath: string, processId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_process', { projectPath, processId });
}

export async function restartProcess(projectPath: string, processId: string): Promise<ProcessRecord> {
  if (!isTauriRuntime) return { id: crypto.randomUUID(), projectPath, cwd: projectPath, command: '', status: 'running', pid: null, detectedPort: null, agentSessionId: null, createdAt: new Date().toISOString(), endedAt: null };
  return processRecordSchema.parse(await invoke<unknown>('restart_process', { projectPath, processId }));
}

export async function listProcesses(projectPath: string): Promise<ProcessRecord[]> {
  if (!isTauriRuntime) return [];
  return processRecordSchema.array().parse(await invoke<unknown[]>('list_processes', { projectPath }));
}

export async function checkProcessHealth(projectPath: string, port: number): Promise<boolean> {
  if (!isTauriRuntime) return false;
  return invoke<boolean>('check_process_health', { projectPath, port });
}

export async function gitStatus(projectPath: string): Promise<GitStatus> {
  if (!isTauriRuntime) return { branch: 'browser', upstream: null, ahead: 0, behind: 0, changes: [] };
  return gitStatusSchema.parse(await invoke<unknown>('git_status', { projectPath }));
}

export async function gitBranches(projectPath: string): Promise<GitBranch[]> {
  if (!isTauriRuntime) return [];
  return gitBranchSchema.array().parse(await invoke<unknown[]>('git_branches', { projectPath }));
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
  return gitWorktreeSchema.array().parse(await invoke<unknown[]>('git_worktrees', { projectPath }));
}

export async function gitHistory(projectPath: string, limit = 30): Promise<GitCommit[]> {
  if (!isTauriRuntime) return [];
  return gitCommitSchema.array().parse(await invoke<unknown[]>('git_history', { projectPath, limit }));
}

export async function githubAuthStatus(projectPath: string): Promise<GitHubAuthStatus> {
  if (!isTauriRuntime) return { installed: false, authenticated: false, user: null };
  return githubAuthStatusSchema.parse(await invoke<unknown>('github_auth_status', { projectPath }));
}

export async function githubRepositories(projectPath: string): Promise<GitHubRepository[]> {
  if (!isTauriRuntime) return [];
  return githubRepositorySchema.array().parse(await invoke<unknown[]>('github_repositories', { projectPath }));
}

export async function githubPullRequests(projectPath: string): Promise<GitHubPullRequest[]> {
  if (!isTauriRuntime) return [];
  return githubPullRequestSchema.array().parse(await invoke<unknown[]>('github_pull_requests', { projectPath }));
}

export async function githubCreatePullRequest(projectPath: string, title: string, body: string, base: string, head: string): Promise<GitHubPullRequest> {
  if (!isTauriRuntime) return { number: 0, title, state: 'DRAFT', url: '', headRefName: head, baseRefName: base, author: null };
  return githubPullRequestSchema.parse(await invoke<unknown>('github_create_pull_request', { projectPath, title, body, base, head }));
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

export async function detectAgents(): Promise<AgentAdapterInfo[]> {
  if (!isTauriRuntime) return [];
  return agentAdapterInfoSchema.array().parse(await invoke<unknown[]>('detect_agents'));
}

export async function startAgentSession(projectPath: string, provider: 'codex' | 'claude' | 'gemini', prompt: string, sandbox: 'read-only' | 'workspace-write' = 'read-only', approvalId?: string | null): Promise<AgentSessionRecord> {
  if (!isTauriRuntime) throw new Error('Sessões de agentes exigem a janela Tauri.');
  return agentSessionRecordSchema.parse(await invoke<unknown>('start_agent_session', { provider, projectPath, prompt, sandbox, approvalId }));
}

export async function resumeAgentSession(projectPath: string, sessionId: string, prompt: string, sandbox: 'read-only' | 'workspace-write' = 'read-only', approvalId?: string | null): Promise<AgentSessionRecord> {
  if (!isTauriRuntime) throw new Error('Sessões de agentes exigem a janela Tauri.');
  return agentSessionRecordSchema.parse(await invoke<unknown>('resume_agent_session', { projectPath, sessionId, prompt, sandbox, approvalId }));
}

export async function listAgentSessions(projectPath: string): Promise<AgentSessionRecord[]> {
  if (!isTauriRuntime) return [];
  return agentSessionRecordSchema.array().parse(await invoke<unknown[]>('list_agent_sessions', { projectPath }));
}

export async function stopAgentSession(projectPath: string, sessionId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_agent_session', { projectPath, sessionId });
}

export async function sendAgentMessage(projectPath: string, senderSessionId: string | null, recipientSessionId: string | null, messageType: MessageType, payload: unknown, correlationId?: string | null, dedupeKey?: string | null): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Mensagens entre agentes exigem a janela Tauri.');
  return messageBusRecordSchema.parse(await invoke<unknown>('send_agent_message', { projectPath, input: { senderSessionId, recipientSessionId, messageType, correlationId, dedupeKey, payload: JSON.stringify(payload) } }));
}

export async function listAgentMessages(projectPath: string, sessionId?: string | null): Promise<MessageBusRecord[]> {
  if (!isTauriRuntime) return [];
  return messageBusRecordSchema.array().parse(await invoke<unknown[]>('list_agent_messages', { projectPath, sessionId }));
}

export async function updateAgentMessage(projectPath: string, messageId: string, status: 'delivered' | 'failed' | 'cancelled', error?: string | null): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Mensagens entre agentes exigem a janela Tauri.');
  return messageBusRecordSchema.parse(await invoke<unknown>('update_agent_message', { projectPath, messageId, status, error }));
}

export async function dispatchAgentMessage(projectPath: string, messageId: string): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Despacho de mensagens exige a janela Tauri.');
  return messageBusRecordSchema.parse(await invoke<unknown>('dispatch_agent_message', { projectPath, messageId }));
}

export async function saveSharedContext(projectPath: string, input: SharedContextInput): Promise<SharedContextRecord> {
  if (!isTauriRuntime) throw new Error('Contexto compartilhado exige a janela Tauri.');
  return sharedContextRecordSchema.parse(await invoke<unknown>('save_shared_context', { projectPath, input }));
}

export async function listSharedContext(projectPath: string, scopeType?: SharedContextInput['scopeType'], scopeId?: string | null): Promise<SharedContextRecord[]> {
  if (!isTauriRuntime) return [];
  return sharedContextRecordSchema.array().parse(await invoke<unknown[]>('list_shared_context', { projectPath, scopeType, scopeId }));
}

export async function deleteSharedContext(projectPath: string, contextId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_shared_context', { projectPath, contextId });
}

export function parseAgentEvent(value: unknown): AgentEvent {
  return agentEventSchema.parse(value);
}

export async function getPermissionPolicy(projectPath: string): Promise<PermissionPolicy> {
  if (!isTauriRuntime) return { projectPath, profile: 'balanced', scopes: '[]', updatedAt: new Date().toISOString() };
  return permissionPolicySchema.parse(await invoke<unknown>('get_permission_policy', { projectPath }));
}

export async function setPermissionProfile(projectPath: string, profile: PermissionPolicy['profile']): Promise<PermissionPolicy> {
  if (!isTauriRuntime) return { projectPath, profile, scopes: '[]', updatedAt: new Date().toISOString() };
  return permissionPolicySchema.parse(await invoke<unknown>('set_permission_profile', { projectPath, profile }));
}

export async function setPermissionScope(projectPath: string, scope: string, enabled: boolean): Promise<PermissionPolicy> {
  if (!isTauriRuntime) return { projectPath, profile: 'balanced', scopes: enabled ? JSON.stringify([scope]) : '[]', updatedAt: new Date().toISOString() };
  return permissionPolicySchema.parse(await invoke<unknown>('set_permission_scope', { projectPath, scope, enabled }));
}

export async function listApprovals(projectPath: string): Promise<ApprovalRecord[]> {
  if (!isTauriRuntime) return [];
  return approvalRecordSchema.array().parse(await invoke<unknown[]>('list_approvals', { projectPath }));
}

export async function resolveApproval(approvalId: string, decision: 'approved' | 'denied'): Promise<ApprovalRecord> {
  if (!isTauriRuntime) throw new Error('Aprovações exigem a janela Tauri.');
  return approvalRecordSchema.parse(await invoke<unknown>('resolve_approval', { approvalId, decision }));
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

export async function deleteWorkspacePanel(panelId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_workspace_panel', { panelId });
}

export async function loadWorkspaceConnections(workspaceId: string): Promise<WorkspaceConnection[]> {
  if (!isTauriRuntime) return [];
  return invoke<WorkspaceConnection[]>('list_workspace_connections', { workspaceId });
}

export async function saveWorkspaceConnection(connection: WorkspaceConnection): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('save_workspace_connection', { connection });
}

export async function deleteWorkspaceConnection(connectionId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_workspace_connection', { connectionId });
}
