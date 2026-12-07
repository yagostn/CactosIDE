import type {
  AgentAdapterInfo,
  AgentEvent,
  AgentHistoryRecord,
  AgentSessionRecord,
  ApprovalRecord,
  DebugAdapterInfo,
  EnvironmentItem,
  EnvironmentSnapshot,
  ExternalTask,
  GitBranch,
  GitChange,
  GitCommit,
  GitHubAuthStatus,
  GitHubPullRequest,
  GitHubRepository,
  GitStatus,
  GitWorktree,
  LanguageServerInfo,
  MessageBusRecord,
  MessageType,
  PermissionPolicy,
  ProcessRecord,
  Project,
  SharedContextInput,
  SharedContextRecord,
  SshConnection,
  TaskConnection,
  TaskContainer,
  TerminalRecord,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowRun,
  Workspace,
  WorkspacePanel,
  WorkspaceConnection,
} from '@cactos-ide/shared-types';
export type {
  AgentAdapterInfo,
  AgentEvent,
  AgentHistoryRecord,
  AgentSessionRecord,
  ApprovalRecord,
  DebugAdapterInfo,
  DebugAdapterMessageEvent,
  EnvironmentItem,
  EnvironmentSnapshot,
  EnvironmentTask,
  ExternalTask,
  GitBranch,
  GitChange,
  GitCommit,
  GitHubAuthStatus,
  GitHubPullRequest,
  GitHubRepository,
  GitStatus,
  GitWorktree,
  LanguageServerInfo,
  LanguageServerMessageEvent,
  LanguageSupport,
  MessageBusRecord,
  MessageType,
  PermissionPolicy,
  ProcessRecord,
  SharedContextInput,
  SharedContextRecord,
  SshConnection,
  TaskConnection,
  TaskContainer,
  TerminalRecord,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowRun,
  WorkspaceConnection,
} from '@cactos-ide/shared-types';

export type MachineProcessUsage = { pid: number; name: string; cpuPercent: number; memoryBytes: number };
export type MachineResourceSnapshot = { cpuPercent: number; memoryUsedBytes: number; memoryTotalBytes: number; appCpuPercent: number; appMemoryBytes: number; processes: MachineProcessUsage[] };
import {
  agentAdapterInfoSchema,
  agentEventSchema,
  agentHistoryRecordSchema,
  agentSessionRecordSchema,
  approvalRecordSchema,
  debugAdapterInfoSchema,
  environmentSnapshotSchema,
  externalTaskSchema,
  gitBranchSchema,
  gitCommitSchema,
  githubAuthStatusSchema,
  githubPullRequestSchema,
  githubRepositorySchema,
  gitStatusSchema,
  gitWorktreeSchema,
  languageServerInfoSchema,
  messageBusRecordSchema,
  permissionPolicySchema,
  processRecordSchema,
  sharedContextRecordSchema,
  sshConnectionSchema,
  taskConnectionSchema,
  taskContainerSchema,
  terminalRecordSchema,
  workflowEdgeSchema,
  workflowNodeSchema,
  workflowRunSchema,
  workflowSchema,
} from '@cactos-ide/shared-types';
import { invoke } from '@tauri-apps/api/core';
import { REMOVED_AGENTS } from './agent-catalog';
import { open } from '@tauri-apps/plugin-dialog';

export const isTauriRuntime = '__TAURI_INTERNALS__' in window;

export type PlatformInfo = { os: string; architecture: string };

function browserPlatformInfo(): PlatformInfo {
  const userAgent = navigator.userAgent.toLowerCase();
  const os = userAgent.includes('windows')
    ? 'windows'
    : userAgent.includes('linux')
      ? 'linux'
      : userAgent.includes('mac')
        ? 'macos'
        : 'unknown';
  return { os, architecture: 'unknown' };
}

export async function getPlatformInfo(): Promise<PlatformInfo> {
  if (!isTauriRuntime) return browserPlatformInfo();
  try {
    return await invoke<PlatformInfo>('platform_info');
  } catch {
    return browserPlatformInfo();
  }
}

export async function openSystemNotificationSettings(): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke<void>('open_system_notification_settings');
}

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
export type FileEntry = {
  name: string;
  relativePath: string;
  kind: 'file' | 'directory';
  size: number;
};
export type FileContent = { relativePath: string; content: string };
export type FileChangeEvent = { projectPath: string; paths: string[]; kind: string };
export type EditorState = { openFiles: string[]; activeFile: string | null };

export type UpdateSafety = {
  safe: boolean;
  runningTerminals: number;
  runningProcesses: number;
  runningAgents: number;
  runningWorkflows: number;
  activeSshSessions: number;
  reasons: string[];
};
export type TerminalInfo = { id: string; cwd: string; shell: string };
export type SearchResult = { path: string; line: number; column: number; preview: string };
export type VscodeImportPreview = {
  found: boolean;
  settingsPath: string | null;
  supported: Record<string, unknown>;
  unsupported: string[];
  extensionCount: number | null;
  parseError: string | null;
};

function isRemoteProject(projectPath: string): boolean {
  return projectPath.startsWith('ssh://');
}

async function remoteGit(
  projectPath: string,
  operation: string,
  arguments_: string[] = [],
): Promise<string> {
  if (!isTauriRuntime) throw new Error('Git remoto exige a janela Tauri.');
  return invoke<string>('remote_git', { projectPath, operation, arguments: arguments_ });
}

async function remoteGh(
  projectPath: string,
  operation: string,
  arguments_: string[] = [],
): Promise<string> {
  if (!isTauriRuntime) throw new Error('GitHub remoto exige a janela Tauri.');
  return invoke<string>('remote_gh', { projectPath, operation, arguments: arguments_ });
}

export function parseRemoteGitStatus(output: string): GitStatus {
  const nulTerminated = output.includes('\0');
  const records = nulTerminated
    ? output.split('\0')
    : output.split(/\r?\n/).filter(Boolean);
  const rawHeader = records.shift() ?? '## HEAD';
  const header = rawHeader.replace(/^## /, '');
  const branchHeader = header.replace(/^No commits yet on /, '');
  const branch = (branchHeader.split('...')[0] ?? 'HEAD').split(' [')[0] || 'HEAD';
  const tracking = header.split('...')[1]?.split(' [')[0] || null;
  const ahead = Number(header.match(/ahead (\d+)/)?.[1] ?? 0);
  const behind = Number(header.match(/behind (\d+)/)?.[1] ?? 0);
  const changes: GitChange[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.length < 4 || record[2] !== ' ') continue;
    const indexStatus = record.slice(0, 1);
    const worktreeStatus = record.slice(1, 2);
    changes.push({
      indexStatus,
      worktreeStatus,
      path: nulTerminated ? record.slice(3) : record.slice(3).trim(),
      conflicted:
        ['U'].includes(indexStatus) ||
        ['U'].includes(worktreeStatus) ||
        (indexStatus === 'A' && worktreeStatus === 'A') ||
        (indexStatus === 'D' && worktreeStatus === 'D'),
    });
    if (nulTerminated && (indexStatus === 'R' || indexStatus === 'C')) index += 1;
  }
  return { branch, upstream: tracking, ahead, behind, changes };
}

function parseRemoteGitBranches(output: string, current: string): GitBranch[] {
  return output
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name, current: name === current }));
}

function parseRemoteGitHistory(output: string): GitCommit[] {
  return output
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      const [hash, shortHash, author, date, ...subject] = line.split('\t');
      return hash && shortHash && author && date
        ? [{ hash, shortHash, author, date, subject: subject.join('\t') }]
        : [];
    });
}

function parseRemoteGitWorktrees(output: string): GitWorktree[] {
  const worktrees: GitWorktree[] = [];
  let current: GitWorktree | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      if (current) worktrees.push(current);
      current = { path: line.slice(9), head: '', branch: null, bare: false };
    } else if (line.startsWith('HEAD ') && current) current.head = line.slice(5);
    else if (line.startsWith('branch refs/heads/') && current) current.branch = line.slice(18);
    else if (line === 'bare' && current) current.bare = true;
  }
  if (current) worktrees.push(current);
  return worktrees;
}

let runtimeInitialization: Promise<RuntimeInfo> | null = null;

/** Inicialização única: splash e App compartilham a mesma promessa; falhas permitem nova tentativa. */
export async function initializeRuntime(): Promise<RuntimeInfo> {
  if (!isTauriRuntime) return { databasePath: 'browser-development', platform: navigator.platform };
  runtimeInitialization ??= invoke<RuntimeInfo>('initialize_runtime').catch((error: unknown) => {
    runtimeInitialization = null;
    throw error;
  });
  return runtimeInitialization;
}

export async function getUpdateSafety(): Promise<UpdateSafety> {
  if (!isTauriRuntime)
    return {
      safe: true,
      runningTerminals: 0,
      runningProcesses: 0,
      runningAgents: 0,
      runningWorkflows: 0,
      activeSshSessions: 0,
      reasons: [],
    };
  return invoke<UpdateSafety>('update_safety');
}

export async function inspectVscodeSettings(): Promise<VscodeImportPreview> {
  if (!isTauriRuntime)
    return {
      found: false,
      settingsPath: null,
      supported: {},
      unsupported: [],
      extensionCount: null,
      parseError: null,
    };
  return invoke<VscodeImportPreview>('inspect_vscode_settings');
}

export async function listProjects(): Promise<Project[]> {
  if (!isTauriRuntime) return [];
  return invoke<Project[]>('list_projects');
}

/** Oculta o projeto da lista da IDE, mantendo os arquivos e seus canvases no banco para restauração posterior. */
export async function archiveProject(projectId: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Remover projetos exige a janela Tauri.');
  await invoke<void>('archive_project', { projectId });
}

export async function createProject(name: string, path: string): Promise<Project> {
  if (!isTauriRuntime) {
    return {
      id: crypto.randomUUID(),
      name,
      path,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return invoke<Project>('create_project', { name, path });
}

/** Registra uma pasta local já existente como projeto (ou devolve o projeto já cadastrado). */
export async function addExistingProject(path: string, name?: string): Promise<Project> {
  if (!isTauriRuntime) throw new Error('Abrir pastas exige a janela desktop da Cactos IDE.');
  return invoke<Project>('add_existing_project', { path, name: name?.trim() || null });
}

export async function createRemoteProject(
  name: string,
  connectionId: string,
  remotePath: string,
): Promise<Project> {
  if (!isTauriRuntime) throw new Error('Projetos remotos exigem a janela Tauri.');
  return invoke<Project>('create_remote_project', { name, connectionId, remotePath });
}

export async function cloneProject(
  name: string,
  url: string,
  destination: string,
  connectionId?: string | null,
): Promise<Project> {
  if (!isTauriRuntime) throw new Error('Clonagem exige a janela Tauri.');
  return invoke<Project>('clone_project', {
    name,
    url,
    destination,
    connectionId: connectionId ?? null,
  });
}

export async function selectDirectory(title = 'Selecionar diretório do projeto'): Promise<string | null> {
  if (!isTauriRuntime) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function selectFile(): Promise<string | null> {
  if (!isTauriRuntime) return null;
  const selected = await open({
    directory: false,
    multiple: false,
    title: 'Selecionar arquivo do projeto',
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

export async function readProjectFile(
  projectPath: string,
  relativePath: string,
): Promise<FileContent> {
  if (!isTauriRuntime) return { relativePath, content: '' };
  return invoke<FileContent>('read_file', { projectPath, relativePath });
}

export async function readProjectImage(
  projectPath: string,
  relativePath: string,
): Promise<string | null> {
  if (!isTauriRuntime) throw new Error('A pré-visualização de imagens exige a janela Tauri.');
  return invoke<string | null>('read_project_image', { projectPath, relativePath });
}

/**
 * Grava o arquivo. Com `expectedContent` (o que o editor viu por último), o backend recusa se o disco mudou desde então
 * (erro "o arquivo mudou no disco…") em vez de sobrescrever em silêncio o trabalho de um agente ou de outro programa.
 */
export const FILE_CONFLICT_MESSAGE = 'o arquivo mudou no disco desde que foi aberto';
export async function writeProjectFile(
  projectPath: string,
  relativePath: string,
  content: string,
  expectedContent?: string,
): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('write_file', expectedContent === undefined ? { projectPath, relativePath, content } : { projectPath, relativePath, content, expectedContent });
}

export async function createProjectFile(projectPath: string, relativePath: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('A criação de arquivos exige a janela Tauri.');
  await invoke('create_file', { projectPath, relativePath });
}

export async function agentWriteFile(
  projectPath: string,
  sessionId: string,
  relativePath: string,
  content: string,
  approvalId?: string | null,
): Promise<void> {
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

export async function createTerminal(
  projectPath: string,
  rows: number,
  cols: number,
  workspaceId?: string | null,
): Promise<TerminalInfo> {
  if (!isTauriRuntime) return { id: 'browser-terminal', cwd: projectPath, shell: 'browser' };
  return invoke<TerminalInfo>('create_terminal', {
    projectPath,
    rows,
    cols,
    workspaceId: workspaceId ?? null,
  });
}

export async function createAgentLoginTerminal(agentId: string, rows: number, cols: number): Promise<TerminalInfo> {
  if (!isTauriRuntime) throw new Error('O login integrado exige o aplicativo desktop.');
  return invoke<TerminalInfo>('create_agent_login_terminal', { agentId, rows, cols });
}

export async function clearAgentExecutableOverride(agentId: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('A configuração manual exige o aplicativo desktop.');
  await invoke('clear_agent_executable_override', { agentId });
}

export async function createSshTerminal(
  connectionId: string,
  rows: number,
  cols: number,
  workspaceId?: string | null,
): Promise<TerminalInfo> {
  if (!isTauriRuntime) throw new Error('Terminais SSH exigem a janela Tauri.');
  return invoke<TerminalInfo>('create_ssh_terminal', {
    connectionId,
    rows,
    cols,
    workspaceId: workspaceId ?? null,
  });
}

export async function attachTerminal(sessionId: string): Promise<TerminalInfo> {
  if (!isTauriRuntime) throw new Error('Reanexação de terminal exige a janela Tauri.');
  return invoke<TerminalInfo>('attach_terminal', { sessionId });
}

export async function takeTerminalBuffer(sessionId: string): Promise<string> {
  if (!isTauriRuntime) return '';
  return invoke<string>('take_terminal_buffer', { sessionId });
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

export async function setTerminalAgent(sessionId: string, agentId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('terminal_set_agent', { sessionId, agentId });
}

export async function notifyTerminalAttention(sessionId: string, agentId: string, requestId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await setTerminalAgent(sessionId, agentId);
  await invoke('notification_terminal_attention', { sessionId, requestId });
}

export async function listTerminals(
  projectPath: string,
  workspaceId?: string | null,
): Promise<TerminalRecord[]> {
  if (!isTauriRuntime) return [];
  return terminalRecordSchema
    .array()
    .parse(
      await invoke<unknown[]>('list_terminals', { projectPath, workspaceId: workspaceId ?? null }),
    );
}

export async function startProcess(projectPath: string, command: string): Promise<ProcessRecord> {
  if (!isTauriRuntime)
    return {
      id: crypto.randomUUID(),
      projectPath,
      cwd: projectPath,
      command,
      status: 'running',
      pid: null,
      detectedPort: null,
      agentSessionId: null,
      createdAt: new Date().toISOString(),
      endedAt: null,
    };
  return processRecordSchema.parse(
    await invoke<unknown>('start_process', { projectPath, command }),
  );
}

export async function agentExecuteCommand(
  projectPath: string,
  sessionId: string,
  command: string,
  approvalId?: string | null,
): Promise<ProcessRecord> {
  if (!isTauriRuntime) throw new Error('Ferramentas de agentes exigem a janela Tauri.');
  return processRecordSchema.parse(
    await invoke<unknown>('agent_execute_command', { projectPath, sessionId, command, approvalId }),
  );
}

export async function stopProcess(projectPath: string, processId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_process', { projectPath, processId });
}

export async function restartProcess(
  projectPath: string,
  processId: string,
): Promise<ProcessRecord> {
  if (!isTauriRuntime)
    return {
      id: crypto.randomUUID(),
      projectPath,
      cwd: projectPath,
      command: '',
      status: 'running',
      pid: null,
      detectedPort: null,
      agentSessionId: null,
      createdAt: new Date().toISOString(),
      endedAt: null,
    };
  return processRecordSchema.parse(
    await invoke<unknown>('restart_process', { projectPath, processId }),
  );
}

export async function listProcesses(projectPath: string): Promise<ProcessRecord[]> {
  if (!isTauriRuntime) return [];
  return processRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_processes', { projectPath }));
}

export async function machineResourceSnapshot(): Promise<MachineResourceSnapshot> {
  if (!isTauriRuntime) return { cpuPercent: 0, memoryUsedBytes: 0, memoryTotalBytes: 0, appCpuPercent: 0, appMemoryBytes: 0, processes: [] };
  return invoke<MachineResourceSnapshot>('machine_resource_snapshot');
}

export async function checkProcessHealth(projectPath: string, port: number): Promise<boolean> {
  if (!isTauriRuntime) return false;
  return invoke<boolean>('check_process_health', { projectPath, port });
}

export async function gitStatus(projectPath: string): Promise<GitStatus> {
  if (!isTauriRuntime)
    return { branch: 'browser', upstream: null, ahead: 0, behind: 0, changes: [] };
  if (isRemoteProject(projectPath))
    return parseRemoteGitStatus(await remoteGit(projectPath, 'status'));
  return gitStatusSchema.parse(await invoke<unknown>('git_status', { projectPath }));
}

export async function gitBranches(projectPath: string): Promise<GitBranch[]> {
  if (!isTauriRuntime) return [];
  if (isRemoteProject(projectPath)) {
    const [current, branches] = await Promise.all([
      remoteGit(projectPath, 'branches-current'),
      remoteGit(projectPath, 'branches'),
    ]);
    return parseRemoteGitBranches(branches, current.trim());
  }
  return gitBranchSchema.array().parse(await invoke<unknown[]>('git_branches', { projectPath }));
}

export async function gitCheckout(projectPath: string, branch: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) return remoteGit(projectPath, 'checkout', [branch]);
  return invoke<string>('git_checkout', { projectPath, branch });
}

export async function gitCreateBranch(projectPath: string, branch: string, baseRef?: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath))
    return remoteGit(projectPath, 'branch-create', baseRef ? [branch, baseRef] : [branch]);
  return invoke<string>('git_create_branch', { projectPath, branch, baseRef: baseRef || null });
}

export async function gitFetch(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) return remoteGit(projectPath, 'fetch');
  return invoke<string>('git_fetch', { projectPath });
}

export async function gitPull(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) return remoteGit(projectPath, 'pull');
  return invoke<string>('git_pull', { projectPath });
}

export async function gitPush(projectPath: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) {
    const status = await gitStatus(projectPath);
    if (!status.branch || status.branch === 'HEAD')
      throw new Error('Push remoto exige uma branch ativa.');
    return remoteGit(projectPath, 'push', [status.branch]);
  }
  return invoke<string>('git_push', { projectPath });
}

export async function gitWorktrees(projectPath: string): Promise<GitWorktree[]> {
  if (!isTauriRuntime) return [];
  if (isRemoteProject(projectPath))
    return parseRemoteGitWorktrees(await remoteGit(projectPath, 'worktrees'));
  return gitWorktreeSchema.array().parse(await invoke<unknown[]>('git_worktrees', { projectPath }));
}

export async function gitHistory(projectPath: string, limit = 30): Promise<GitCommit[]> {
  if (!isTauriRuntime) return [];
  if (isRemoteProject(projectPath))
    return parseRemoteGitHistory(await remoteGit(projectPath, 'history', [String(limit)]));
  return gitCommitSchema
    .array()
    .parse(await invoke<unknown[]>('git_history', { projectPath, limit }));
}

export async function githubAuthStatus(projectPath: string): Promise<GitHubAuthStatus> {
  if (!isTauriRuntime) return { installed: false, authenticated: false, user: null };
  if (isRemoteProject(projectPath)) {
    try {
      const user = (await remoteGh(projectPath, 'auth')).trim();
      return { installed: true, authenticated: Boolean(user), user: user || null };
    } catch {
      return { installed: false, authenticated: false, user: null };
    }
  }
  return githubAuthStatusSchema.parse(await invoke<unknown>('github_auth_status', { projectPath }));
}

export async function githubRepositories(projectPath: string): Promise<GitHubRepository[]> {
  if (!isTauriRuntime) return [];
  if (isRemoteProject(projectPath))
    return githubRepositorySchema
      .array()
      .parse(JSON.parse(await remoteGh(projectPath, 'repositories')));
  return githubRepositorySchema
    .array()
    .parse(await invoke<unknown[]>('github_repositories', { projectPath }));
}

export async function githubPullRequests(projectPath: string): Promise<GitHubPullRequest[]> {
  if (!isTauriRuntime) return [];
  if (isRemoteProject(projectPath))
    return githubPullRequestSchema
      .array()
      .parse(JSON.parse(await remoteGh(projectPath, 'pull-requests')));
  return githubPullRequestSchema
    .array()
    .parse(await invoke<unknown[]>('github_pull_requests', { projectPath }));
}

export async function listTaskConnections(): Promise<TaskConnection[]> {
  if (!isTauriRuntime) return [];
  const rows = await invoke<unknown[]>('list_task_connections');
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return taskConnectionSchema.parse({
      ...value,
      scopes: typeof value.scopesJson === 'string' ? JSON.parse(value.scopesJson) : [],
    });
  });
}

export async function listTaskContainers(provider?: string): Promise<TaskContainer[]> {
  if (!isTauriRuntime) return [];
  const rows = await invoke<unknown[]>('list_task_containers', { provider: provider ?? null });
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return taskContainerSchema.parse({
      ...value,
      externalUrl: value.externalUrl ?? null,
      metadata: typeof value.metadataJson === 'string' ? JSON.parse(value.metadataJson) : {},
    });
  });
}

export async function listExternalTasks(
  projectId?: string | null,
  workspaceId?: string | null,
): Promise<ExternalTask[]> {
  if (!isTauriRuntime) return [];
  const rows = await invoke<unknown[]>('list_external_tasks', {
    projectId: projectId ?? null,
    workspaceId: workspaceId ?? null,
  });
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return externalTaskSchema.parse({
      ...value,
      externalUrl: value.externalUrl ?? null,
      containerId: value.containerId ?? null,
      cactosProjectId: value.cactosProjectId ?? null,
      cactosWorkspaceId: value.cactosWorkspaceId ?? null,
      description: value.description ?? null,
      listName: value.listName ?? null,
      labels: typeof value.labelsJson === 'string' ? JSON.parse(value.labelsJson) : (value.labels ?? []),
      checklists: typeof value.checklistsJson === 'string' ? JSON.parse(value.checklistsJson) : (value.checklists ?? []),
      priority: value.priority ?? null,
      dueAt: value.dueAt ?? null,
      assignees: typeof value.assigneesJson === 'string' ? JSON.parse(value.assigneesJson) : [],
      capabilities:
        typeof value.capabilitiesJson === 'string' ? JSON.parse(value.capabilitiesJson) : [],
    });
  });
}

export async function syncGithubIssues(
  projectPath: string,
  cactosProjectId: string,
  cactosWorkspaceId?: string | null,
): Promise<ExternalTask[]> {
  if (!isTauriRuntime) throw new Error('A sincronização GitHub exige a janela Tauri.');
  if (isRemoteProject(projectPath)) {
    const account = (await remoteGh(projectPath, 'auth')).trim();
    if (!account) throw new Error('O host remoto não possui uma sessão gh autenticada.');
    const payload: Array<{
      number: number;
      title: string;
      state: string;
      url: string;
      body?: string | null;
      updatedAt?: string;
      assignees?: Array<{ login?: string }>;
      labels?: Array<{ name?: string }>;
    }> = [];
    for (let page = 1; page <= 20; page += 1) {
      const current = JSON.parse(
        await remoteGh(projectPath, 'issues-page', [String(page)]),
      ) as typeof payload;
      payload.push(...current);
      if (current.length < 100) break;
      if (page === 20)
        throw new Error('A sincronização remota de Issues atingiu o limite seguro de 20 páginas.');
    }
    const tasks = payload.map((issue) => ({
      provider: 'github',
      connectionId: `github-cli:${account}`,
      externalId: String(issue.number),
      externalUrl: issue.url ?? null,
      containerId: `github-repository:${account}:remote`,
      title: issue.title,
      description: issue.body ?? null,
      status: issue.state === 'CLOSED' ? 'closed' : 'open',
      priority:
        issue.labels?.find((label) => label.name?.toLowerCase().includes('priority'))?.name ?? null,
      assignees:
        issue.assignees
          ?.map((assignee) => assignee.login)
          .filter((login): login is string => Boolean(login)) ?? [],
      dueAt: null,
      updatedAt: issue.updatedAt ?? new Date(0).toISOString(),
      capabilities: ['read', 'write', 'comments', 'status', 'assignees', 'projects'],
    }));
    return upsertExternalTasks(tasks, cactosProjectId, cactosWorkspaceId);
  }
  const rows = await invoke<unknown[]>('sync_github_issues', {
    projectPath,
    cactosProjectId,
    cactosWorkspaceId: cactosWorkspaceId ?? null,
  });
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return externalTaskSchema.parse({
      ...value,
      externalUrl: value.externalUrl ?? null,
      containerId: value.containerId ?? null,
      cactosProjectId: value.cactosProjectId ?? null,
      cactosWorkspaceId: value.cactosWorkspaceId ?? null,
      description: value.description ?? null,
      listName: value.listName ?? null,
      labels: typeof value.labelsJson === 'string' ? JSON.parse(value.labelsJson) : (value.labels ?? []),
      checklists: typeof value.checklistsJson === 'string' ? JSON.parse(value.checklistsJson) : (value.checklists ?? []),
      priority: value.priority ?? null,
      dueAt: value.dueAt ?? null,
      assignees: typeof value.assigneesJson === 'string' ? JSON.parse(value.assigneesJson) : [],
      capabilities:
        typeof value.capabilitiesJson === 'string' ? JSON.parse(value.capabilitiesJson) : [],
    });
  });
}

export async function syncGithubProjects(
  projectPath: string,
  cactosProjectId: string,
  cactosWorkspaceId?: string | null,
): Promise<ExternalTask[]> {
  if (!isTauriRuntime) throw new Error('A sincronização de Projects v2 exige a janela Tauri.');
  const rows = await invoke<unknown[]>('sync_github_projects', {
    projectPath,
    cactosProjectId,
    cactosWorkspaceId: cactosWorkspaceId ?? null,
  });
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return externalTaskSchema.parse({
      ...value,
      externalUrl: value.externalUrl ?? null,
      containerId: value.containerId ?? null,
      cactosProjectId: value.cactosProjectId ?? null,
      cactosWorkspaceId: value.cactosWorkspaceId ?? null,
      description: value.description ?? null,
      listName: value.listName ?? null,
      labels: typeof value.labelsJson === 'string' ? JSON.parse(value.labelsJson) : (value.labels ?? []),
      checklists: typeof value.checklistsJson === 'string' ? JSON.parse(value.checklistsJson) : (value.checklists ?? []),
      priority: value.priority ?? null,
      dueAt: value.dueAt ?? null,
      assignees: typeof value.assigneesJson === 'string' ? JSON.parse(value.assigneesJson) : [],
      capabilities:
        typeof value.capabilitiesJson === 'string' ? JSON.parse(value.capabilitiesJson) : [],
    });
  });
}

export async function linkExternalTask(
  taskId: string,
  cactosProjectId: string,
  cactosWorkspaceId?: string | null,
): Promise<void> {
  if (!isTauriRuntime) throw new Error('Vincular uma tarefa externa exige a janela Tauri.');
  await invoke('link_external_task', {
    input: { taskId, cactosProjectId, cactosWorkspaceId: cactosWorkspaceId ?? null },
  });
}

export async function upsertExternalTasks(
  tasks: unknown[],
  cactosProjectId: string,
  cactosWorkspaceId?: string | null,
): Promise<ExternalTask[]> {
  if (!isTauriRuntime) throw new Error('Persistir tarefas externas exige a janela Tauri.');
  const rows = await invoke<unknown[]>('upsert_external_tasks', {
    tasks,
    cactosProjectId,
    cactosWorkspaceId: cactosWorkspaceId ?? null,
  });
  return rows.map((row) => {
    const value = row as Record<string, unknown>;
    return externalTaskSchema.parse({
      ...value,
      externalUrl: value.externalUrl ?? null,
      containerId: value.containerId ?? null,
      cactosProjectId: value.cactosProjectId ?? null,
      cactosWorkspaceId: value.cactosWorkspaceId ?? null,
      description: value.description ?? null,
      listName: value.listName ?? null,
      labels: typeof value.labelsJson === 'string' ? JSON.parse(value.labelsJson) : (value.labels ?? []),
      checklists: typeof value.checklistsJson === 'string' ? JSON.parse(value.checklistsJson) : (value.checklists ?? []),
      priority: value.priority ?? null,
      dueAt: value.dueAt ?? null,
      assignees: typeof value.assigneesJson === 'string' ? JSON.parse(value.assigneesJson) : [],
      capabilities:
        typeof value.capabilitiesJson === 'string' ? JSON.parse(value.capabilitiesJson) : [],
    });
  });
}

export async function disconnectTaskConnection(connectionId: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Desconectar uma integração exige a janela Tauri.');
  await invoke('disconnect_task_connection', { connectionId });
}

export async function githubCreatePullRequest(
  projectPath: string,
  title: string,
  body: string,
  base: string,
  head: string,
): Promise<GitHubPullRequest> {
  if (!isTauriRuntime)
    return {
      number: 0,
      title,
      state: 'DRAFT',
      url: '',
      headRefName: head,
      baseRefName: base,
      author: null,
    };
  if (isRemoteProject(projectPath))
    return githubPullRequestSchema.parse(
      JSON.parse(await remoteGh(projectPath, 'create-pull-request', [title, body, base, head])),
    );
  return githubPullRequestSchema.parse(
    await invoke<unknown>('github_create_pull_request', { projectPath, title, body, base, head }),
  );
}

export async function githubTaskAction(
  projectPath: string,
  externalId: string,
  action: 'comment' | 'state',
  value: string,
): Promise<void> {
  if (!isTauriRuntime) throw new Error('Ação GitHub Task Hub exige a janela Tauri.');
  if (isRemoteProject(projectPath)) {
    await remoteGh(projectPath, action === 'comment' ? 'task-comment' : 'task-state', [
      externalId,
      value,
    ]);
    return;
  }
  await invoke('github_task_action', { input: { projectPath, externalId, action, value } });
}

export async function githubProjectTaskAction(
  projectPath: string,
  projectId: string,
  externalId: string,
  value: string,
): Promise<void> {
  if (!isTauriRuntime) throw new Error('Ação GitHub Projects v2 exige a janela Tauri.');
  if (isRemoteProject(projectPath)) {
    await remoteGh(projectPath, 'project-status', [projectId, externalId, value]);
    return;
  }
  await invoke('github_project_task_action', {
    input: { projectPath, projectId, externalId, value },
  });
}

/** URL do remote origin, ou null quando não há remote/Git disponível. */
export async function gitRemoteUrl(projectPath: string): Promise<string | null> {
  if (!isTauriRuntime) return null;
  try {
    const output = isRemoteProject(projectPath)
      ? await remoteGit(projectPath, 'remote')
      : await invoke<string | null>('git_remote_url', { projectPath });
    return output?.trim() || null;
  } catch {
    return null;
  }
}

export async function gitCreateWorktree(
  projectPath: string,
  path: string,
  branch: string,
  baseRef?: string | null,
): Promise<GitWorktree> {
  if (!isTauriRuntime) return { path, branch, head: '', bare: false };
  if (isRemoteProject(projectPath))
    throw new Error(
      'Worktree remoto ainda exige um diretório remoto dedicado; use o projeto remoto atual para Git.',
    );
  return invoke<GitWorktree>('git_create_worktree', {
    projectPath,
    path,
    branch,
    baseRef: baseRef ?? null,
  });
}

export async function gitDiff(projectPath: string, staged = false): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath))
    return remoteGit(projectPath, 'diff', [staged ? 'staged' : 'unstaged']);
  return invoke<string>('git_diff', { projectPath, staged });
}

export async function gitShowFile(projectPath: string, path: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) return remoteGit(projectPath, 'show', [path]);
  return invoke<string>('git_show_file', { projectPath, path });
}

export async function gitStage(projectPath: string, path: string): Promise<void> {
  if (!isTauriRuntime) return;
  if (isRemoteProject(projectPath)) {
    await remoteGit(projectPath, 'stage', [path]);
    return;
  }
  await invoke('git_stage', { projectPath, path });
}

export async function gitUnstage(projectPath: string, path: string): Promise<void> {
  if (!isTauriRuntime) return;
  if (isRemoteProject(projectPath)) {
    await remoteGit(projectPath, 'unstage', [path]);
    return;
  }
  await invoke('git_unstage', { projectPath, path });
}

export async function gitCommit(projectPath: string, message: string): Promise<string> {
  if (!isTauriRuntime) return '';
  if (isRemoteProject(projectPath)) return remoteGit(projectPath, 'commit', [message]);
  return invoke<string>('git_commit', { projectPath, message });
}

export async function searchProject(projectPath: string, query: string): Promise<SearchResult[]> {
  if (!isTauriRuntime) return [];
  return invoke<SearchResult[]>('search_project', { projectPath, query });
}

export type ExecutableProbe = { found: boolean; path: string | null; executable: boolean; version: string | null; checkRan: boolean; checkError: string | null };

/** Procura um executável (sem executá-lo). Com `runCheck` e argumentos de verificação, executa `<exe> <args>` uma vez. */
export async function probeExecutable(executable: string, checkArgs: string[] = [], runCheck = false): Promise<ExecutableProbe> {
  if (!isTauriRuntime) return { found: false, path: null, executable: false, version: null, checkRan: false, checkError: null };
  return invoke<ExecutableProbe>('probe_executable', { executable, checkArgs, runCheck });
}

export type AgentAuthState = 'authenticated' | 'not-confirmed' | 'unsupported';

/** Ação explícita "Verificar login": roda só o comando oficial de status (lista fechada no backend). */
export async function checkAgentAuth(agentId: string): Promise<AgentAuthState> {
  if (!isTauriRuntime) return 'unsupported';
  return (await invoke<{ state: AgentAuthState }>('check_agent_auth', { agentId })).state;
}

export type AgentModel = { id: string; label: string; source: 'cli-cache' | 'cli-list' | 'catalog'; note: string | null };
export type AgentModelList = { agentId: string; models: AgentModel[]; sourceNote: string };

/** Modelos selecionáveis do agente (cache da própria CLI quando existe; senão catálogo curado e rotulado). */
export async function listAgentModels(agentId: string): Promise<AgentModelList> {
  if (!isTauriRuntime) return { agentId, models: [], sourceNote: 'Disponível na janela desktop.' };
  return invoke<AgentModelList>('list_agent_models', { agentId });
}

export type AgentProcessMatch = { executable: string; external: number; integrated: number; owned: number; paused: number };
export type AgentProcessScan = { available: boolean; reason: string | null; observedAt: number; method: string; matches: AgentProcessMatch[] };

/** Lista nomes de processo. Não devolve linha de comando, prompt nem caminho de trabalho. */
export async function scanAgentProcesses(executables: string[], force = false): Promise<AgentProcessScan> {
  if (!isTauriRuntime) return { available: false, reason: 'A leitura de processos locais funciona no aplicativo desktop.', observedAt: 0, method: 'unavailable', matches: [] };
  return invoke<AgentProcessScan>('scan_agent_processes', { executables, force });
}

export async function detectAgents(projectPath?: string | null): Promise<AgentAdapterInfo[]> {
  if (!isTauriRuntime) return [];
  return agentAdapterInfoSchema
    .array()
    .parse(await invoke<unknown[]>('detect_agents', { projectPath: projectPath ?? null }))
    .filter((agent) => !REMOVED_AGENTS.includes(agent.id));
}

export async function detectRemoteAgents(projectPath: string): Promise<AgentAdapterInfo[]> {
  if (!isTauriRuntime) return [];
  return agentAdapterInfoSchema
    .array()
    .parse(await invoke<unknown[]>('detect_remote_agents', { projectPath }))
    .filter((agent) => !REMOVED_AGENTS.includes(agent.id));
}

export async function detectEnvironment(projectPath?: string | null): Promise<EnvironmentSnapshot> {
  if (!isTauriRuntime)
    return {
      environmentKey: 'browser-development',
      projectPath: projectPath ?? null,
      os: navigator.platform,
      architecture: 'unknown',
      shell: 'unknown',
      shells: [],
      items: [],
      stacks: [],
      tasks: [],
      languages: [],
      detectedAt: new Date().toISOString(),
    };
  const response = await invoke<unknown>('detect_environment', { projectPath: projectPath ?? null });
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return environmentSnapshotSchema.parse(response);
  }
  const snapshot = response as Record<string, unknown>;
  const normalizeItems = (items: unknown): unknown => {
    if (!Array.isArray(items)) return items;
    return items.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const record = item as Record<string, unknown>;
      if (Array.isArray(record.capabilities)) return record;
      return {
        ...record,
        capabilities:
          typeof record.capabilitiesJson === 'string'
            ? JSON.parse(record.capabilitiesJson)
            : [],
      };
    });
  };
  return environmentSnapshotSchema.parse({
    ...snapshot,
    items: (normalizeItems(snapshot.items) as unknown[] | undefined)?.filter(
      (item) => !REMOVED_AGENTS.includes(String((item as { id?: unknown } | null)?.id)),
    ),
    stacks: normalizeItems(snapshot.stacks),
  });
}

export async function setEnvironmentItemStatus(
  environmentKey: string,
  projectPath: string | null,
  itemId: string,
  status: EnvironmentItem['status'],
): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('set_environment_item_status', { environmentKey, projectPath, itemId, status });
}

export async function configureEnvironmentItem(
  environmentKey: string,
  projectPath: string | null,
  itemId: string,
  executablePath: string,
  arguments_: string[] = [],
): Promise<void> {
  if (!isTauriRuntime) throw new Error('A configuração manual exige a janela Tauri.');
  await invoke('configure_environment_item', {
    environmentKey,
    projectPath,
    itemId,
    executablePath,
    arguments: arguments_,
  });
}

export async function startLanguageServer(
  languageId: string,
  projectPath: string,
): Promise<LanguageServerInfo> {
  if (!isTauriRuntime) throw new Error('Servidores LSP exigem a janela Tauri.');
  return languageServerInfoSchema.parse(
    await invoke<unknown>('start_language_server', { languageId, projectPath }),
  );
}

export async function sendLanguageServerMessage(
  sessionId: string,
  projectPath: string,
  message: Record<string, unknown>,
): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('send_language_server_message', { sessionId, projectPath, message });
}

export async function stopLanguageServer(sessionId: string, projectPath: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_language_server', { sessionId, projectPath });
}

export async function startDebugAdapter(
  adapterId: string,
  projectPath: string,
): Promise<DebugAdapterInfo> {
  if (!isTauriRuntime) throw new Error('Depuração DAP exige a janela Tauri.');
  return debugAdapterInfoSchema.parse(
    await invoke<unknown>('start_debug_adapter', { adapterId, projectPath }),
  );
}

export async function sendDebugAdapterMessage(
  sessionId: string,
  projectPath: string,
  message: Record<string, unknown>,
): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('send_debug_adapter_message', { sessionId, projectPath, message });
}

export async function stopDebugAdapter(sessionId: string, projectPath: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_debug_adapter', { sessionId, projectPath });
}

/** Agentes com execução de sessão no chat: 3 com eventos estruturados e os demais em modo headless (texto). */
export type AgentProvider = 'codex' | 'claude' | 'gemini' | 'copilot' | 'cursor-agent' | 'kiro-cli' | 'antigravity' | 'grok';

export async function startAgentSession(
  projectPath: string,
  provider: AgentProvider,
  prompt: string,
  sandbox: 'read-only' | 'workspace-write' = 'read-only',
  approvalId?: string | null,
  model?: string | null,
  /** Imagens da pasta de mídia da Cactos (validadas e entregues conforme a capacidade real da CLI). */
  images?: string[] | null,
  permissionMode?: 'ask' | 'edits' | 'auto' | 'full' | null,
  effort?: string | null,
): Promise<AgentSessionRecord> {
  if (!isTauriRuntime) throw new Error('Sessões de agentes exigem a janela Tauri.');
  return agentSessionRecordSchema.parse(
    await invoke<unknown>('start_agent_session', {
      provider,
      projectPath,
      prompt,
      sandbox,
      approvalId,
      model,
      images: images?.length ? images : null,
      ...(permissionMode ? { permissionMode } : {}),
      ...(effort ? { effort } : {}),
    }),
  );
}

export async function resumeAgentSession(
  projectPath: string,
  sessionId: string,
  prompt: string,
  sandbox: 'read-only' | 'workspace-write' = 'read-only',
  approvalId?: string | null,
  model?: string | null,
  images?: string[] | null,
  permissionMode?: 'ask' | 'edits' | 'auto' | 'full' | null,
  effort?: string | null,
): Promise<AgentSessionRecord> {
  if (!isTauriRuntime) throw new Error('Sessões de agentes exigem a janela Tauri.');
  return agentSessionRecordSchema.parse(
    await invoke<unknown>('resume_agent_session', {
      projectPath,
      sessionId,
      prompt,
      sandbox,
      approvalId,
      model,
      images: images?.length ? images : null,
      ...(permissionMode ? { permissionMode } : {}),
      ...(effort ? { effort } : {}),
    }),
  );
}

export async function listAgentSessions(projectPath: string): Promise<AgentSessionRecord[]> {
  if (!isTauriRuntime) return [];
  return agentSessionRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_agent_sessions', { projectPath }));
}

export async function importCliSession(projectPath: string, cwd: string, agentId: string): Promise<AgentSessionRecord> {
  return agentSessionRecordSchema.parse(await invoke<unknown>('import_cli_session', { projectPath, cwd, agentId }));
}

export async function listAgentHistory(
  projectPath: string,
  sessionId: string,
): Promise<AgentHistoryRecord[]> {
  if (!isTauriRuntime) return [];
  return agentHistoryRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_agent_history', { projectPath, sessionId }));
}

export async function stopAgentSession(projectPath: string, sessionId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('stop_agent_session', { projectPath, sessionId });
}

export async function sendAgentMessage(
  projectPath: string,
  senderSessionId: string | null,
  recipientSessionId: string | null,
  messageType: MessageType,
  payload: unknown,
  correlationId?: string | null,
  dedupeKey?: string | null,
): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Mensagens entre agentes exigem a janela Tauri.');
  return messageBusRecordSchema.parse(
    await invoke<unknown>('send_agent_message', {
      projectPath,
      input: {
        senderSessionId,
        recipientSessionId,
        messageType,
        correlationId,
        dedupeKey,
        payload: JSON.stringify(payload),
      },
    }),
  );
}

export async function listAgentMessages(
  projectPath: string,
  sessionId?: string | null,
): Promise<MessageBusRecord[]> {
  if (!isTauriRuntime) return [];
  return messageBusRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_agent_messages', { projectPath, sessionId }));
}

export async function updateAgentMessage(
  projectPath: string,
  messageId: string,
  status: 'delivered' | 'failed' | 'cancelled',
  error?: string | null,
): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Mensagens entre agentes exigem a janela Tauri.');
  return messageBusRecordSchema.parse(
    await invoke<unknown>('update_agent_message', { projectPath, messageId, status, error }),
  );
}

export async function dispatchAgentMessage(
  projectPath: string,
  messageId: string,
): Promise<MessageBusRecord> {
  if (!isTauriRuntime) throw new Error('Despacho de mensagens exige a janela Tauri.');
  return messageBusRecordSchema.parse(
    await invoke<unknown>('dispatch_agent_message', { projectPath, messageId }),
  );
}

export async function saveSharedContext(
  projectPath: string,
  input: SharedContextInput,
): Promise<SharedContextRecord> {
  if (!isTauriRuntime) throw new Error('Contexto compartilhado exige a janela Tauri.');
  return sharedContextRecordSchema.parse(
    await invoke<unknown>('save_shared_context', { projectPath, input }),
  );
}

export async function listSharedContext(
  projectPath: string,
  scopeType?: SharedContextInput['scopeType'],
  scopeId?: string | null,
): Promise<SharedContextRecord[]> {
  if (!isTauriRuntime) return [];
  return sharedContextRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_shared_context', { projectPath, scopeType, scopeId }));
}

export async function deleteSharedContext(projectPath: string, contextId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_shared_context', { projectPath, contextId });
}

export function parseAgentEvent(value: unknown): AgentEvent {
  return agentEventSchema.parse(value);
}

export async function getPermissionPolicy(projectPath: string): Promise<PermissionPolicy> {
  if (!isTauriRuntime)
    return { projectPath, profile: 'balanced', scopes: '[]', updatedAt: new Date().toISOString() };
  return permissionPolicySchema.parse(
    await invoke<unknown>('get_permission_policy', { projectPath }),
  );
}

export async function setPermissionProfile(
  projectPath: string,
  profile: PermissionPolicy['profile'],
): Promise<PermissionPolicy> {
  if (!isTauriRuntime)
    return { projectPath, profile, scopes: '[]', updatedAt: new Date().toISOString() };
  return permissionPolicySchema.parse(
    await invoke<unknown>('set_permission_profile', { projectPath, profile }),
  );
}

export async function setPermissionScope(
  projectPath: string,
  scope: string,
  enabled: boolean,
): Promise<PermissionPolicy> {
  if (!isTauriRuntime)
    return {
      projectPath,
      profile: 'balanced',
      scopes: enabled ? JSON.stringify([scope]) : '[]',
      updatedAt: new Date().toISOString(),
    };
  return permissionPolicySchema.parse(
    await invoke<unknown>('set_permission_scope', { projectPath, scope, enabled }),
  );
}

export async function listApprovals(projectPath: string): Promise<ApprovalRecord[]> {
  if (!isTauriRuntime) return [];
  return approvalRecordSchema
    .array()
    .parse(await invoke<unknown[]>('list_approvals', { projectPath }));
}

export async function resolveApproval(
  approvalId: string,
  decision: 'approved' | 'denied',
): Promise<ApprovalRecord> {
  if (!isTauriRuntime) throw new Error('Aprovações exigem a janela Tauri.');
  return approvalRecordSchema.parse(
    await invoke<unknown>('resolve_approval', { approvalId, decision }),
  );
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

export async function saveEditorState(
  workspaceId: string,
  editorState: EditorState,
): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('save_editor_state', { workspaceId, editorState });
}

export async function renameWorkspace(workspaceId: string, name: string): Promise<Workspace> {
  if (!isTauriRuntime) throw new Error('Renomear canvas exige a janela desktop.');
  return invoke<Workspace>('rename_workspace', { workspaceId, name });
}

export async function deleteWorkspace(workspaceId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_workspace', { workspaceId });
}

export async function duplicateWorkspace(workspaceId: string, name: string): Promise<Workspace> {
  if (!isTauriRuntime) throw new Error('Duplicar canvas exige a janela desktop.');
  return invoke<Workspace>('duplicate_workspace', { workspaceId, name });
}

export async function createWorkspace(projectId: string, name: string): Promise<Workspace> {
  if (!isTauriRuntime) {
    return {
      id: crypto.randomUUID(),
      projectId,
      name,
      layout: '{}',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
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
  return panels.map((panel) => ({
    ...panel,
    data: JSON.parse(panel.data) as Record<string, unknown>,
  }));
}

export type PanelInput = Omit<WorkspacePanel, 'workspaceId'> & { workspaceId: string };

/** Grava vários painéis numa única transação (organizar, desfazer, mover em lote). */
export async function saveWorkspacePanels(panels: PanelInput[]): Promise<void> {
  if (!isTauriRuntime || panels.length === 0) return;
  await invoke('save_workspace_panels', { panels });
}

export async function saveWorkspaceLayout(workspaceId: string, layout: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('save_workspace_layout', { workspaceId, layout });
}

export async function deleteWorkspacePanel(panelId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_workspace_panel', { panelId });
}

export async function loadWorkspaceConnections(
  workspaceId: string,
): Promise<WorkspaceConnection[]> {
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

export type SshConnectionInput = Omit<
  SshConnection,
  'id' | 'createdAt' | 'updatedAt' | 'forwardAgent'
> & { id?: string | null; forwardAgent?: boolean };

export async function listSshConnections(): Promise<SshConnection[]> {
  if (!isTauriRuntime) return [];
  return sshConnectionSchema.array().parse(await invoke<unknown[]>('list_ssh_connections'));
}

export type SshDirectoryListing = { path: string; directories: string[] };

export async function listSshDirectories(connectionId: string, path = ''): Promise<SshDirectoryListing> {
  if (!isTauriRuntime) throw new Error('Navegar pelas pastas SSH exige a janela Tauri.');
  return invoke<SshDirectoryListing>('list_ssh_directories', { connectionId, path });
}

export type SshConfigHost = { alias: string; host: string; username: string | null; port: number | null };

export async function listSshConfigHosts(): Promise<SshConfigHost[]> {
  if (!isTauriRuntime) throw new Error('A importação de hosts SSH exige a janela Tauri.');
  return invoke<SshConfigHost[]>('list_ssh_config_hosts');
}

export async function saveSshConnection(input: SshConnectionInput): Promise<SshConnection> {
  if (!isTauriRuntime) throw new Error('Conexões SSH exigem a janela Tauri.');
  return sshConnectionSchema.parse(await invoke<unknown>('save_ssh_connection', { input }));
}

export async function deleteSshConnection(connectionId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_ssh_connection', { connectionId });
}

export async function testSshConnection(connectionId: string): Promise<string> {
  if (!isTauriRuntime) throw new Error('Conexões SSH exigem a janela Tauri.');
  return invoke<string>('test_ssh_connection', { connectionId });
}

export type WorkflowInput = {
  id?: string | null;
  projectPath: string;
  workspaceId: string;
  name: string;
  mode: 'manual' | 'automatic';
  maxAttempts: number;
};
export type WorkflowNodeInput = {
  id?: string | null;
  workflowId: string;
  kind: string;
  title: string;
  provider?: string | null;
  model?: string | null;
  role?: string | null;
  prompt: string;
  contextJson: string;
  permissionsJson: string;
  successCriteria: string;
};
export type WorkflowEdgeInput = {
  id?: string | null;
  workflowId: string;
  sourceNodeId: string;
  targetNodeId: string;
  label?: string | null;
};
export type WorkflowGraph = { nodes: WorkflowNode[]; edges: WorkflowEdge[]; runs: WorkflowRun[] };

export async function saveWorkflow(input: WorkflowInput): Promise<Workflow> {
  if (!isTauriRuntime) throw new Error('Workflows exigem a janela Tauri.');
  return workflowSchema.parse(await invoke<unknown>('save_workflow', { input }));
}

export async function listWorkflows(projectPath: string): Promise<Workflow[]> {
  if (!isTauriRuntime) return [];
  return workflowSchema.array().parse(await invoke<unknown[]>('list_workflows', { projectPath }));
}

export async function saveWorkflowNode(input: WorkflowNodeInput): Promise<WorkflowNode> {
  if (!isTauriRuntime) throw new Error('Workflows exigem a janela Tauri.');
  return workflowNodeSchema.parse(await invoke<unknown>('save_workflow_node', { input }));
}

export async function saveWorkflowEdge(input: WorkflowEdgeInput): Promise<WorkflowEdge> {
  if (!isTauriRuntime) throw new Error('Workflows exigem a janela Tauri.');
  return workflowEdgeSchema.parse(await invoke<unknown>('save_workflow_edge', { input }));
}

export async function listWorkflowGraph(workflowId: string): Promise<WorkflowGraph> {
  if (!isTauriRuntime) return { nodes: [], edges: [], runs: [] };
  const graph = await invoke<unknown>('list_workflow_graph', { workflowId });
  const parsed = graph as { nodes: unknown[]; edges: unknown[]; runs: unknown[] };
  return {
    nodes: workflowNodeSchema.array().parse(parsed.nodes),
    edges: workflowEdgeSchema.array().parse(parsed.edges),
    runs: workflowRunSchema.array().parse(parsed.runs),
  };
}

export async function startWorkflow(workflowId: string): Promise<WorkflowRun> {
  if (!isTauriRuntime) throw new Error('A execução de workflows exige a janela Tauri.');
  return workflowRunSchema.parse(await invoke<unknown>('start_workflow', { workflowId }));
}

export async function pauseWorkflow(runId: string): Promise<WorkflowRun> {
  if (!isTauriRuntime) throw new Error('Pausar workflows exige a janela Tauri.');
  return workflowRunSchema.parse(await invoke<unknown>('pause_workflow', { runId }));
}

export async function resumeWorkflow(runId: string): Promise<WorkflowRun> {
  if (!isTauriRuntime) throw new Error('Retomar workflows exige a janela Tauri.');
  return workflowRunSchema.parse(await invoke<unknown>('resume_workflow', { runId }));
}

export async function approveWorkflowStep(runId: string): Promise<WorkflowRun> {
  if (!isTauriRuntime) throw new Error('A execução de workflows exige a janela Tauri.');
  return workflowRunSchema.parse(await invoke<unknown>('approve_workflow_step', { runId }));
}

export async function cancelWorkflow(runId: string): Promise<WorkflowRun> {
  if (!isTauriRuntime) throw new Error('A execução de workflows exige a janela Tauri.');
  return workflowRunSchema.parse(await invoke<unknown>('cancel_workflow', { runId }));
}
