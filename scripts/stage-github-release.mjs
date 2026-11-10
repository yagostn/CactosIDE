import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { installerName, parseReleaseVersion } from '../services/api/src/github-releases.mjs';
import { validateTauriUpdaterManifest } from '../services/api/src/release-manifest.mjs';

const input = resolve(process.argv[2] ?? 'release-input');
const output = resolve(process.argv[3] ?? 'release-stage');
const repository = String(process.env.CACTOS_PUBLIC_RELEASE_REPO ?? '').trim();
const verifySignatures = process.env.CACTOS_VERIFY_SIGNATURES === 'true';
const publicKey = String(process.env.CACTOS_UPDATER_PUBLIC_KEY ?? '').trim();
if (verifySignatures && !publicKey) throw new Error('CACTOS_UPDATER_PUBLIC_KEY é obrigatório para verificar assinaturas.');
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
  throw new Error('Configure CACTOS_PUBLIC_RELEASE_REPO como owner/repo público de binários.');
const metadataPaths = find(input, 'release-artifacts.json');
const updaterPaths = find(input, 'updater-artifacts.json');
if (metadataPaths.length !== 4 || updaterPaths.length !== 4)
  throw new Error('Exigidos quatro metadados de instalador e quatro metadados do updater.');
const documents = metadataPaths.map((path) => ({
  path,
  data: JSON.parse(readFileSync(path, 'utf8')),
}));
const version = documents[0].data.version;
if (!parseReleaseVersion(version)) throw new Error('Versão SemVer inválida.');
const platforms = new Map(
  documents.map((item) => [`${item.data.platform}:${item.data.arch}`, item]),
);
const expected = [
  ['macos', 'arm64', 'dmg', [], 'darwin-aarch64', 'tar.gz'],
  ['macos', 'x64', 'dmg', [], 'darwin-x86_64', 'tar.gz'],
  ['windows', 'x64', 'exe', ['msi'], 'windows-x86_64', 'exe'],
  ['linux', 'x64', 'appimage', ['deb'], 'linux-x86_64', 'AppImage'],
];
if (platforms.size !== 4) throw new Error('Plataforma duplicada ou ausente.');
mkdirSync(output, { recursive: true });
const checksums = [];
const manifestPlatforms = {};
for (const [platform, arch, kind, secondaryKinds, target, updaterExtension] of expected) {
  const item = platforms.get(`${platform}:${arch}`);
  if (!item || item.data.version !== version)
    throw new Error(`Metadados ausentes ou divergentes: ${platform}/${arch}.`);
  const artifact = item.data.artifacts?.find((entry) => entry.kind?.toLowerCase() === kind);
  if (
    !artifact ||
    item.data.artifacts.filter((entry) => entry.kind?.toLowerCase() === kind).length !== 1
  )
    throw new Error(`Instalador único ausente: ${platform}/${arch}/${kind}.`);
  const extension = kind === 'appimage' ? 'AppImage' : kind;
  const name = installerName(version, platform, arch, extension);
  stage(item.path, artifact, name);
  for (const secondaryKind of secondaryKinds) {
    const matches = item.data.artifacts?.filter(
      (entry) => entry.kind?.toLowerCase() === secondaryKind,
    );
    if (matches?.length !== 1)
      throw new Error(`Instalador secundário único ausente: ${platform}/${arch}/${secondaryKind}.`);
    stage(item.path, matches[0], installerName(version, platform, arch, secondaryKind));
  }
  const updaterItem = updaterPaths
    .map((path) => ({ path, data: JSON.parse(readFileSync(path, 'utf8')) }))
    .find(({ data }) => data.platform === platform && data.arch === arch);
  if (
    !updaterItem ||
    updaterItem.data.version !== version ||
    updaterItem.data.artifacts?.length !== 1
  )
    throw new Error(`Updater único ausente: ${platform}/${arch}.`);
  const updater = updaterItem.data.artifacts[0];
  if (
    updater.target !== target ||
    typeof updater.signature !== 'string' ||
    updater.signature.length < 16
  )
    throw new Error(`Target ou assinatura inválidos: ${target}.`);
  const updaterName = `Cactos-IDE_${version}_${target}_updater.${updaterExtension}`;
  if (verifySignatures) verifyUpdaterSignature(updaterItem.path, updater, version);
  stage(updaterItem.path, updater, updaterName);
  manifestPlatforms[target] = { url: assetUrl(updaterName), signature: updater.signature };
}
const latest = { version, pub_date: new Date().toISOString(), platforms: manifestPlatforms };
const valid = validateTauriUpdaterManifest(latest, { production: true });
if (!valid.valid || Object.keys(valid.manifest.platforms).length !== 4)
  throw new Error(`Manifesto inválido: ${valid.errors?.join('; ')}`);
const latestPath = join(output, 'latest.json');
writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`);
checksums.push(`${hash(latestPath)}  latest.json`);
writeFileSync(join(output, 'SHA256SUMS.txt'), `${checksums.join('\n')}\n`);
console.log(
  `Release v${version} preparada com seis instaladores, quatro pacotes assinados e latest.json em ${output}. Nenhuma publicação realizada.`,
);

function stage(metadataPath, artifact, name) {
  const source = join(dirname(dirname(metadataPath)), 'bundle', artifact.file);
  if (
    !statSync(source).isFile() ||
    hash(source) !== artifact.sha256 ||
    statSync(source).size !== artifact.size
  )
    throw new Error(`Checksum ou tamanho divergente: ${source}`);
  const target = join(output, name);
  copyFileSync(source, target);
  checksums.push(`${artifact.sha256}  ${name}`);
}
function verifyUpdaterSignature(metadataPath, artifact, appVersion) {
  const signature = Buffer.from(artifact.signature, 'base64').toString('utf8');
  const key = Buffer.from(publicKey, 'base64').toString('utf8');
  const trusted = signature.split('\n').find((line) => line.startsWith('trusted comment: '));
  if (!trusted?.slice('trusted comment: '.length).split('\t').includes(`version:${appVersion}`))
    throw new Error(`Assinatura sem versão vinculada: ${artifact.target}.`);
  const directory = join(output, '.signature-check');
  mkdirSync(directory, { recursive: true });
  const keyPath = join(directory, 'public.key');
  const signaturePath = join(directory, 'package.sig');
  writeFileSync(keyPath, key);
  writeFileSync(signaturePath, signature);
  try {
    const source = join(dirname(dirname(metadataPath)), 'bundle', artifact.file);
    const result = spawnSync('minisign', ['-V', '-m', source, '-p', keyPath, '-x', signaturePath], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`Assinatura inválida para ${artifact.target}: ${result.stderr || result.error?.message || 'minisign falhou'}`);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
function hash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function assetUrl(name) {
  return `https://github.com/${repository}/releases/download/v${version}/${encodeURIComponent(name)}`;
}
function find(directory, filename) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? find(path, filename) : entry.name === filename ? [path] : [];
  });
}
