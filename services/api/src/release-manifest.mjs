import { readFileSync } from 'node:fs';

const platforms = new Set(['macos', 'windows', 'linux']);
const architectures = new Set(['arm64', 'x64', 'aarch64', 'x86_64', 'universal']);
const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const sha256 = /^[a-f0-9]{64}$/i;
const updaterTarget = /^(?:linux|darwin|windows)-(?:x86_64|aarch64|i686|armv7)$/;

export function validateReleaseManifest(value, { production = false } = {}) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { valid: false, errors: ['manifest must be an object'] };
  if (typeof value.version !== 'string' || !semver.test(value.version))
    errors.push('version must be semantic version');
  if (!Array.isArray(value.artifacts) || value.artifacts.length === 0)
    errors.push('artifacts must be a non-empty array');
  const seen = new Set();
  const artifacts = [];
  for (const [index, artifact] of (Array.isArray(value.artifacts)
    ? value.artifacts
    : []
  ).entries()) {
    if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
      errors.push(`artifacts[${index}] must be an object`);
      continue;
    }
    const { platform, arch, kind, url, sha256: checksum, size } = artifact;
    const prefix = `artifacts[${index}]`;
    if (!platforms.has(platform)) errors.push(`${prefix}.platform is invalid`);
    if (!architectures.has(arch)) errors.push(`${prefix}.arch is invalid`);
    if (typeof kind !== 'string' || !/^[a-z0-9.-]{1,24}$/i.test(kind))
      errors.push(`${prefix}.kind is invalid`);
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      parsedUrl = null;
    }
    if (
      !parsedUrl ||
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      (production && parsedUrl.protocol !== 'https:')
    )
      errors.push(`${prefix}.url must be an HTTPS URL in production`);
    if (typeof checksum !== 'string' || !sha256.test(checksum))
      errors.push(`${prefix}.sha256 must be a SHA-256 hex digest`);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 0))
      errors.push(`${prefix}.size must be a non-negative integer`);
    if (
      typeof value.version === 'string' &&
      artifact.version !== undefined &&
      artifact.version !== value.version
    )
      errors.push(`${prefix}.version must match manifest version`);
    const key = `${platform}:${arch}:${kind}`;
    if (seen.has(key)) errors.push(`duplicate artifact ${key}`);
    seen.add(key);
    if (!errors.some((error) => error.startsWith(prefix)))
      artifacts.push({ ...artifact, version: artifact.version ?? value.version });
  }
  return errors.length
    ? { valid: false, errors }
    : { valid: true, manifest: { version: value.version, artifacts } };
}

export function readReleaseManifest(path, options = {}) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    const result = validateReleaseManifest(value, options);
    return result.valid ? result.manifest : null;
  } catch {
    return null;
  }
}

export function validateTauriUpdaterManifest(value, { production = false } = {}) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { valid: false, errors: ['updater manifest must be an object'] };
  if (typeof value.version !== 'string' || !semver.test(value.version))
    errors.push('version must be semantic version');
  if (value.notes !== undefined && typeof value.notes !== 'string')
    errors.push('notes must be a string');
  if (
    value.pub_date !== undefined &&
    (typeof value.pub_date !== 'string' || Number.isNaN(Date.parse(value.pub_date)))
  )
    errors.push('pub_date must be RFC 3339-compatible');
  if (!value.platforms || typeof value.platforms !== 'object' || Array.isArray(value.platforms))
    errors.push('platforms must be an object');
  const platforms = {};
  for (const [target, platform] of Object.entries(
    value.platforms && typeof value.platforms === 'object' ? value.platforms : {},
  )) {
    const prefix = `platforms.${target}`;
    if (!updaterTarget.test(target)) errors.push(`${prefix} target is invalid`);
    if (!platform || typeof platform !== 'object' || Array.isArray(platform)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(platform.url);
    } catch {
      parsedUrl = null;
    }
    if (
      !parsedUrl ||
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      (production && parsedUrl.protocol !== 'https:')
    )
      errors.push(`${prefix}.url must be an HTTPS URL in production`);
    if (typeof platform.signature !== 'string' || platform.signature.trim().length < 16)
      errors.push(`${prefix}.signature must contain the generated signature`);
    if (!errors.some((error) => error.startsWith(prefix)))
      platforms[target] = { url: platform.url, signature: platform.signature };
  }
  if (Object.keys(platforms).length === 0)
    errors.push('platforms must contain at least one valid target');
  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    manifest: {
      version: value.version,
      ...(value.notes !== undefined ? { notes: value.notes } : {}),
      ...(value.pub_date !== undefined ? { pub_date: value.pub_date } : {}),
      platforms,
    },
  };
}

export function readTauriUpdaterManifest(path, options = {}) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    const result = validateTauriUpdaterManifest(value, options);
    return result.valid ? result.manifest : null;
  } catch {
    return null;
  }
}
