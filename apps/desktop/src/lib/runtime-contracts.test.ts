import { describe, expect, it } from 'vitest';
import { gitStatusSchema, githubPullRequestSchema, processRecordSchema } from '@workflow-ide/shared-types';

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

  it('valida pull request tipado', () => {
    const pullRequest = githubPullRequestSchema.parse({ number: 4, title: 'Teste', state: 'OPEN', url: 'https://github.com/acme/ide/pull/4', headRefName: 'feature', baseRefName: 'main', author: { login: 'yago' } });
    expect(pullRequest.author?.login).toBe('yago');
  });
});
