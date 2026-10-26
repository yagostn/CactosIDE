import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateTauriUpdaterManifest } from '../services/api/src/release-manifest.mjs';

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/validate-updater-manifest.mjs <updater.json>');
  process.exit(2);
}

let value;
try {
  value = JSON.parse(readFileSync(resolve(file), 'utf8'));
} catch (error) {
  console.error(`Manifesto do updater inválido: ${error.message}`);
  process.exit(1);
}

const result = validateTauriUpdaterManifest(value, {
  production: process.env.NODE_ENV === 'production',
});
if (!result.valid) {
  console.error(`Manifesto do updater inválido:\n- ${result.errors.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `Manifesto do updater válido: ${result.manifest.version} (${Object.keys(result.manifest.platforms).length} target(s))`,
);
