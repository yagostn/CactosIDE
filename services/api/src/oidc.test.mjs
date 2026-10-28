import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { decodeJwt, verifyGoogleIdToken } from './oidc.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sign(payload, { key = privateKey, header = { alg: 'RS256', kid: 'k1', typ: 'JWT' } } = {}) {
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = createSign('RSA-SHA256').update(input).sign(key).toString('base64url');
  return `${input}.${signature}`;
}
const now = Date.now();
const good = () => ({ iss: 'https://accounts.google.com', aud: 'client-1', sub: '110169', email: 'Pessoa@Example.test', email_verified: true, name: 'Pessoa', picture: 'https://lh3.example/x.png', nonce: 'n-1', iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 600 });
const options = { clientId: 'client-1', nonce: 'n-1', jwks: [jwk], now };

test('aceita um ID token válido e usa o sub como identidade estável', () => {
  const profile = verifyGoogleIdToken(sign(good()), options);
  assert.equal(profile.subject, '110169');
  assert.equal(profile.email, 'pessoa@example.test');
  assert.equal(profile.avatarUrl, 'https://lh3.example/x.png');
});

for (const [name, change, expected] of [
  ['emissor errado', { iss: 'https://evil.example' }, /oidc_bad_issuer/],
  ['audiência errada', { aud: 'outro-client' }, /oidc_bad_audience/],
  ['token expirado', { exp: Math.floor(now / 1000) - 3600 }, /oidc_expired/],
  ['nonce errado', { nonce: 'n-2' }, /oidc_bad_nonce/],
  ['sem nonce', { nonce: undefined }, /oidc_bad_nonce/],
  ['e-mail não verificado', { email_verified: false }, /oauth_unverified_email/],
  ['sem sub', { sub: '' }, /oidc_missing_subject/],
  ['emitido no futuro', { iat: Math.floor(now / 1000) + 3600 }, /oidc_issued_in_future/],
]) {
  test(`recusa: ${name}`, () => assert.throws(() => verifyGoogleIdToken(sign({ ...good(), ...change }), options), expected));
}

test('recusa assinatura de outra chave, algoritmo none e chave desconhecida', () => {
  assert.throws(() => verifyGoogleIdToken(sign(good(), { key: other.privateKey }), options), /oidc_bad_signature/);
  assert.throws(() => verifyGoogleIdToken(sign(good(), { header: { alg: 'none', kid: 'k1' } }), options), /oidc_unsupported_algorithm/);
  assert.throws(() => verifyGoogleIdToken(sign(good(), { header: { alg: 'RS256', kid: 'zzz' } }), options), /oidc_unknown_key/);
  assert.throws(() => decodeJwt('a.b'), /oidc_malformed_token/);
});

test('audiência múltipla exige azp igual ao client id', () => {
  assert.throws(() => verifyGoogleIdToken(sign({ ...good(), aud: ['client-1', 'x'] }), options), /oidc_bad_audience/);
  assert.ok(verifyGoogleIdToken(sign({ ...good(), aud: ['client-1', 'x'], azp: 'client-1' }), options));
});
