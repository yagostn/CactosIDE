import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseReleaseVersion } from '../services/api/src/github-releases.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(new URL(path, `file://${root}`), 'utf8');
const packageVersion = JSON.parse(read('apps/desktop/package.json')).version;
const tauriVersion = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json')).version;
const cargoVersion = read('apps/desktop/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1];
const lockVersion = read('apps/desktop/src-tauri/Cargo.lock').match(
  /name = "cactos-ide"\nversion = "([^"]+)"/,
)?.[1];
const tag = process.argv[2];
if (
  !parseReleaseVersion(packageVersion) ||
  [tauriVersion, cargoVersion, lockVersion].some((version) => version !== packageVersion)
)
  throw new Error(
    `Versões divergentes: package=${packageVersion}, Tauri=${tauriVersion}, Cargo=${cargoVersion}, lock=${lockVersion}`,
  );
if (tag && tag !== `v${packageVersion}`)
  throw new Error(`Tag ${tag} não corresponde ao app v${packageVersion}.`);
console.log(`Versão desktop consistente: ${packageVersion}`);
