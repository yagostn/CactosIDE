import { describe, expect, it } from 'vitest';
import { buildCommitPrompt, findSecrets, isSensitivePath, prepareDiffForAi } from './diff-secrets';

describe('proteção do diff enviado à IA', () => {
  it('reconhece arquivos sensíveis e segredos comuns', () => {
    for (const path of ['.env', 'apps/.env.local', 'keys/server.pem', 'id_rsa', 'certs/a.p12', '.npmrc']) expect(isSensitivePath(path)).toBe(true);
    for (const path of ['src/env.ts', 'docs/keys.md', 'README.md']) expect(isSensitivePath(path)).toBe(false);
    expect(findSecrets('+const k = "AKIAABCDEFGHIJKLMNOP"')).toContain('chave de acesso AWS');
    expect(findSecrets('+ -----BEGIN PRIVATE KEY-----')).toContain('chave privada');
    expect(findSecrets(`+token = "${'a'.repeat(12)}"`)).toContain('atribuição de segredo');
    expect(findSecrets('+const x = 1;')).toEqual([]);
  });

  it('exclui arquivos sensíveis ou com segredo e limita o tamanho, sem expor o segredo', () => {
    const prepared = prepareDiffForAi([
      { path: 'src/a.ts', diff: '+ok' },
      { path: '.env', diff: '+A=1' },
      { path: 'src/b.ts', diff: '+key = "sk-aaaaaaaaaaaaaaaaaaaaaaaa"' },
      { path: 'src/c.ts', diff: 'x'.repeat(50) },
    ], 20);
    expect(prepared.included.map((file) => file.path)).toEqual(['src/a.ts']);
    expect(prepared.excludedSensitive).toEqual(['.env']);
    expect(prepared.excludedSecrets[0].path).toBe('src/b.ts');
    expect(JSON.stringify(prepared.excludedSecrets)).not.toContain('sk-aaaa');
    expect(prepared.truncated).toBe(true);
    expect(buildCommitPrompt(prepared)).toContain('### src/a.ts');
    expect(buildCommitPrompt(prepared)).not.toContain('.env');
  });
});
