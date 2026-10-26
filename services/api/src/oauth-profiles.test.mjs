import test from 'node:test';
import assert from 'node:assert/strict';
import { githubOAuthProfile, verifiedGithubEmail } from './oauth-profiles.mjs';

test('GitHub escolhe o email primário somente entre endereços verificados', () => {
  assert.equal(
    verifiedGithubEmail([
      { email: 'account-owner@example.com', primary: true, verified: false },
      { email: 'backup@example.com', primary: false, verified: true },
      { email: '  Primary@Example.com ', primary: true, verified: true },
    ]),
    'primary@example.com',
  );
});

test('GitHub usa outro email verificado se o primário estiver ausente ou não verificado', () => {
  assert.equal(
    verifiedGithubEmail([
      { email: 'unverified@example.com', primary: true, verified: false },
      { email: 'verified@example.com', primary: false, verified: true },
    ]),
    'verified@example.com',
  );
});

test('GitHub não aceita perfil público, email inválido ou resposta vazia como identidade', () => {
  assert.equal(verifiedGithubEmail(null), null);
  assert.equal(verifiedGithubEmail([]), null);
  assert.equal(
    verifiedGithubEmail([{ email: 'public@example.com', primary: true, verified: false }]),
    null,
  );
  assert.equal(
    verifiedGithubEmail([{ email: 'not-an-email', primary: true, verified: true }]),
    null,
  );
});

test('GitHub OAuth ignora o email público do perfil ao resolver a identidade', () => {
  assert.deepEqual(
    githubOAuthProfile({ id: 42, email: 'victim@example.com', name: 'Dev QA' }, [
      { email: 'victim@example.com', primary: true, verified: false },
    ]),
    null,
  );
  assert.deepEqual(
    githubOAuthProfile({ id: 42, email: 'public-profile@example.com', name: 'Dev QA' }, [
      { email: 'public-profile@example.com', primary: true, verified: false },
      { email: 'owner@example.com', primary: false, verified: true },
    ]),
    { subject: '42', email: 'owner@example.com', name: 'Dev QA' },
  );
});
