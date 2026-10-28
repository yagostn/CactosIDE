import { createPublicKey, createVerify, timingSafeEqual } from 'node:crypto';

/**
 * Validação de ID tokens OpenID Connect do Google (RS256).
 * Confere assinatura (JWKS), emissor, audiência, expiração, nonce, identificador estável (`sub`) e e-mail verificado.
 * O token só é aceito depois de TODAS as verificações; nenhum valor do token é registrado em log.
 */
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_SECONDS = 60;

const b64urlToBuffer = (value) => Buffer.from(String(value), 'base64url');

export function decodeJwt(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error('oidc_malformed_token');
  try {
    return {
      header: JSON.parse(b64urlToBuffer(parts[0]).toString('utf8')),
      payload: JSON.parse(b64urlToBuffer(parts[1]).toString('utf8')),
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: b64urlToBuffer(parts[2]),
    };
  } catch {
    throw new Error('oidc_malformed_token');
  }
}

const safeEqual = (a, b) => {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
};

/** `jwks` é a lista `keys` do documento JWKS. `now` em milissegundos (injetável em testes). */
export function verifyGoogleIdToken(idToken, { clientId, nonce, jwks, now = Date.now() }) {
  const { header, payload, signingInput, signature } = decodeJwt(idToken);
  if (header.alg !== 'RS256') throw new Error('oidc_unsupported_algorithm');
  const jwk = (jwks ?? []).find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error('oidc_unknown_key');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(signingInput);
  if (!verifier.verify(createPublicKey({ key: jwk, format: 'jwk' }), signature))
    throw new Error('oidc_bad_signature');
  if (!GOOGLE_ISSUERS.has(payload.iss)) throw new Error('oidc_bad_issuer');
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!clientId || !audiences.includes(clientId)) throw new Error('oidc_bad_audience');
  if (audiences.length > 1 && payload.azp !== clientId) throw new Error('oidc_bad_audience');
  const seconds = Math.floor(now / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp + CLOCK_SKEW_SECONDS < seconds)
    throw new Error('oidc_expired');
  if (Number.isFinite(payload.iat) && payload.iat - CLOCK_SKEW_SECONDS > seconds)
    throw new Error('oidc_issued_in_future');
  if (!nonce || !safeEqual(payload.nonce, nonce)) throw new Error('oidc_bad_nonce');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('oidc_missing_subject');
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (typeof payload.email !== 'string' || !payload.email || !emailVerified)
    throw new Error('oauth_unverified_email');
  return {
    subject: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: String(payload.name ?? payload.email).trim().slice(0, 120),
    avatarUrl: typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture.slice(0, 500) : null,
    login: null,
  };
}

/** Cache simples do JWKS (as chaves do Google rodam; 1 h basta, e uma chave desconhecida força nova busca). */
export function createJwksCache(fetchJwks, ttlMs = 3_600_000) {
  let cached = null;
  return async (forceRefresh = false) => {
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.keys;
    const keys = (await fetchJwks()).keys ?? [];
    cached = { keys, expiresAt: Date.now() + ttlMs };
    return keys;
  };
}
