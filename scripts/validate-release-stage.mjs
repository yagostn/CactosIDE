import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseReleaseVersion } from '../services/api/src/github-releases.mjs';
import { validateTauriUpdaterManifest } from '../services/api/src/release-manifest.mjs';

const stage = resolve(process.argv[2] ?? 'release-stage');
const tag = String(process.argv[3] ?? '').trim();
const repository = String(process.env.CACTOS_PUBLIC_RELEASE_REPO ?? '').trim();
const verifySignatures = process.env.CACTOS_VERIFY_SIGNATURES === 'true';
const publicKey = String(process.env.CACTOS_UPDATER_PUBLIC_KEY ?? '').trim();
const parsed = parseReleaseVersion(tag);

if (!parsed || tag !== `v${parsed.version}`)
  throw new Error('Informe uma tag exata no formato vX.Y.Z ou vX.Y.Z-beta.N.');
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
  throw new Error('CACTOS_PUBLIC_RELEASE_REPO inválido.');
if (verifySignatures && !publicKey)
  throw new Error('CACTOS_UPDATER_PUBLIC_KEY é obrigatório para verificar assinaturas.');

const version = parsed.version;
const targets = [
  ['darwin-aarch64', 'tar.gz'],
  ['darwin-x86_64', 'tar.gz'],
  ['windows-x86_64', 'exe'],
  ['linux-x86_64', 'AppImage'],
];
const installers = [
  `Cactos-IDE_${version}_macos-arm64.dmg`,
  `Cactos-IDE_${version}_macos-x64.dmg`,
  `Cactos-IDE_${version}_windows-x64.exe`,
  `Cactos-IDE_${version}_windows-x64.msi`,
  `Cactos-IDE_${version}_linux-x64.AppImage`,
  `Cactos-IDE_${version}_linux-x64.deb`,
];
const updaterFiles = targets.map(
  ([target, extension]) => `Cactos-IDE_${version}_${target}_updater.${extension}`,
);
const payloadFiles = [...installers, ...updaterFiles, 'latest.json'].sort();
const expectedFiles = [...payloadFiles, 'SHA256SUMS.txt'].sort();
const actualFiles = readdirSync(stage)
  .filter((name) => statSync(join(stage, name)).isFile())
  .sort();

if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles))
  throw new Error(`Conteúdo inesperado no stage: ${actualFiles.join(', ')}`);

const checksumLines = readFileSync(join(stage, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
const checksums = new Map();
for (const line of checksumLines) {
  const match = line.match(/^([a-f0-9]{64})  ([^/\\]+)$/i);
  if (!match || checksums.has(match[2])) throw new Error('SHA256SUMS.txt inválido ou duplicado.');
  checksums.set(match[2], match[1].toLowerCase());
}
if (JSON.stringify([...checksums.keys()].sort()) !== JSON.stringify(payloadFiles))
  throw new Error('SHA256SUMS.txt não cobre exatamente os arquivos esperados.');
for (const name of payloadFiles) {
  const digest = createHash('sha256')
    .update(readFileSync(join(stage, name)))
    .digest('hex');
  if (checksums.get(name) !== digest) throw new Error(`Checksum divergente: ${name}`);
}

const manifestValue = JSON.parse(readFileSync(join(stage, 'latest.json'), 'utf8'));
const manifestResult = validateTauriUpdaterManifest(manifestValue, { production: true });
if (!manifestResult.valid || manifestResult.manifest.version !== version)
  throw new Error(`latest.json inválido para ${version}.`);
if (Object.keys(manifestResult.manifest.platforms).length !== targets.length)
  throw new Error('latest.json precisa conter exatamente quatro targets.');

for (const [target, extension] of targets) {
  const name = `Cactos-IDE_${version}_${target}_updater.${extension}`;
  const platform = manifestResult.manifest.platforms[target];
  const expectedUrl = `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(name)}`;
  if (!platform || platform.url !== expectedUrl)
    throw new Error(`URL do updater divergente para ${target}.`);
  if (verifySignatures) verifySignature(join(stage, name), platform.signature, target);
}

console.log(
  `Stage ${tag} validado: seis instaladores, quatro pacotes do updater, checksums e assinaturas.`,
);

function verifySignature(packagePath, encodedSignature, target) {
  const directory = mkdtempSync(join(tmpdir(), 'cactos-stage-signature-'));
  const keyPath = join(directory, 'public.key');
  const signaturePath = join(directory, 'package.sig');
  const signature = Buffer.from(encodedSignature, 'base64').toString('utf8');
  const key = Buffer.from(publicKey, 'base64').toString('utf8');
  const trusted = signature.split('\n').find((line) => line.startsWith('trusted comment: '));
  if (!trusted?.slice('trusted comment: '.length).split('\t').includes(`version:${version}`))
    throw new Error(`Assinatura sem versão vinculada: ${target}.`);
  writeFileSync(keyPath, key, { mode: 0o600 });
  writeFileSync(signaturePath, signature, { mode: 0o600 });
  try {
    const result = spawnSync(
      'minisign',
      ['-V', '-m', packagePath, '-p', keyPath, '-x', signaturePath],
      { encoding: 'utf8' },
    );
    if (result.status !== 0)
      throw new Error(
        `Assinatura inválida para ${target}: ${result.stderr || result.error?.message || 'minisign falhou'}`,
      );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
