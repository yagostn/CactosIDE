import { describe, expect, it } from 'vitest';
import { parseGitHubRemote } from './git-remote';

describe('parseGitHubRemote', () => {
  it.each([
    ['https://github.com/yagostn/CactosIDE.git', 'yagostn', 'CactosIDE'],
    ['https://user@github.com/acme/app', 'acme', 'app'],
    ['git@github.com:acme/app.git', 'acme', 'app'],
    ['ssh://git@github.com/acme/app.git', 'acme', 'app'],
  ])('extrai owner e repo de %s', (url, owner, repo) => {
    expect(parseGitHubRemote(url)).toEqual({ owner, repo });
  });

  it.each(['https://gitlab.com/acme/app.git', 'git@bitbucket.org:acme/app.git', '', null, undefined])('ignora %s', (url) => {
    expect(parseGitHubRemote(url)).toBeNull();
  });
});
