import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve('scripts/stage-github-release.mjs');
const platforms = [
  ['macos', 'arm64', 'dmg', null, 'darwin-aarch64'],
  ['macos', 'x64', 'dmg', null, 'darwin-x86_64'],
  ['windows', 'x64', 'exe', 'msi', 'windows-x86_64'],
  ['linux', 'x64', 'appimage', 'deb', 'linux-x86_64'],
];
const version = '0.8.0-beta.3';
function fixture({ omit = null, badSignature = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cactos-stage-test-'));
  const input = join(root, 'input');
  const output = join(root, 'output');
  for (const [platform, arch, kind, secondaryKind, target] of platforms) {
    if (`${platform}:${arch}` === omit) continue;
    const base = join(input, `${platform}-${arch}`);
    mkdirSync(join(base, 'release-metadata'), { recursive: true });
    mkdirSync(join(base, 'bundle'), { recursive: true });
    const installerFile = `${platform}.${kind}`;
    const updaterFile = `${platform}${platform === 'windows' ? '-setup.exe' : platform === 'linux' ? '-updater.AppImage' : '.tar.gz'}`;
    writeFileSync(join(base, 'bundle', installerFile), `${platform}/${arch}/installer`);
    const secondaryFile = secondaryKind ? `${platform}.${secondaryKind}` : null;
    if (secondaryFile)
      writeFileSync(join(base, 'bundle', secondaryFile), `${platform}/${arch}/${secondaryKind}`);
    writeFileSync(join(base, 'bundle', updaterFile), `${platform}/${arch}/updater`);
    const metadata = (file) => ({
      file,
      sha256: createHash('sha256')
        .update(readFileSync(join(base, 'bundle', file)))
        .digest('hex'),
      size: readFileSync(join(base, 'bundle', file)).length,
    });
    writeFileSync(
      join(base, 'release-metadata', 'release-artifacts.json'),
      JSON.stringify({
        version,
        platform,
        arch,
        artifacts: [
          { ...metadata(installerFile), kind },
          ...(secondaryFile ? [{ ...metadata(secondaryFile), kind: secondaryKind }] : []),
        ],
      }),
    );
    writeFileSync(
      join(base, 'release-metadata', 'updater-artifacts.json'),
      JSON.stringify({
        version,
        platform,
        arch,
        artifacts: [
          {
            ...metadata(updaterFile),
            target,
            signature: badSignature ? '' : 'signed-content-for-test',
          },
        ],
      }),
    );
  }
  return { root, input, output };
}
function run(input, output) {
  return spawnSync(process.execPath, [script, input, output], {
    encoding: 'utf8',
    env: { ...process.env, CACTOS_PUBLIC_RELEASE_REPO: 'cactos/binaries' },
  });
}

test('prepara seis instaladores e quatro pacotes assinados do mesmo SemVer', () => {
  const item = fixture();
  try {
    const result = run(item.input, item.output);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(readFileSync(join(item.output, 'latest.json'), 'utf8'));
    assert.equal(manifest.version, version);
    assert.equal(Object.keys(manifest.platforms).length, 4);
    assert.match(readFileSync(join(item.output, 'SHA256SUMS.txt'), 'utf8'), /macos-arm64\.dmg/);
    assert.match(readFileSync(join(item.output, 'SHA256SUMS.txt'), 'utf8'), /windows-x64\.msi/);
    assert.match(readFileSync(join(item.output, 'SHA256SUMS.txt'), 'utf8'), /linux-x64\.deb/);
  } finally {
    rmSync(item.root, { recursive: true, force: true });
  }
});

test('falha fechado com plataforma ausente ou assinatura ausente', () => {
  for (const options of [{ omit: 'linux:x64' }, { badSignature: true }]) {
    const item = fixture(options);
    try {
      assert.notEqual(run(item.input, item.output).status, 0);
    } finally {
      rmSync(item.root, { recursive: true, force: true });
    }
  }
});
