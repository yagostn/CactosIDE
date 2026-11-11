const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_ARTIFACT_REDIRECTS = 3;

function isGithubReleaseDownload(url) {
  return (
    url.protocol === 'https:' &&
    url.hostname === 'github.com' &&
    /^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname)
  );
}

function isGithubReleaseAssetHost(hostname) {
  return (
    hostname === 'release-assets.githubusercontent.com' ||
    hostname === 'objects.githubusercontent.com' ||
    hostname === 'objects-origin.githubusercontent.com' ||
    /^github-production-release-asset-[a-z0-9]+\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$/.test(hostname)
  );
}

function canFollowArtifactRedirect(url) {
  return url.protocol === 'https:' && (isGithubReleaseDownload(url) || isGithubReleaseAssetHost(url.hostname));
}

/**
 * Baixa o instalador configurado. O GitHub responde 302 para o CDN de releases;
 * só esse salto é seguido, e apenas para hosts públicos do próprio GitHub.
 */
export async function fetchConfiguredArtifact(artifactUrl, fetcher = fetch) {
  let current = new URL(artifactUrl);
  for (let hop = 0; hop <= MAX_ARTIFACT_REDIRECTS; hop += 1) {
    const response = await fetcher(current, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Cactos-IDE-download', Accept: '*/*' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel?.();
    if (!location || hop === MAX_ARTIFACT_REDIRECTS) return response;
    const next = new URL(location, current);
    if (!canFollowArtifactRedirect(next)) return response;
    current = next;
  }
  throw new Error('artifact_redirect_loop');
}

export async function claimDownloadGrant(database, tokenHash, claimedAt) {
  const result = await database
    .prepare(
      'UPDATE download_grants SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?',
    )
    .run(claimedAt, tokenHash, claimedAt);
  return result.changes === 1;
}

export function artifactDownloadFilename(grant) {
  let extension = '';
  try {
    const pathname = new URL(grant.artifact_url).pathname.toLowerCase();
    extension =
      pathname.match(/(\.tar\.gz|\.appimage|\.dmg|\.msi|\.exe|\.deb|\.rpm|\.zip)$/)?.[0] ?? '';
  } catch {
    // The release manifest is validated on load; omit an extension if malformed.
  }
  const platform = String(grant.platform).replace(/[^a-z0-9-]/gi, '');
  const arch = String(grant.arch).replace(/[^a-z0-9_-]/gi, '');
  const version = String(grant.version).replace(/[^a-z0-9.+-]/gi, '');
  return `cactos-ide-${version}-${platform}-${arch}${extension}`;
}
