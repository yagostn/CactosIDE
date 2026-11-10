import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const scriptPath = resolve('scripts/prepare-tauri-release-config.mjs');
const ambientEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      key !== 'WINDOWS_CERTIFICATE_THUMBPRINT' &&
      key !== 'WINDOWS_CERTIFICATE_TIMESTAMP_URL' &&
      key !== 'CACTOS_MACOS_SIGNING' &&
      key !== 'APPLE_SIGNING_IDENTITY',
  ),
);
const baseEnv = {
  ...ambientEnv,
  CACTOS_UPDATER_PUBLIC_KEY: 'public-key-for-test',
  CACTOS_UPDATER_ENDPOINT: 'https://updates.example.test/api/updates/beta',
  CACTOS_RELEASE_ENV: 'staging',
  TAURI_SIGNING_PRIVATE_KEY: 'private-key-for-test-only',
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'test-password-only',
};

function runConfig(overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'cactos-release-config-'));
  const outputPath = join(directory, 'tauri-config.json');
  try {
    const result = spawnSync(process.execPath, [scriptPath, outputPath], {
      env: { ...baseEnv, ...overrides },
      encoding: 'utf8',
    });
    return {
      ...result,
      outputPath,
      config: result.status === 0 ? JSON.parse(readFileSync(outputPath, 'utf8')) : null,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('configura assinatura do updater sem inventar assinatura Authenticode', () => {
  const result = runConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.config.bundle.createUpdaterArtifacts, true);
  assert.deepEqual(result.config.plugins.updater, {
    pubkey: 'public-key-for-test',
    endpoints: ['https://updates.example.test/api/updates/beta'],
    requireSignedVersion: true,
    windows: { installMode: 'passive' },
  });
  assert.deepEqual(result.config.bundle.windows, { wix: { version: '0.2.0-2' } });
  assert.equal(JSON.stringify(result.config).includes('private-key-for-test-only'), false);
});

test('gera configuração Windows com certificado, SHA-256 e timestamp HTTPS', () => {
  const result = runConfig({
    WINDOWS_CERTIFICATE_THUMBPRINT: 'A'.repeat(40),
    WINDOWS_CERTIFICATE_TIMESTAMP_URL: 'https://timestamp.example.test/rfc3161',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.config.bundle.windows, {
    wix: { version: '0.2.0-2' },
    certificateThumbprint: 'A'.repeat(40),
    digestAlgorithm: 'sha256',
    timestampUrl: 'https://timestamp.example.test/rfc3161',
  });
});

test('falha fechado para thumbprint inválido ou timestamp HTTP', () => {
  const invalidThumbprint = runConfig({
    WINDOWS_CERTIFICATE_THUMBPRINT: 'not-a-thumbprint',
    WINDOWS_CERTIFICATE_TIMESTAMP_URL: 'https://timestamp.example.test/rfc3161',
  });
  assert.notEqual(invalidThumbprint.status, 0);
  assert.match(invalidThumbprint.stderr, /thumbprint SHA-1 hexadecimal válido/);

  const insecureTimestamp = runConfig({
    WINDOWS_CERTIFICATE_THUMBPRINT: 'B'.repeat(40),
    WINDOWS_CERTIFICATE_TIMESTAMP_URL: 'http://timestamp.example.test/rfc3161',
  });
  assert.notEqual(insecureTimestamp.status, 0);
  assert.match(insecureTimestamp.stderr, /precisa usar HTTPS/);

  const timestampWithoutCertificate = runConfig({
    WINDOWS_CERTIFICATE_TIMESTAMP_URL: 'https://timestamp.example.test/rfc3161',
  });
  assert.notEqual(timestampWithoutCertificate.status, 0);
  assert.match(timestampWithoutCertificate.stderr, /sem certificado importado/);
});

test('normaliza o endpoint configurado para o canal da versão instalada', () => {
  const result = runConfig({
    CACTOS_UPDATER_ENDPOINT: 'https://updates.example.test/api/updates/production',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.config.plugins.updater.endpoints, [
    'https://updates.example.test/api/updates/beta',
  ]);
});

test('rejeita endpoint que não representa um canal do updater', () => {
  const result = runConfig({
    CACTOS_UPDATER_ENDPOINT: 'https://updates.example.test/downloads/latest.json',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /api\/updates\/alpha/);
});

test('aceita o hostname Heroku oficial como API única de produção', () => {
  const result = runConfig({
    CACTOS_RELEASE_ENV: 'production',
    CACTOS_UPDATER_ENDPOINT:
      'https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/updates/beta',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('rejeita endpoint de staging não autorizado em build publicado', () => {
  const result = runConfig({
    CACTOS_RELEASE_ENV: 'production',
    CACTOS_UPDATER_ENDPOINT: 'https://cactos-ide-api-staging.example.com/api/updates/beta',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /staging\/teste não autorizado/);
});

test('assina o macOS ad-hoc por padrão, sem exigir certificado Apple', () => {
  const result = runConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.config.bundle.macOS, { signingIdentity: '-' });
});

test('deixa a identidade macOS para os secrets Apple quando a assinatura é Developer ID', () => {
  const result = runConfig({
    CACTOS_MACOS_SIGNING: 'developer-id',
    APPLE_SIGNING_IDENTITY: 'Developer ID Application: Cactos (TEAM123456)',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.config.bundle.macOS, {
    signingIdentity: 'Developer ID Application: Cactos (TEAM123456)',
  });
});

test('exige identidade Apple explícita para o modo Developer ID', () => {
  const result = runConfig({ CACTOS_MACOS_SIGNING: 'developer-id' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /APPLE_SIGNING_IDENTITY é obrigatório/);
});

test('rejeita modo de assinatura macOS desconhecido', () => {
  const result = runConfig({ CACTOS_MACOS_SIGNING: 'sem-assinatura' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /CACTOS_MACOS_SIGNING/);
});
