import { describe, expect, it } from 'vitest';
import { defaultWorktreeFolder, resolveSmartInput, slugifyBranch, validateBranchName } from './worktree-naming';

describe('nomes de branches e worktrees', () => {
  it('normaliza um título humano em branch segura sem remover separadores úteis', () => {
    expect(slugifyBranch(' Ajustar autenticação / OAuth ')).toBe('ajustar-autenticacao/oauth');
  });

  it.each(['feature branch', 'feature\nqa', 'feature\u0001qa', 'feature~qa', 'feature^qa', 'feature:qa', 'feature[qa', 'feature\\qa', 'feature..qa', 'feature/'])('rejeita nome inválido %j', (name) => {
    expect(validateBranchName(name)).toBeTruthy();
  });

  it('aceita branch hierárquica e deriva um nome de pasta irmão', () => {
    expect(validateBranchName('feature/ssh-safe-paths')).toBeNull();
    expect(defaultWorktreeFolder('/work/cactos-ide', 'feature/ssh-safe-paths')).toBe('cactos-ide-feature-ssh-safe-paths');
  });

  it('resolve um nome informado como branch ainda não criada', () => {
    expect(resolveSmartInput('feature/qa', [], null)).toEqual({ kind: 'name', branch: 'feature/qa' });
  });
});
