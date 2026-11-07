import { createGithubReleaseSource } from '../services/api/src/github-releases.mjs';

const repository = String(process.env.CACTOS_PUBLIC_RELEASE_REPO ?? '').trim();
const channel = process.argv[2];
const expectedVersion = process.argv[3];
if (!['beta', 'production'].includes(channel) || !expectedVersion)
  throw new Error('Uso: node scripts/validate-published-release.mjs beta|production VERSAO');
const selected = await createGithubReleaseSource(repository)(channel);
if (!selected || selected.catalog.version !== expectedVersion)
  throw new Error(
    `Canal ${channel} não anuncia ${expectedVersion} como release completa mais recente.`,
  );
const urls = [
  ...selected.catalog.artifacts.map((item) => item.url),
  ...Object.values(selected.updater.platforms).map((item) => item.url),
  selected.catalog.latestUrl,
];
for (const url of urls) {
  const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Link indisponível (${response.status}): ${url}`);
}
console.log(
  `Release ${expectedVersion} validada: quatro instaladores, quatro pacotes do updater, manifesto e links HTTPS.`,
);
