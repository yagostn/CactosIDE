import { describe, expect, it } from 'vitest';
import { parseRemoteGitStatus } from './runtime';

describe('parser de status Git remoto', () => {
  it('preserva literalmente nomes com espaços no formato NUL', () => {
    const status = parseRemoteGitStatus('## No commits yet on main\0?? QA Pause Test.md\0');

    expect(status.branch).toBe('main');
    expect(status.changes).toEqual([
      {
        path: 'QA Pause Test.md',
        indexStatus: '?',
        worktreeStatus: '?',
        conflicted: false,
      },
    ]);
  });

  it('usa o destino e ignora o caminho de origem em rename NUL', () => {
    const status = parseRemoteGitStatus('## feature/qa\0R  nome novo.md\0nome antigo.md\0');

    expect(status.changes).toHaveLength(1);
    expect(status.changes[0].path).toBe('nome novo.md');
    expect(status.changes[0].indexStatus).toBe('R');
  });
});
