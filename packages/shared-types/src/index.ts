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
