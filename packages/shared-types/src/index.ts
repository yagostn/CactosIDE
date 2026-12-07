import { z } from 'zod';

export type ProjectId = string;
export type WorkspaceId = string;

export type Project = {
  id: ProjectId;
  name: string;
  path: string;
  createdAt: string;
  updatedAt: string;
};

export type Workspace = {
  id: WorkspaceId;
  projectId: ProjectId;
  name: string;
  layout: string;
  createdAt: string;
  updatedAt: string;
};

export type PanelKind =
  | 'agent'
  | 'terminal'
  | 'editor'
  | 'note'
  | 'git'
  | 'browser'
  | 'tasks'
  | 'external-task'
  | 'text'
  | 'drawing'
  | 'attachment'
  | 'checkpoints'
  | 'orchestrator'
  | 'orch-tasks'
  | 'orch-memory';

export type WorkspacePanel = {
  id: string;
  workspaceId: WorkspaceId;
  kind: PanelKind;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  data: Record<string, unknown>;
};

export type WorkspaceConnection = {
  id: string;
  workspaceId: WorkspaceId;
  sourcePanelId: string;
  targetPanelId: string;
  label?: string;
};

export const agentCapabilitySchema = z.enum([
  'headless',
  'streaming-events',
  'session-resume',
  'process-cancellation',
]);
export type AgentCapability = z.infer<typeof agentCapabilitySchema>;

export const agentAdapterInfoSchema = z.object({
  id: z.string(),
  provider: z.string(),
  displayName: z.string(),
  executable: z.string(),
  installed: z.boolean(),
  version: z.string().nullable(),
  capabilities: z.array(agentCapabilitySchema),
  protocol: z.string(),
  integrationType: z.string(),
  detectionMethod: z.string(),
  authenticationStatus: z.string(),
  executionContext: z.enum(['local', 'remote']),
});
export type AgentAdapterInfo = z.infer<typeof agentAdapterInfoSchema>;

export const environmentItemStatusSchema = z.enum(['detected', 'active', 'ignored', 'configure']);
export type EnvironmentItemStatus = z.infer<typeof environmentItemStatusSchema>;

export const environmentItemSchema = z.object({
  id: z.string(),
  environmentKey: z.string(),
  projectPath: z.string().nullable(),
  category: z.string(),
  name: z.string(),
  executable: z.string().nullable(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  source: z.string(),
  status: environmentItemStatusSchema,
  compatibility: z.string(),
  capabilities: z.array(z.string()),
  metadataJson: z.string(),
  detectedAt: z.string(),
  updatedAt: z.string(),
});
export type EnvironmentItem = z.infer<typeof environmentItemSchema>;

export const environmentTaskSchema = z.object({
  id: z.string(),
  label: z.string(),
  command: z.string(),
  source: z.string(),
  reason: z.string(),
});
export type EnvironmentTask = z.infer<typeof environmentTaskSchema>;

export const languageSupportSchema = z.object({
  id: z.string(),
  name: z.string(),
  extensions: z.array(z.string()),
  syntax: z.string(),
  status: z.enum(['syntax-only', 'lsp-available']),
  capabilities: z.array(z.string()),
  languageServer: z.string().nullable(),
  languageServerPath: z.string().nullable(),
  languageServerVersion: z.string().nullable(),
  formatter: z.string().nullable(),
  formatterPath: z.string().nullable(),
  debugger: z.string().nullable(),
  debuggerPath: z.string().nullable(),
  executionContext: z.enum(['local', 'remote']),
});
export type LanguageSupport = z.infer<typeof languageSupportSchema>;

export const languageServerInfoSchema = z.object({
  sessionId: z.string(),
  languageId: z.string(),
  executable: z.string(),
  arguments: z.array(z.string()),
  projectPath: z.string(),
});
export type LanguageServerInfo = z.infer<typeof languageServerInfoSchema>;

export const languageServerMessageEventSchema = z.object({
  sessionId: z.string(),
  message: z.unknown(),
});
export type LanguageServerMessageEvent = z.infer<typeof languageServerMessageEventSchema>;

export const debugAdapterInfoSchema = z.object({
  sessionId: z.string(),
  adapterId: z.string(),
  executable: z.string(),
  arguments: z.array(z.string()),
  projectPath: z.string(),
});
export type DebugAdapterInfo = z.infer<typeof debugAdapterInfoSchema>;

export const debugAdapterMessageEventSchema = z.object({
  sessionId: z.string(),
  message: z.unknown(),
});
export type DebugAdapterMessageEvent = z.infer<typeof debugAdapterMessageEventSchema>;

export const environmentSnapshotSchema = z.object({
  environmentKey: z.string(),
  projectPath: z.string().nullable(),
  os: z.string(),
  architecture: z.string(),
  shell: z.string(),
  shells: z.array(z.string()),
  items: z.array(environmentItemSchema),
  stacks: z.array(environmentItemSchema),
  tasks: z.array(environmentTaskSchema),
  languages: z.array(languageSupportSchema),
  detectedAt: z.string(),
});
export type EnvironmentSnapshot = z.infer<typeof environmentSnapshotSchema>;

export const agentSessionRecordSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  projectPath: z.string(),
  cwd: z.string(),
  externalSessionId: z.string().nullable(),
  status: z.string(),
  sandbox: z.string(),
  createdAt: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  /** Início da primeira mensagem do usuário, para titular a conversa no histórico. */
  preview: z.string().nullable().optional(),
});
export type AgentSessionRecord = z.infer<typeof agentSessionRecordSchema>;

export const agentHistoryRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: z.string(),
  eventType: z.string(),
  content: z.string().nullable(),
  createdAt: z.string(),
  rawEvent: z.string().nullable().optional(),
});
export type AgentHistoryRecord = z.infer<typeof agentHistoryRecordSchema>;

export const agentEventSchema = z.object({
  sessionId: z.string(),
  eventType: z.string(),
  content: z.string().nullable(),
  rawEvent: z.unknown(),
});
export type AgentEvent = z.infer<typeof agentEventSchema>;

export const messageTypeSchema = z.enum([
  'MESSAGE',
  'TASK_ASSIGN',
  'TASK_RESULT',
  'REVIEW_REQUEST',
  'REVIEW_RESULT',
  'CONTEXT_REQUEST',
  'CONTEXT_RESPONSE',
  'APPROVAL_REQUEST',
  'APPROVAL_RESULT',
  'BLOCKED',
  'COMPLETE',
]);
export type MessageType = z.infer<typeof messageTypeSchema>;

export const messageBusRecordSchema = z.object({
  id: z.string(), projectPath: z.string(), senderType: z.string(), senderId: z.string().nullable(), recipientType: z.string(), recipientId: z.string().nullable(), messageType: messageTypeSchema, correlationId: z.string().nullable(), dedupeKey: z.string().nullable(), payload: z.string(), status: z.string(), attempts: z.number(), maxAttempts: z.number(), createdAt: z.string(), deliveredAt: z.string().nullable(), cancelledAt: z.string().nullable(), error: z.string().nullable(),
});
export type MessageBusRecord = z.infer<typeof messageBusRecordSchema>;

export const sharedContextRecordSchema = z.object({
  id: z.string(), projectPath: z.string(), scopeType: z.enum(['project', 'team', 'task', 'agent']), scopeId: z.string().nullable(), kind: z.string(), title: z.string(), content: z.string(), sourceRefs: z.string(), createdAt: z.string(), updatedAt: z.string(),
});
export type SharedContextRecord = z.infer<typeof sharedContextRecordSchema>;

export type SharedContextInput = {
  id?: string | null;
  scopeType: 'project' | 'team' | 'task' | 'agent';
  scopeId?: string | null;
  kind: string;
  title: string;
  content: string;
  sourceRefs: string;
};

export const permissionPolicySchema = z.object({
  projectPath: z.string(),
  profile: z.enum(['supervised', 'balanced', 'controlled']),
  scopes: z.string(),
  updatedAt: z.string(),
});
export type PermissionPolicy = z.infer<typeof permissionPolicySchema>;

export const approvalRecordSchema = z.object({
  id: z.string(),
  projectPath: z.string(),
  sessionId: z.string().nullable(),
  action: z.string(),
  target: z.string(),
  reason: z.string(),
  status: z.string(),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
});
export type ApprovalRecord = z.infer<typeof approvalRecordSchema>;

export const terminalRecordSchema = z.object({
  id: z.string(), projectPath: z.string(), workspaceId: z.string().nullable(), cwd: z.string(), shell: z.string(), status: z.string(), createdAt: z.string(), endedAt: z.string().nullable(), exitCode: z.number().nullable(),
});
export type TerminalRecord = z.infer<typeof terminalRecordSchema>;

export const processRecordSchema = z.object({
  id: z.string(), projectPath: z.string(), cwd: z.string(), command: z.string(), status: z.string(), pid: z.number().nullable(), detectedPort: z.number().nullable(), agentSessionId: z.string().nullable(), createdAt: z.string(), endedAt: z.string().nullable(),
});
export type ProcessRecord = z.infer<typeof processRecordSchema>;

export const gitChangeSchema = z.object({ path: z.string(), indexStatus: z.string(), worktreeStatus: z.string(), conflicted: z.boolean() });
export type GitChange = z.infer<typeof gitChangeSchema>;

export const gitStatusSchema = z.object({ branch: z.string(), upstream: z.string().nullable(), ahead: z.number(), behind: z.number(), changes: z.array(gitChangeSchema) });
export type GitStatus = z.infer<typeof gitStatusSchema>;

export const gitBranchSchema = z.object({ name: z.string(), current: z.boolean() });
export type GitBranch = z.infer<typeof gitBranchSchema>;

export const gitWorktreeSchema = z.object({ path: z.string(), head: z.string(), branch: z.string().nullable(), bare: z.boolean() });
export type GitWorktree = z.infer<typeof gitWorktreeSchema>;

export const gitCommitSchema = z.object({ hash: z.string(), shortHash: z.string(), subject: z.string(), author: z.string(), date: z.string() });
export type GitCommit = z.infer<typeof gitCommitSchema>;

export const githubAuthStatusSchema = z.object({ installed: z.boolean(), authenticated: z.boolean(), user: z.string().nullable() });
export type GitHubAuthStatus = z.infer<typeof githubAuthStatusSchema>;

export const githubRepositorySchema = z.object({ name: z.string(), nameWithOwner: z.string(), description: z.string().nullable(), isPrivate: z.boolean(), url: z.string() });
export type GitHubRepository = z.infer<typeof githubRepositorySchema>;

export const githubPullRequestSchema = z.object({ number: z.number(), title: z.string(), state: z.string(), url: z.string(), headRefName: z.string(), baseRefName: z.string(), author: z.object({ login: z.string() }).nullable() });
export type GitHubPullRequest = z.infer<typeof githubPullRequestSchema>;

export const sshConnectionSchema = z.object({
  id: z.string(), name: z.string(), host: z.string(), port: z.number(), username: z.string(), identityFile: z.string().nullable(), forwardAgent: z.number(), createdAt: z.string(), updatedAt: z.string(),
});
export type SshConnection = z.infer<typeof sshConnectionSchema>;

export const workflowSchema = z.object({
  id: z.string(), projectPath: z.string(), workspaceId: z.string(), name: z.string(), mode: z.enum(['manual', 'automatic']), status: z.string(), maxAttempts: z.number(), createdAt: z.string(), updatedAt: z.string(),
});
export type Workflow = z.infer<typeof workflowSchema>;

export const workflowNodeSchema = z.object({
  id: z.string(), workflowId: z.string(), kind: z.string(), title: z.string(), provider: z.string().nullable(), model: z.string().nullable(), role: z.string().nullable(), prompt: z.string(), contextJson: z.string(), permissionsJson: z.string(), successCriteria: z.string(), status: z.string(), attempts: z.number(), resultJson: z.string().nullable(), error: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
});
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z.object({
  id: z.string(), workflowId: z.string(), sourceNodeId: z.string(), targetNodeId: z.string(), label: z.string().nullable(), createdAt: z.string(),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowRunSchema = z.object({
  id: z.string(), workflowId: z.string(), status: z.string(), startedAt: z.string().nullable(), endedAt: z.string().nullable(), createdAt: z.string(),
});
export type WorkflowRun = z.infer<typeof workflowRunSchema>;

export const taskProviderSchema = z.enum(['github', 'trello', 'notion', 'jira', 'linear']);
export type TaskProvider = z.infer<typeof taskProviderSchema>;

export const externalTaskStatusSchema = z.enum(['open', 'in_progress', 'blocked', 'done', 'closed', 'unknown']);
export type ExternalTaskStatus = z.infer<typeof externalTaskStatusSchema>;

export const externalTaskCapabilitySchema = z.enum(['read', 'write', 'comments', 'status', 'assignees', 'due-date', 'projects']);
export type ExternalTaskCapability = z.infer<typeof externalTaskCapabilitySchema>;

export const externalTaskChecklistSchema = z.object({
  name: z.string(),
  items: z.array(z.object({ name: z.string(), complete: z.boolean() })),
  completedCount: z.number().int().nonnegative(),
  itemCount: z.number().int().nonnegative(),
});
export type ExternalTaskChecklist = z.infer<typeof externalTaskChecklistSchema>;

export const externalTaskSchema = z.object({
  id: z.string(),
  provider: taskProviderSchema,
  connectionId: z.string(),
  externalId: z.string(),
  externalUrl: z.string().nullable(),
  containerId: z.string().nullable(),
  cactosProjectId: z.string().nullable(),
  cactosWorkspaceId: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  listName: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  checklists: z.array(externalTaskChecklistSchema).default([]),
  status: externalTaskStatusSchema,
  priority: z.string().nullable(),
  assignees: z.array(z.string()),
  dueAt: z.string().nullable(),
  updatedAt: z.string(),
  syncedAt: z.string(),
  capabilities: z.array(externalTaskCapabilitySchema),
});
export type ExternalTask = z.infer<typeof externalTaskSchema>;

export const taskConnectionSchema = z.object({
  id: z.string(),
  provider: taskProviderSchema,
  label: z.string(),
  account: z.string().nullable(),
  status: z.enum(['connected', 'expired', 'error', 'not_configured']),
  scopes: z.array(z.string()),
  lastSyncAt: z.string().nullable(),
  error: z.string().nullable(),
  source: z.enum(['github-cli', 'oauth', 'integration']),
});
export type TaskConnection = z.infer<typeof taskConnectionSchema>;

export const taskContainerSchema = z.object({
  id: z.string(),
  provider: taskProviderSchema,
  connectionId: z.string(),
  externalId: z.string(),
  containerType: z.string(),
  title: z.string(),
  externalUrl: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  syncedAt: z.string(),
});
export type TaskContainer = z.infer<typeof taskContainerSchema>;
