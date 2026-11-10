import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve('scripts/validate-release-stage.mjs');
const repository = 'yagostn/cactos-ide-releases';
const version = '0.2.0-beta.1';
const tag = `v${version}`;
const targets = [
  ['darwin-aarch64', 'tar.gz'],
  ['darwin-x86_64', 'tar.gz'],
  ['windows-x86_64', 'exe'],
  ['linux-x86_64', 'AppImage'],
];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'cactos-release-stage-'));
  const files = [
    `Cactos-IDE_${version}_macos-arm64.dmg`,
    `Cactos-IDE_${version}_macos-x64.dmg`,
    `Cactos-IDE_${version}_windows-x64.exe`,
    `Cactos-IDE_${version}_windows-x64.msi`,
    `Cactos-IDE_${version}_linux-x64.AppImage`,
    `Cactos-IDE_${version}_linux-x64.deb`,
    ...targets.map(([target, extension]) => `Cactos-IDE_${version}_${target}_updater.${extension}`),
  ];
  for (const name of files) writeFileSync(join(directory, name), `fixture:${name}\n`);
  const latest = {
    version,
    pub_date: '2026-10-31T00:00:00.000Z',
    platforms: Object.fromEntries(
      targets.map(([target, extension]) => {
        const name = `Cactos-IDE_${version}_${target}_updater.${extension}`;
        return [
          target,
          {
            url: `https://github.com/${repository}/releases/download/${tag}/${name}`,
            signature: 'valid-signature-placeholder',
          },
        ];
      }),
    ),
  };
  writeFileSync(join(directory, 'latest.json'), `${JSON.stringify(latest, null, 2)}\n`);
  const payload = [...files, 'latest.json'];
  writeFileSync(
    join(directory, 'SHA256SUMS.txt'),
    `${payload
      .map((name) => {
        const data =
          name === 'latest.json' ? `${JSON.stringify(latest, null, 2)}\n` : `fixture:${name}\n`;
        return `${createHash('sha256').update(data).digest('hex')}  ${name}`;
      })
      .join('\n')}\n`,
  );
  return directory;
}

function run(directory) {
  return spawnSync(process.execPath, [script, directory, tag], {
    env: { ...process.env, CACTOS_PUBLIC_RELEASE_REPO: repository },
    encoding: 'utf8',
  });
}

test('aceita somente um stage completo e consistente', () => {
  const directory = fixture();
  try {
    const result = run(directory);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /seis instaladores/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rejeita arquivo inesperado e checksum divergente', () => {
  const extra = fixture();
  const corrupted = fixture();
  try {
    writeFileSync(join(extra, 'nao-publicar.txt'), 'extra');
    assert.notEqual(run(extra).status, 0);
    writeFileSync(join(corrupted, `Cactos-IDE_${version}_windows-x64.exe`), 'corrompido');
    const result = run(corrupted);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Checksum divergente/);
  } finally {
    rmSync(extra, { recursive: true, force: true });
    rmSync(corrupted, { recursive: true, force: true });
  }
});
