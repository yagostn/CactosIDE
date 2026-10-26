import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateReleaseManifest } from '../services/api/src/release-manifest.mjs';

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/validate-release-manifest.mjs <manifest.json>');
  process.exit(2);
}

let value;
try {
  value = JSON.parse(readFileSync(resolve(file), 'utf8'));
} catch (error) {
  console.error(`Manifesto inválido: ${error.message}`);
  process.exit(1);
}

const result = validateReleaseManifest(value, { production: process.env.NODE_ENV === 'production' });
if (!result.valid) {
  console.error(`Manifesto inválido:\n- ${result.errors.join('\n- ')}`);
  process.exit(1);
}
console.log(`Manifesto válido: ${result.manifest.version} (${result.manifest.artifacts.length} artefatos)`);
