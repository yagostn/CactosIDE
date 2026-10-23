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

export type PanelKind = 'agent' | 'terminal' | 'editor' | 'note' | 'git' | 'browser' | 'tasks';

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
});
export type AgentAdapterInfo = z.infer<typeof agentAdapterInfoSchema>;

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
});
export type AgentSessionRecord = z.infer<typeof agentSessionRecordSchema>;

export const agentEventSchema = z.object({
  sessionId: z.string(),
  eventType: z.string(),
  content: z.string().nullable(),
  rawEvent: z.unknown(),
});
export type AgentEvent = z.infer<typeof agentEventSchema>;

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
  id: z.string(), projectPath: z.string(), cwd: z.string(), shell: z.string(), status: z.string(), createdAt: z.string(), endedAt: z.string().nullable(),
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
