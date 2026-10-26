import { describe, expect, it } from 'vitest';
import { joinPath, repoNameFromUrl, validateAbsolutePath, validateGitUrl, validateProjectName } from './project-validation';

describe('validação de projetos', () => {
  it('valida URLs Git e rejeita opções disfarçadas de URL', () => {
    expect(validateGitUrl('https://github.com/acme/app.git')).toBeNull();
    expect(validateGitUrl('git@github.com:acme/app.git')).toBeNull();
    expect(validateGitUrl('ssh://git@host:22/acme/app.git')).toBeNull();
    expect(validateGitUrl('--upload-pack=touch /tmp/x')).toBeTruthy();
    expect(validateGitUrl('ftp://host/repo')).toBeTruthy();
    expect(validateGitUrl('   ')).toBeTruthy();
  });

  it('valida nomes sem separadores de caminho', () => {
    expect(validateProjectName('meu-projeto')).toBeNull();
    expect(validateProjectName('../etc')).toBeTruthy();
    expect(validateProjectName('a/b')).toBeTruthy();
    expect(validateProjectName('')).toBeTruthy();
    expect(validateProjectName('x'.repeat(161))).toBeTruthy();
  });

  it('diferencia caminhos locais e remotos', () => {
    expect(validateAbsolutePath('/srv/app', 'remote')).toBeNull();
    expect(validateAbsolutePath('C:\\dev\\app', 'local')).toBeNull();
    expect(validateAbsolutePath('C:\\dev\\app', 'remote')).toBeTruthy();
    expect(validateAbsolutePath('relativo/app', 'local')).toBeTruthy();
    expect(validateAbsolutePath('/srv/ap\np', 'remote')).toBeTruthy();
  });

  it('compõe caminhos e deriva o nome do repositório', () => {
    expect(joinPath('/Users/a/', 'repo')).toBe('/Users/a/repo');
    expect(repoNameFromUrl('https://github.com/acme/app.git')).toBe('app');
    expect(repoNameFromUrl('git@github.com:acme/app.git')).toBe('app');
  });
});
