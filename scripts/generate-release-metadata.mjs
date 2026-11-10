import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateReleaseManifest } from '../services/api/src/release-manifest.mjs';

const args = parseArgs(process.argv.slice(2));
const bundleDir = resolve(required(args, 'bundle-dir'));
const outputDir = resolve(args['output-dir'] ?? join(bundleDir, '..', 'metadata'));
const platform = required(args, 'platform');
const arch = required(args, 'arch');
const version = args.version ?? readTauriVersion();
const baseUrl = String(process.env.CACTOS_RELEASE_BASE_URL ?? '').trim();

if (!['macos', 'windows', 'linux'].includes(platform))
  throw new Error(`Plataforma inválida: ${platform}`);
if (!['arm64', 'x64', 'aarch64', 'x86_64', 'universal'].includes(arch))
  throw new Error(`Arquitetura inválida: ${arch}`);
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))
  throw new Error(`Versão inválida: ${version}`);
if (baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('CACTOS_RELEASE_BASE_URL precisa usar HTTPS.');
}

const files = collectInstallers(bundleDir);
if (files.length === 0) throw new Error(`Nenhum instalador encontrado em ${bundleDir}.`);
const updaterFiles = collectUpdaterArtifacts(bundleDir, platform);
if (process.env.TAURI_SIGNING_PRIVATE_KEY && updaterFiles.length === 0) {
  throw new Error(
    'Nenhum bundle do updater Tauri (.app.tar.gz, -setup.exe ou .AppImage.tar.gz) foi encontrado no build assinado.',
  );
}

mkdirSync(outputDir, { recursive: true });
const artifacts = files.map((file) => {
  const checksum = sha256(file.path);
  const kind = kindFor(file.name);
  const artifact = {
    platform,
    arch,
    kind,
    version,
    file: relative(bundleDir, file.path).split('\\').join('/'),
    sha256: checksum,
    size: statSync(file.path).size,
  };
  if (baseUrl)
    artifact.url = new URL(
      `${platform}/${arch}/${encodeURIComponent(file.name)}`,
      ensureTrailingSlash(baseUrl),
    ).toString();
  return artifact;
});

const metadata = {
  version,
  generatedAt: new Date().toISOString(),
  platform,
  arch,
  artifacts,
};
writeFileSync(join(outputDir, 'release-artifacts.json'), `${JSON.stringify(metadata, null, 2)}\n`);
writeFileSync(
  join(outputDir, 'checksums.sha256'),
  `${artifacts.map((artifact) => `${artifact.sha256}  ${artifact.file}`).join('\n')}\n`,
);

const updaterMetadata = {
  version,
  generatedAt: new Date().toISOString(),
  platform,
  arch,
  artifacts: updaterFiles.map((file) => {
    const signaturePath = `${file.path}.sig`;
    let signature = null;
    try {
      signature = readFileSync(signaturePath, 'utf8').trim();
    } catch {
      /* o build sem assinatura não habilita o updater */
    }
    if (process.env.TAURI_SIGNING_PRIVATE_KEY && !signature)
      throw new Error(`Assinatura ausente para ${file.name}.`);
    const artifact = {
      target: updaterTarget(platform, arch),
      file: relative(bundleDir, file.path).split('\\').join('/'),
      sha256: sha256(file.path),
      size: statSync(file.path).size,
      signature,
    };
    if (baseUrl)
      artifact.url = new URL(
        `${platform}/${arch}/${encodeURIComponent(file.name)}`,
        ensureTrailingSlash(baseUrl),
      ).toString();
    return artifact;
  }),
};
writeFileSync(
  join(outputDir, 'updater-artifacts.json'),
  `${JSON.stringify(updaterMetadata, null, 2)}\n`,
);

if (baseUrl) {
  const manifest = {
    version,
    artifacts: artifacts.map(
      ({
        platform: itemPlatform,
        arch: itemArch,
        kind,
        version: itemVersion,
        url,
        sha256: checksum,
        size,
      }) => ({
        platform: itemPlatform,
        arch: itemArch,
        kind,
        version: itemVersion,
        url,
        sha256: checksum,
        size,
      }),
    ),
  };
  const result = validateReleaseManifest(manifest, { production: true });
  if (!result.valid)
    throw new Error(`Manifesto de release inválido:\n- ${result.errors.join('\n- ')}`);
  writeFileSync(join(outputDir, 'manifest.json'), `${JSON.stringify(result.manifest, null, 2)}\n`);
  console.log(
    `Metadados e manifesto HTTPS gerados em ${outputDir} (${artifacts.length} artefato(s)).`,
  );
} else {
  console.log(
    `Checksums e metadados gerados em ${outputDir} (${artifacts.length} artefato(s)); manifesto não gerado porque CACTOS_RELEASE_BASE_URL não foi configurada.`,
  );
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith('--')) throw new Error(`Argumento inválido: ${value}`);
    const key = value.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith('--')) throw new Error(`Valor ausente para --${key}`);
    parsed[key] = next;
    index += 1;
  }
  return parsed;
}

function required(parsed, key) {
  const value = String(parsed[key] ?? '').trim();
  if (!value) throw new Error(`Argumento obrigatório ausente: --${key}`);
  return value;
}

function readTauriVersion() {
  const path = fileURLToPath(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')).version;
}

function collectInstallers(directory) {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return collectInstallers(path);
      if (!entry.isFile() || !/\.(dmg|msi|exe|appimage|deb)$/i.test(entry.name)) return [];
      return [{ path, name: basename(path) }];
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

function collectUpdaterArtifacts(directory, platform) {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return collectUpdaterArtifacts(path, platform);
      if (
        !entry.isFile() ||
        !(
          (platform === 'windows' && /-setup\.exe$/i.test(entry.name)) ||
          (platform === 'macos' && /\.app\.tar\.gz$/i.test(entry.name)) ||
          (platform === 'linux' && /\.AppImage\.tar\.gz$/i.test(entry.name))
        )
      )
        return [];
      return [{ path, name: basename(path) }];
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

function updaterTarget(platform, arch) {
  const os = platform === 'macos' ? 'darwin' : platform;
  const normalizedArch = arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x86_64' : arch;
  return `${os}-${normalizedArch}`;
}

function kindFor(name) {
  const extension = name.split('.').pop()?.toLowerCase();
  return extension === 'appimage' ? 'appimage' : (extension ?? 'installer');
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : `${value}/`;
}
