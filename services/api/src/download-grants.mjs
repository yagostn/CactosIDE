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
