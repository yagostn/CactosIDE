import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validateReleaseManifest, validateTauriUpdaterManifest } from './release-manifest.mjs';

const execFile = promisify(execFileCallback);
const repositoryRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));

const checksum = 'a'.repeat(64);
const artifact = {
  platform: 'macos',
  arch: 'arm64',
  kind: 'dmg',
  url: 'https://downloads.example.test/cactos.dmg',
  sha256: checksum,
  size: 42,
};

test('aceita manifesto de release completo', () => {
  const result = validateReleaseManifest(
    { version: '1.2.3', artifacts: [artifact] },
    { production: true },
  );
  assert.equal(result.valid, true);
  assert.equal(result.manifest.artifacts[0].version, '1.2.3');
});

test('rejeita checksum fora do formato SHA-256', () => {
  const result = validateReleaseManifest({
    version: '1.2.3',
    artifacts: [{ ...artifact, sha256: 'invalido' }],
  });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /sha256/);
});

test('rejeita URL HTTP em produção', () => {
  const result = validateReleaseManifest(
    {
      version: '1.2.3',
      artifacts: [{ ...artifact, url: 'http://downloads.example.test/cactos.dmg' }],
    },
    { production: true },
  );
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /HTTPS/);
});

test('rejeita dois artefatos com a mesma plataforma, arquitetura e tipo', () => {
  const result = validateReleaseManifest({ version: '1.2.3', artifacts: [artifact, artifact] });
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /duplicate artifact/);
});

test('valida manifesto estático do updater Tauri sem confundi-lo com o catálogo de downloads', () => {
  const result = validateTauriUpdaterManifest(
    {
      version: '1.2.3',
      platforms: {
        'darwin-aarch64': {
          url: 'https://downloads.example.test/cactos.app.tar.gz',
          signature: 'signature-content-1234',
        },
      },
    },
    { production: true },
  );
  assert.equal(result.valid, true);
  assert.equal(
    result.manifest.platforms['darwin-aarch64'].url,
    'https://downloads.example.test/cactos.app.tar.gz',
  );
});

test('rejeita updater sem assinatura ou com target não suportado', () => {
  const result = validateTauriUpdaterManifest(
    {
      version: '1.2.3',
      platforms: {
        'macos-arm64': {
          url: 'https://downloads.example.test/cactos.app.tar.gz',
          signature: 'short',
        },
      },
    },
    { production: true },
  );
  assert.equal(result.valid, false);
  assert.match(result.errors.join('\n'), /target is invalid/);
  assert.match(result.errors.join('\n'), /signature/);
});

test('normaliza checksums unificados para o caminho publicado do artefato', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cactos-release-metadata-'));
  try {
    const input = join(root, 'input', 'macos-arm64');
    const output = join(root, 'output');
    await mkdir(input, { recursive: true });
    await writeFile(
      join(input, 'release-artifacts.json'),
      `${JSON.stringify({
        version: '1.2.3',
        artifacts: [{ ...artifact, version: '1.2.3', file: 'macos/Cactos IDE.dmg' }],
      })}\n`,
    );
    await execFile(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/merge-release-metadata.mjs'),
        '--input-dir',
        join(root, 'input'),
        '--output-dir',
        output,
      ],
      { cwd: repositoryRoot },
    );
    const checksums = await readFile(join(output, 'checksums.sha256'), 'utf8');
    assert.match(checksums, /macos\/arm64\/Cactos IDE\.dmg/);
    assert.doesNotMatch(checksums, /macos\/arm64\/macos\/Cactos IDE\.dmg/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('gera metadados compatíveis com o updater Tauri a partir do bundle assinado', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cactos-tauri-updater-'));
  try {
    const bundle = join(root, 'bundle');
    const output = join(root, 'metadata');
    await mkdir(bundle, { recursive: true });
    await writeFile(join(bundle, 'Cactos IDE.app.tar.gz'), 'signed-bundle');
    await writeFile(join(bundle, 'Cactos IDE.app.tar.gz.sig'), 'signature-content\n');
    await writeFile(join(bundle, 'Cactos IDE.dmg'), 'installer');
    await execFile(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/generate-release-metadata.mjs'),
        '--bundle-dir',
        bundle,
        '--output-dir',
        output,
        '--platform',
        'macos',
        '--arch',
        'arm64',
        '--version',
        '1.2.3',
      ],
      {
        cwd: repositoryRoot,
        env: { ...process.env, CACTOS_RELEASE_BASE_URL: 'https://downloads.example.test/cactos/' },
      },
    );
    const updater = JSON.parse(await readFile(join(output, 'updater-artifacts.json'), 'utf8'));
    assert.equal(updater.artifacts[0].target, 'darwin-aarch64');
    assert.equal(updater.artifacts[0].signature, 'signature-content');
    assert.equal(
      updater.artifacts[0].url,
      'https://downloads.example.test/cactos/macos/arm64/Cactos%20IDE.app.tar.gz',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('unifica targets assinados no formato estático do updater Tauri', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cactos-tauri-updater-merge-'));
  try {
    const input = join(root, 'input');
    const output = join(root, 'output');
    await mkdir(join(input, 'macos-arm64'), { recursive: true });
    await mkdir(join(input, 'windows-x64'), { recursive: true });
    await writeFile(
      join(input, 'macos-arm64', 'release-artifacts.json'),
      JSON.stringify({
        version: '1.2.3',
        artifacts: [{ ...artifact, version: '1.2.3', file: 'Cactos IDE.dmg' }],
      }),
    );
    await writeFile(
      join(input, 'macos-arm64', 'updater-artifacts.json'),
      JSON.stringify({
        version: '1.2.3',
        platform: 'macos',
        arch: 'arm64',
        artifacts: [
          { target: 'darwin-aarch64', file: 'Cactos IDE.app.tar.gz', signature: 'sig-macos' },
        ],
      }),
    );
    await writeFile(
      join(input, 'windows-x64', 'release-artifacts.json'),
      JSON.stringify({
        version: '1.2.3',
        artifacts: [
          {
            ...artifact,
            version: '1.2.3',
            platform: 'windows',
            arch: 'x64',
            kind: 'nsis',
            file: 'Cactos IDE.exe',
          },
        ],
      }),
    );
    await writeFile(
      join(input, 'windows-x64', 'updater-artifacts.json'),
      JSON.stringify({
        version: '1.2.3',
        platform: 'windows',
        arch: 'x64',
        artifacts: [
          { target: 'windows-x86_64', file: 'Cactos IDE.nsis.zip', signature: 'sig-windows' },
        ],
      }),
    );
    await execFile(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/merge-release-metadata.mjs'),
        '--input-dir',
        input,
        '--output-dir',
        output,
      ],
      {
        cwd: repositoryRoot,
        env: { ...process.env, CACTOS_RELEASE_BASE_URL: 'https://downloads.example.test/cactos/' },
      },
    );
    const updater = JSON.parse(await readFile(join(output, 'updater.json'), 'utf8'));
    assert.deepEqual(updater.platforms, {
      'darwin-aarch64': {
        url: 'https://downloads.example.test/cactos/macos/arm64/Cactos%20IDE.app.tar.gz',
        signature: 'sig-macos',
      },
      'windows-x86_64': {
        url: 'https://downloads.example.test/cactos/windows/x64/Cactos%20IDE.nsis.zip',
        signature: 'sig-windows',
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
