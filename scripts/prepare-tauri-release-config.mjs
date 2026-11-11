import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const publicKey = String(process.env.CACTOS_UPDATER_PUBLIC_KEY ?? '').trim();
const endpoint = String(process.env.CACTOS_UPDATER_ENDPOINT ?? '').trim();
const privateKey = String(process.env.TAURI_SIGNING_PRIVATE_KEY ?? '').trim();
const appleSigningIdentity = String(process.env.APPLE_SIGNING_IDENTITY ?? '').trim();
const windowsThumbprint = String(process.env.WINDOWS_CERTIFICATE_THUMBPRINT ?? '').trim();
const windowsTimestampUrl = String(process.env.WINDOWS_CERTIFICATE_TIMESTAMP_URL ?? '').trim();
const releaseEnvironment = String(process.env.CACTOS_RELEASE_ENV ?? 'production').trim();
const officialApiHostname = 'cactos-ide-api-staging-d4322b88bc0d.herokuapp.com';
// "developer-id": certificado e notarização Apple vêm dos secrets APPLE_*.
// "adhoc": assinatura ad-hoc gratuita, sem notarização (o macOS pede liberação na primeira abertura).
const macosSigning = String(process.env.CACTOS_MACOS_SIGNING ?? 'adhoc').trim();
const output = resolve(process.argv[2] ?? '/tmp/cactos-tauri-release.conf.json');
if (!publicKey || !endpoint)
  throw new Error('CACTOS_UPDATER_PUBLIC_KEY e CACTOS_UPDATER_ENDPOINT são obrigatórios.');
if (!privateKey) throw new Error('TAURI_SIGNING_PRIVATE_KEY é obrigatório para um build assinado.');
if (!['adhoc', 'developer-id'].includes(macosSigning))
  throw new Error('CACTOS_MACOS_SIGNING precisa ser "adhoc" ou "developer-id".');
if (!['production', 'staging', 'qa'].includes(releaseEnvironment))
  throw new Error('CACTOS_RELEASE_ENV precisa ser "production", "staging" ou "qa".');
if (macosSigning === 'developer-id' && !appleSigningIdentity)
  throw new Error('APPLE_SIGNING_IDENTITY é obrigatório para assinatura macOS Developer ID.');
const parsed = new URL(endpoint);
if (parsed.protocol !== 'https:') throw new Error('CACTOS_UPDATER_ENDPOINT precisa usar HTTPS.');
if (
  releaseEnvironment === 'production' &&
  ((parsed.hostname.includes('staging') && parsed.hostname !== officialApiHostname) ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname.endsWith('.test'))
) {
  throw new Error('O endpoint de staging/teste não autorizado não pode ser usado em um build de produção.');
}
const version = JSON.parse(
  readFileSync(new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
).version;
const channel = version.includes('-alpha.')
  ? 'alpha'
  : version.includes('-beta.')
    ? 'beta'
    : 'production';
if (!/\/api\/updates\/(?:alpha|beta|production)$/.test(parsed.pathname))
  throw new Error(
    'CACTOS_UPDATER_ENDPOINT deve terminar em /api/updates/alpha, /beta ou /production.',
  );
parsed.pathname = parsed.pathname.replace(/\/api\/updates\/(?:alpha|beta|production)$/, `/api/updates/${channel}`);
// O WiX exige major.minor.patch.build. 0.2.0-beta.2 vira 0.2.0.2 só no MSI.
const prereleaseNumber = version.match(/-(?:alpha|beta)\.(\d+)$/)?.[1];
const wixVersion = prereleaseNumber ? version.replace(/-(?:alpha|beta)\.\d+$/, `.${prereleaseNumber}`) : null;
if (prereleaseNumber && Number(prereleaseNumber) > 65535)
  throw new Error('O número da pré-release passa de 65535, limite do instalador MSI.');
const config = {
  bundle: { createUpdaterArtifacts: true },
  plugins: {
    updater: {
      pubkey: publicKey,
      endpoints: [parsed.toString()],
      requireSignedVersion: true,
      windows: { installMode: 'passive' },
    },
  },
};
config.bundle.macOS = {
  signingIdentity: macosSigning === 'adhoc' ? '-' : appleSigningIdentity,
};
if (wixVersion) config.bundle.windows = { wix: { version: wixVersion } };
if (windowsThumbprint) {
  if (!/^[a-fA-F0-9]{40}$/.test(windowsThumbprint))
    throw new Error(
      'WINDOWS_CERTIFICATE_THUMBPRINT precisa ser um thumbprint SHA-1 hexadecimal válido.',
    );
  if (!windowsTimestampUrl)
    throw new Error(
      'WINDOWS_CERTIFICATE_TIMESTAMP_URL é obrigatório quando a assinatura Windows está habilitada.',
    );
  let timestamp;
  try {
    timestamp = new URL(windowsTimestampUrl);
  } catch {
    throw new Error('WINDOWS_CERTIFICATE_TIMESTAMP_URL inválida.');
  }
  if (timestamp.protocol !== 'https:')
    throw new Error('WINDOWS_CERTIFICATE_TIMESTAMP_URL precisa usar HTTPS.');
  config.bundle.windows = {
    ...(config.bundle.windows ?? {}),
    certificateThumbprint: windowsThumbprint,
    digestAlgorithm: 'sha256',
    timestampUrl: timestamp.toString(),
  };
} else if (windowsTimestampUrl) {
  throw new Error('Não configure timestamp Windows sem certificado importado no runner.');
}
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
console.log(`Configuração de release gerada em ${output}`);
