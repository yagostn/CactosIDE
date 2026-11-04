export type MacOSDownload = {
  arch: 'arm64' | 'x64';
  version: string;
  url: string;
  size: number;
};

type GithubRelease = {
  tag_name?: string;
  draft?: boolean;
  published_at?: string | null;
  assets?: Array<{
    name?: string;
    state?: string;
    size?: number;
    browser_download_url?: string;
  }>;
};

function macArchitecture(name: string): MacOSDownload['arch'] | null {
  if (/(?:arm64|aarch64|apple[._ -]?silicon)/i.test(name)) return 'arm64';
  if (/(?:x64|x86_64|intel)/i.test(name)) return 'x64';
  return null;
}

/** Busca somente DMGs realmente publicados no repositório público, inclusive releases parciais. */
export async function fetchMacOSDownloads(
  repository = 'yagostn/cactos-ide-releases',
  fetcher: typeof fetch = fetch,
): Promise<MacOSDownload[]> {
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
    .filter((release) => !release.draft && release.tag_name && release.published_at)
    .sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!));
  const downloads = new Map<MacOSDownload['arch'], MacOSDownload>();

  for (const release of published) {
    for (const asset of release.assets ?? []) {
      const name = asset.name ?? '';
      const arch = macArchitecture(name);
      if (
        !arch ||
        downloads.has(arch) ||
        asset.state !== 'uploaded' ||
        !name.toLowerCase().endsWith('.dmg') ||
        !Number.isSafeInteger(asset.size) ||
        (asset.size ?? 0) <= 0
      )
        continue;

      const expectedUrl = `https://github.com/${repository}/releases/download/${encodeURIComponent(release.tag_name!)}/${encodeURIComponent(name)}`;
      if (asset.browser_download_url !== expectedUrl) continue;
      downloads.set(arch, {
        arch,
        version: release.tag_name!.replace(/^v/, ''),
        url: expectedUrl,
        size: asset.size!,
      });
    }
  }

  return (['arm64', 'x64'] as const).flatMap((arch) => {
    const download = downloads.get(arch);
    return download ? [download] : [];
  });
}
