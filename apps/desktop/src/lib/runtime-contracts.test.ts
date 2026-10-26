import { describe, expect, it } from 'vitest';
import { agentAdapterInfoSchema, approvalRecordSchema, gitStatusSchema, githubPullRequestSchema, permissionPolicySchema, processRecordSchema, terminalRecordSchema } from '@cactos-ide/shared-types';

describe('contratos compartilhados do runtime', () => {
  it('aceita status Git com upstream e conflito', () => {
    const status = gitStatusSchema.parse({
      branch: 'feature/runtime',
      upstream: 'origin/feature/runtime',
      ahead: 1,
      behind: 0,
      changes: [{ path: 'src/lib.rs', indexStatus: 'U', worktreeStatus: 'U', conflicted: true }],
    });
    expect(status.changes[0].conflicted).toBe(true);
  });

  it('rejeita processo sem identificador', () => {
    expect(() => processRecordSchema.parse({ command: 'pnpm dev' })).toThrow();
  });

  it('valida código de saída persistido de um terminal', () => {
    const terminal = terminalRecordSchema.parse({ id: 't1', projectPath: '/tmp/project', workspaceId: null, cwd: '/tmp/project', shell: '/bin/sh', status: 'exited', createdAt: '2026-10-25T00:00:00Z', endedAt: '2026-10-25T00:01:00Z', exitCode: 0 });
    expect(terminal.exitCode).toBe(0);
    expect(() => terminalRecordSchema.parse({ ...terminal, exitCode: '0' })).toThrow();
  });

  it('valida pull request tipado', () => {
    const pullRequest = githubPullRequestSchema.parse({ number: 4, title: 'Teste', state: 'OPEN', url: 'https://github.com/acme/ide/pull/4', headRefName: 'feature', baseRefName: 'main', author: { login: 'yago' } });
    expect(pullRequest.author?.login).toBe('yago');
  });

  it('aceita capacidades declaradas de um adaptador de agente', () => {
    const adapter = agentAdapterInfoSchema.parse({
      id: 'codex',
      provider: 'openai',
      displayName: 'Codex',
      executable: 'codex',
      installed: true,
      version: 'codex-cli 0.156.1',
      capabilities: ['headless', 'streaming-events', 'session-resume', 'process-cancellation'],
      protocol: 'codex exec --json (JSONL)',
      integrationType: 'cli',
      detectionMethod: 'executable --version',
      authenticationStatus: 'not-inspected',
      executionContext: 'local',
    });
    expect(adapter.capabilities).toContain('streaming-events');
  });

  it('valida política e aprovação do Permission Engine', () => {
    const policy = permissionPolicySchema.parse({ projectPath: '/tmp/project', profile: 'balanced', scopes: '[]', updatedAt: '2026-10-23T12:00:00Z' });
    const approval = approvalRecordSchema.parse({ id: 'approval-1', projectPath: policy.projectPath, sessionId: null, action: 'agent.workspace-write', target: policy.projectPath, reason: 'escrita', status: 'pending', requestedAt: policy.updatedAt, decidedAt: null, decidedBy: null });
    expect(approval.status).toBe('pending');
  });
});
