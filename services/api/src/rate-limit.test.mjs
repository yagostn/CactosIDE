import assert from 'node:assert/strict';
import test from 'node:test';
import { createRateLimiter } from './rate-limit.mjs';

test('aplica limite por endereço e janela, sem permitir a requisição excedente', () => {
  const limit = createRateLimiter({ windowMs: 60_000, maxRequests: 2, maxEntries: 8 });
  assert.deepEqual(limit('127.0.0.1', 10_000), {
    allowed: true,
    remaining: 1,
    retryAfterSeconds: 50,
  });
  assert.equal(limit('127.0.0.1', 11_000).allowed, true);
  assert.equal(limit('127.0.0.1', 12_000).allowed, false);
  assert.equal(limit('127.0.0.2', 12_000).allowed, true);
});

test('expurga janelas antigas sem apagar contadores da janela ativa', () => {
  const limit = createRateLimiter({ windowMs: 1_000, maxRequests: 1, maxEntries: 8 });
  assert.equal(limit('client-a', 100).allowed, true);
  assert.equal(limit('client-a', 900).allowed, false);
  assert.equal(limit('client-a', 1_000).allowed, true);
});

test('overflow de endereços não limpa nem reinicia limites ainda ativos', () => {
  const limit = createRateLimiter({ windowMs: 1_000, maxRequests: 2, maxEntries: 3 });
  assert.equal(limit('client-a', 100).allowed, true);
  assert.equal(limit('client-b', 100).allowed, true);
  assert.equal(limit('client-a', 200).allowed, true);
  assert.equal(limit('client-b', 200).allowed, true);

  // Novos endereços compartilham somente o bucket de overflow; a criação
  // deles não reinicia os contadores dos endereços já registrados.
  assert.equal(limit('client-c', 300).allowed, true);
  assert.equal(limit('client-c', 400).allowed, true);
  assert.equal(limit('client-c', 500).allowed, false);
  assert.equal(limit('client-a', 600).allowed, false);
  assert.equal(limit('client-b', 600).allowed, false);
});

test('valida configuração inválida em vez de iniciar um limitador imprevisível', () => {
  assert.throws(() => createRateLimiter({ windowMs: 0 }), /windowMs/);
  assert.throws(() => createRateLimiter({ maxRequests: -1 }), /maxRequests/);
  assert.throws(() => createRateLimiter({ maxEntries: 0 }), /maxEntries/);
});
