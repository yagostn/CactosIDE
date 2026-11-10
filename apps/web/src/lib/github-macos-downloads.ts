export type PublishedDownload = {
  platform: 'macos' | 'windows' | 'linux';
  arch: 'arm64' | 'x64';
  kind: 'dmg' | 'exe' | 'AppImage';
  version: string;
  url: string;
  size: number;
};

export type MacOSDownload = PublishedDownload & { platform: 'macos'; kind: 'dmg' };

type GithubRelease = {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  assets?: Array<{
    name?: string;
    state?: string;
    size?: number;
    browser_download_url?: string;
  }>;
};

const TARGETS: Array<Pick<PublishedDownload, 'platform' | 'arch' | 'kind'>> = [
  { platform: 'macos', arch: 'arm64', kind: 'dmg' },
  { platform: 'macos', arch: 'x64', kind: 'dmg' },
  { platform: 'windows', arch: 'x64', kind: 'exe' },
  { platform: 'linux', arch: 'x64', kind: 'AppImage' },
];

function expectedAssetName(version: string, target: Pick<PublishedDownload, 'platform' | 'arch' | 'kind'>) {
  return `Cactos-IDE_${version}_${target.platform}-${target.arch}.${target.kind}`;
}

function parsedVersion(tag: string): [number, number, number, number] | null {
  const match = tag.match(/^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ? Number(match[4]) : Number.MAX_SAFE_INTEGER];
}

function compareVersions(a: GithubRelease, b: GithubRelease): number {
  const left = parsedVersion(a.tag_name ?? '')!;
  const right = parsedVersion(b.tag_name ?? '')!;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return right[index] - left[index];
  }
  return Date.parse(b.published_at!) - Date.parse(a.published_at!);
}

/**
 * Lê somente uma release completa e canônica do repositório oficial. Releases
 * parciais não aparecem como disponíveis e arquivos de versões diferentes nunca são misturados.
 */
export async function fetchPublishedDownloads(
  repository = 'yagostn/cactos-ide-releases',
  fetcher: typeof fetch = fetch,
): Promise<PublishedDownload[]> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error('Repositório de releases inválido.');
  }

  const response = await fetcher(
    `https://api.github.com/repos/${repository}/releases?per_page=100`,
    { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) throw new Error(`GitHub Releases respondeu ${response.status}.`);
  const releases: unknown = await response.json();
  if (!Array.isArray(releases)) throw new Error('Resposta inválida do GitHub Releases.');

  const published = (releases as GithubRelease[])
    .filter(
      (release) =>
        !release.draft &&
        Boolean(release.tag_name && parsedVersion(release.tag_name)) &&
        release.published_at,
    )
    .sort(compareVersions);

  for (const release of published) {
    const version = release.tag_name!.replace(/^v/, '');
    const assets = release.assets ?? [];
    const requiredMetadata = ['latest.json', 'SHA256SUMS.txt'].every((name) => {
      const asset = assets.find((item) => item.name === name);
      return asset?.state === 'uploaded' && Number.isSafeInteger(asset.size) && (asset.size ?? 0) > 0;
    });
    if (!requiredMetadata) continue;
    const downloads = TARGETS.flatMap((target) => {
      const canonical = expectedAssetName(version, target);
      const asset = assets.find((item) => item.name === canonical);
      const name = asset?.name ?? '';
      if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || (asset.size ?? 0) <= 0) return [];
      const expectedUrl = `https://github.com/${repository}/releases/download/${encodeURIComponent(release.tag_name!)}/${encodeURIComponent(name)}`;
      if (asset.browser_download_url !== expectedUrl) return [];
      return [{ ...target, version, url: expectedUrl, size: asset.size! }];
    });
    if (downloads.length === TARGETS.length) return downloads;
  }
  return [];
}

/** Compatibilidade com consumidores antigos que pediam somente os DMGs. */
export async function fetchMacOSDownloads(
  repository = 'yagostn/cactos-ide-releases',
  fetcher: typeof fetch = fetch,
): Promise<MacOSDownload[]> {
  const downloads = await fetchPublishedDownloads(repository, fetcher);
  return downloads.filter((item): item is MacOSDownload => item.platform === 'macos');
}
