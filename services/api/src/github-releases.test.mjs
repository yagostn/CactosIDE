import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  compareReleaseVersions,
  createGithubReleaseSource,
  installerName,
  selectGithubRelease,
} from './github-releases.mjs';

const repository = 'cactos/binaries';
const targets = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64', 'linux-x86_64'];
const digest = `sha256:${'a'.repeat(64)}`;
function asset(tag, name, fileDigest = digest) {
  return {
    name,
    state: 'uploaded',
    size: 20,
    digest: fileDigest,
    browser_download_url: `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(name)}`,
  };
}
function fixture(version, options = {}) {
  const tag = `v${version}`;
  const updater = {
    version,
    platforms: Object.fromEntries(
      targets.map((target) => [
        target,
        {
          url: asset(
            tag,
            `Cactos-IDE_${version}_${target}_updater.${target.startsWith('windows') ? 'exe' : target.startsWith('linux') ? 'AppImage' : 'tar.gz'}`,
          ).browser_download_url,
          signature: 'valid-signature-content',
        },
      ]),
    ),
  };
  const raw = `${JSON.stringify(updater)}\n`;
  const assets = [
    asset(tag, installerName(version, 'macos', 'arm64', 'dmg')),
    asset(tag, installerName(version, 'macos', 'x64', 'dmg')),
    asset(tag, installerName(version, 'windows', 'x64', 'exe')),
    asset(tag, installerName(version, 'linux', 'x64', 'AppImage')),
    ...targets.map((target) =>
      asset(
        tag,
        `Cactos-IDE_${version}_${target}_updater.${target.startsWith('windows') ? 'exe' : target.startsWith('linux') ? 'AppImage' : 'tar.gz'}`,
      ),
    ),
    asset(tag, 'latest.json', `sha256:${createHash('sha256').update(raw).digest('hex')}`),
  ];
  return {
    release: {
      tag_name: tag,
      prerelease: version.includes('-'),
      draft: false,
      published_at: '2026-10-28T00:00:00Z',
      html_url: `https://github.com/${repository}/releases/tag/${tag}`,
      body: 'Notas',
      assets,
      ...options,
    },
    raw,
  };
}

test('SemVer ordena Alpha, Beta e Produção sem promover versões entre canais', () => {
  assert.ok(compareReleaseVersions('0.2.0-alpha.10', '0.2.0-alpha.9') > 0);
  assert.ok(compareReleaseVersions('0.2.0-beta.1', '0.2.0-alpha.99') > 0);
  assert.ok(compareReleaseVersions('0.2.0', '0.2.0-alpha.99') > 0);
  assert.throws(() => compareReleaseVersions('0.2.0-qa.1', '0.2.0'));
  const releases = [
    fixture('0.2.0-alpha.9').release,
    fixture('0.2.0-beta.1').release,
    fixture('0.1.9').release,
  ];
  assert.equal(selectGithubRelease(releases, 'beta', repository).version, '0.2.0-beta.1');
  assert.equal(selectGithubRelease(releases, 'alpha', repository).version, '0.2.0-alpha.9');
  assert.equal(selectGithubRelease(releases, 'production', repository).version, '0.1.9');
});

test('release parcial, rascunho, tag incompatível e URL divergente nunca entram no catálogo', () => {
  const incomplete = fixture('0.3.0-alpha.1').release;
  incomplete.assets.pop();
  assert.equal(selectGithubRelease([incomplete], 'alpha', repository), null);
  assert.equal(
    selectGithubRelease(
      [
        incomplete,
        { ...fixture('0.2.1-alpha.1').release, tag_name: 'v0.2.1-BETA' },
        fixture('0.2.0-alpha.1').release,
      ],
      'alpha',
      repository,
    ).version,
    '0.2.0-alpha.1',
  );
  assert.equal(
    selectGithubRelease([fixture('0.3.0', { draft: true }).release], 'production', repository),
    null,
  );
  const wrongUrl = fixture('0.4.0').release;
  wrongUrl.assets[0].browser_download_url = 'https://example.test/old.dmg';
  assert.equal(selectGithubRelease([wrongUrl], 'production', repository), null);
});

test('manifesto precisa corresponder aos pacotes da release e ao digest do GitHub', async () => {
  const { release, raw } = fixture('0.5.0-alpha.2');
  let catalogCalls = 0;
  const source = createGithubReleaseSource(repository, async (url) => {
    if (url.includes('api.github.com')) {
      catalogCalls += 1;
      return { ok: true, json: async () => [release] };
    }
    return { ok: true, text: async () => raw };
  });
  assert.equal((await source('alpha')).catalog.version, '0.5.0-alpha.2');
  assert.equal(
    (await source('alpha')).updater.platforms['linux-x86_64'].signature,
    'valid-signature-content',
  );
  assert.equal(catalogCalls, 1);
  const corrupted = createGithubReleaseSource(repository, async (url) =>
    url.includes('api.github.com')
      ? { ok: true, json: async () => [release] }
      : { ok: true, text: async () => `${raw}corrupt` },
  );
  assert.equal(await corrupted('alpha'), null);
});

test('manifesto inválido na tag mais alta recua para a release completa anterior', async () => {
  const latest = fixture('0.6.0-alpha.2');
  const previous = fixture('0.6.0-alpha.1');
  const source = createGithubReleaseSource(repository, async (url) => {
    if (url.includes('api.github.com'))
      return { ok: true, json: async () => [latest.release, previous.release] };
    if (url.includes('v0.6.0-alpha.2/latest.json'))
      return { ok: true, text: async () => `${latest.raw}corrompido` };
    return { ok: true, text: async () => previous.raw };
  });
  assert.equal((await source('alpha')).catalog.version, '0.6.0-alpha.1');
});
