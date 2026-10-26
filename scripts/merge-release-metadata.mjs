import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { validateReleaseManifest } from '../services/api/src/release-manifest.mjs';

const args = parseArgs(process.argv.slice(2));
const inputDir = resolve(required(args, 'input-dir'));
const outputDir = resolve(required(args, 'output-dir'));
const baseUrl = String(process.env.CACTOS_RELEASE_BASE_URL ?? '').trim();
const metadataFiles = findMetadata(inputDir);
if (metadataFiles.length === 0)
  throw new Error(`Nenhum release-artifacts.json encontrado em ${inputDir}.`);
const updaterFiles = findUpdaterMetadata(inputDir);
if (baseUrl && new URL(baseUrl).protocol !== 'https:')
  throw new Error('CACTOS_RELEASE_BASE_URL precisa usar HTTPS.');

const documents = metadataFiles.map((path) => JSON.parse(readFileSync(path, 'utf8')));
const version = documents[0]?.version;
if (!version) throw new Error('Metadados sem versão.');
const artifacts = documents
  .flatMap((document) => document.artifacts ?? [])
  .map((artifact) => ({
    ...artifact,
    // O caminho publicado é platform/arch/basename; não carregue o layout interno do bundle Tauri.
    file: `${artifact.platform}/${artifact.arch}/${basename(artifact.file)}`,
  }));
const seen = new Set();
for (const artifact of artifacts) {
  if (artifact.version !== version)
    throw new Error(`Versões divergentes no artefato ${artifact.file ?? 'sem nome'}.`);
  const key = `${artifact.platform}:${artifact.arch}:${artifact.kind}`;
  if (seen.has(key)) throw new Error(`Artefato duplicado: ${key}`);
  seen.add(key);
  if (baseUrl)
    artifact.url = new URL(
      `${artifact.platform}/${artifact.arch}/${encodeURIComponent(basename(artifact.file))}`,
      ensureTrailingSlash(baseUrl),
    ).toString();
}

mkdirSync(outputDir, { recursive: true });
const metadata = { version, generatedAt: new Date().toISOString(), artifacts };
writeFileSync(join(outputDir, 'release-artifacts.json'), `${JSON.stringify(metadata, null, 2)}\n`);
writeFileSync(
  join(outputDir, 'checksums.sha256'),
  `${artifacts.map((artifact) => `${artifact.sha256}  ${artifact.file}`).join('\n')}\n`,
);

const manifestArtifacts = artifacts.map(
  ({ platform, arch, kind, version: artifactVersion, url, sha256, size }) => ({
    platform,
    arch,
    kind,
    version: artifactVersion,
    url,
    sha256,
    size,
  }),
);
if (manifestArtifacts.every((artifact) => artifact.url)) {
  const result = validateReleaseManifest(
    { version, artifacts: manifestArtifacts },
    { production: true },
  );
  if (!result.valid)
    throw new Error(`Manifesto de release inválido:\n- ${result.errors.join('\n- ')}`);
  writeFileSync(join(outputDir, 'manifest.json'), `${JSON.stringify(result.manifest, null, 2)}\n`);
  console.log(`Manifesto unificado gerado em ${outputDir} (${artifacts.length} artefato(s)).`);
} else {
  console.log(
    `Metadados unificados em ${outputDir}; manifesto não gerado porque não há URLs HTTPS configuradas.`,
  );
}

const updaterArtifacts = updaterFiles.flatMap((path) => {
  const document = JSON.parse(readFileSync(path, 'utf8'));
  if (document.version !== version)
    throw new Error(`Versões divergentes no metadado do updater ${path}.`);
  return (document.artifacts ?? []).map((artifact) => ({
    ...artifact,
    platform: document.platform,
    arch: document.arch,
  }));
});
const updaterTargets = new Set();
for (const artifact of updaterArtifacts) {
  if (updaterTargets.has(artifact.target))
    throw new Error(`Target do updater duplicado: ${artifact.target}.`);
  updaterTargets.add(artifact.target);
  if (!artifact.signature)
    throw new Error(`Assinatura ausente para o target do updater ${artifact.target}.`);
  if (baseUrl)
    artifact.url = new URL(
      `${artifact.platform}/${artifact.arch}/${encodeURIComponent(basename(artifact.file))}`,
      ensureTrailingSlash(baseUrl),
    ).toString();
}
if (updaterArtifacts.length > 0 && updaterArtifacts.every((artifact) => artifact.url)) {
  const platforms = Object.fromEntries(
    updaterArtifacts.map(({ target, url, signature }) => [target, { url, signature }]),
  );
  writeFileSync(
    join(outputDir, 'updater.json'),
    `${JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2)}\n`,
  );
  console.log(
    `Manifesto Tauri updater gerado em ${outputDir} (${updaterArtifacts.length} target(s)).`,
  );
} else if (updaterArtifacts.length > 0) {
  console.log(
    `Metadados do updater unificados em ${outputDir}; updater.json não gerado porque não há URLs HTTPS configuradas.`,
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

function findMetadata(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return findMetadata(path);
    return entry.isFile() && entry.name === 'release-artifacts.json' ? [path] : [];
  });
}

function findUpdaterMetadata(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return findUpdaterMetadata(path);
    return entry.isFile() && entry.name === 'updater-artifacts.json' ? [path] : [];
  });
}

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : `${value}/`;
}
