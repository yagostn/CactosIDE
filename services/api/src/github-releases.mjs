import { createHash } from 'node:crypto';
import { validateTauriUpdaterManifest } from './release-manifest.mjs';

const requiredInstallers = [
  ['macos', 'arm64', 'dmg'],
  ['macos', 'x64', 'dmg'],
  ['windows', 'x64', 'exe'],
  ['linux', 'x64', 'AppImage'],
];
const optionalInstallers = [
  ['windows', 'x64', 'msi'],
  ['linux', 'x64', 'deb'],
];
const requiredTargets = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64', 'linux-x86_64'];
const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((alpha|beta)\.(0|[1-9]\d*)))?$/;

export function parseReleaseVersion(tag) {
  const version = String(tag ?? '').replace(/^v/, '');
  const match = version.match(versionPattern);
  if (!match) return null;
  return {
    version,
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]
      ? { channel: match[5], number: Number(match[6]) }
      : null,
    alpha: match[5] === 'alpha' ? Number(match[6]) : null,
    beta: match[5] === 'beta' ? Number(match[6]) : null,
  };
}

export function compareReleaseVersions(left, right) {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) throw new Error('Versão SemVer inválida.');
  for (let index = 0; index < 3; index += 1) {
    if (a.numbers[index] !== b.numbers[index])
      return Math.sign(a.numbers[index] - b.numbers[index]);
  }
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  if (!a.prerelease || !b.prerelease) return 0;
  if (a.prerelease.channel !== b.prerelease.channel)
    return a.prerelease.channel === 'beta' ? 1 : -1;
  return Math.sign(a.prerelease.number - b.prerelease.number);
}

export function installerName(version, platform, arch, extension) {
  return `Cactos-IDE_${version}_${platform}-${arch}.${extension}`;
}

export function inspectGithubRelease(release, channel, repository) {
  const parsed = parseReleaseVersion(release?.tag_name);
  if (!parsed || release.draft || !release.published_at) return null;
  if (
    channel === 'production'
      ? parsed.prerelease !== null || release.prerelease
      : parsed.prerelease?.channel !== channel || !release.prerelease
  )
    return null;
  const assets = new Map(
    (release.assets ?? [])
      .filter((asset) => asset.state === 'uploaded')
      .map((asset) => [asset.name, asset]),
  );
  const installers = requiredInstallers.map(([platform, arch, extension]) => {
    const asset = assets.get(installerName(parsed.version, platform, arch, extension));
    const digest = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1];
    if (!asset || !digest || !Number.isSafeInteger(asset.size) || asset.size <= 0) return null;
    const expected = `https://github.com/${repository}/releases/download/${release.tag_name}/${encodeURIComponent(asset.name)}`;
    if (asset.browser_download_url !== expected) return null;
    return {
      platform,
      arch,
      kind: extension.toLowerCase(),
      version: parsed.version,
      url: expected,
      sha256: digest,
      size: asset.size,
    };
  });
  if (installers.some((item) => !item)) return null;
  const optional = optionalInstallers.flatMap(([platform, arch, extension]) => {
    const name = installerName(parsed.version, platform, arch, extension);
    const asset = assets.get(name);
    if (!asset) return [];
    const digest = asset.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1];
    const expected = `https://github.com/${repository}/releases/download/${release.tag_name}/${encodeURIComponent(name)}`;
    if (!digest || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.browser_download_url !== expected)
      return [null];
    return [{ platform, arch, kind: extension, version: parsed.version, url: expected, sha256: digest, size: asset.size }];
  });
  if (optional.some((item) => !item)) return null;
  const updaterAsset = assets.get('latest.json');
  if (
    !/^sha256:[a-f0-9]{64}$/i.test(updaterAsset?.digest ?? '') ||
    updaterAsset.browser_download_url !==
      `https://github.com/${repository}/releases/download/${release.tag_name}/latest.json`
  )
    return null;
  for (const target of requiredTargets) {
    const extension = target.startsWith('windows') ? 'exe' : target.startsWith('linux') ? 'AppImage' : 'tar.gz';
    const asset = assets.get(`Cactos-IDE_${parsed.version}_${target}_updater.${extension}`);
    if (
      !/^sha256:[a-f0-9]{64}$/i.test(asset?.digest ?? '') ||
      asset.browser_download_url !==
        `https://github.com/${repository}/releases/download/${release.tag_name}/${encodeURIComponent(asset.name)}`
    )
      return null;
  }
  return {
    channel,
    version: parsed.version,
    publishedAt: release.published_at,
    notes: release.body ?? '',
    artifacts: [...installers, ...optional],
    latestUrl: updaterAsset.browser_download_url,
    latestDigest: updaterAsset.digest,
    releaseUrl: release.html_url,
  };
}

export function selectGithubRelease(releases, channel, repository) {
  const candidates = releases
    .filter((release) => {
      const parsed = parseReleaseVersion(release?.tag_name);
      return (
        parsed &&
        !release.draft &&
        release.published_at &&
        (channel === 'production'
          ? parsed.prerelease === null && !release.prerelease
          : parsed.prerelease?.channel === channel && release.prerelease)
      );
    })
    .sort((a, b) => compareReleaseVersions(b.tag_name, a.tag_name));
  for (const candidate of candidates) {
    const inspected = inspectGithubRelease(candidate, channel, repository);
    if (inspected) return inspected;
  }
  return null;
}

export function verifyGithubUpdaterManifest(value, selected, repository) {
  const result = validateTauriUpdaterManifest(value, { production: true });
  if (!result.valid || result.manifest.version !== selected.version) return null;
  const platforms = result.manifest.platforms;
  if (Object.keys(platforms).length !== requiredTargets.length) return null;
  for (const target of requiredTargets) {
    const extension = target.startsWith('windows') ? 'exe' : target.startsWith('linux') ? 'AppImage' : 'tar.gz';
    const name = `Cactos-IDE_${selected.version}_${target}_updater.${extension}`;
    const expected = `https://github.com/${repository}/releases/download/v${selected.version}/${encodeURIComponent(name)}`;
    if (platforms[target]?.url !== expected) return null;
  }
  return result.manifest;
}

export function createGithubReleaseSource(repository, fetcher = fetch) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
    throw new Error('CACTOS_PUBLIC_RELEASE_REPO inválido.');
  let cached = null;
  let expires = 0;
  const getReleases = async () => {
    if (cached && Date.now() < expires) return cached;
    const response = await fetcher(
      `https://api.github.com/repos/${repository}/releases?per_page=100`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Cactos-IDE-release-catalog',
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error(`GitHub Releases respondeu ${response.status}.`);
    const releases = await response.json();
    if (!Array.isArray(releases)) throw new Error('Resposta inválida do GitHub Releases.');
    cached = releases;
    expires = Date.now() + 60_000;
    return releases;
  };
  return async (channel) => {
    if (!['alpha', 'beta', 'production'].includes(channel)) return null;
    let candidates = await getReleases();
    while (candidates.length) {
      const selected = selectGithubRelease(candidates, channel, repository);
      if (!selected) return null;
      candidates = candidates.filter((release) => release.tag_name !== `v${selected.version}`);
      const response = await fetcher(selected.latestUrl, {
        headers: { 'User-Agent': 'Cactos-IDE-release-catalog' },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) continue;
      const raw = await response.text();
      if (`sha256:${createHash('sha256').update(raw).digest('hex')}` !== selected.latestDigest)
        continue;
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        continue;
      }
      const updater = verifyGithubUpdaterManifest(body, selected, repository);
      if (updater) return { catalog: selected, updater };
    }
    return null;
  };
}
