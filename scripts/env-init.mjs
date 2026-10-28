#!/usr/bin/env node
// pnpm env:init — cria os arquivos de ambiente que FALTAM a partir dos .env.example. Nunca sobrescreve nada existente.
// Para a API gera chaves de criptografia ALEATÓRIAS e LOCAIS (nunca copia valores de outros ambientes) e não as exibe.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const targets = [
  { example: 'apps/desktop/.env.example', file: 'apps/desktop/.env.local', label: 'desktop' },
  { example: 'apps/web/.env.example', file: 'apps/web/.env.local', label: 'web (landing + admin)' },
  {
    example: 'services/api/.env.example',
    file: 'services/api/.env',
    label: 'API',
    keys: ['CACTOS_TASKHUB_TOKEN_KEY', 'CACTOS_ADMIN_MFA_ENCRYPTION_KEY'],
  },
];

for (const { example, file, label, keys } of targets) {
  const destination = join(root, file);
  if (existsSync(destination)) {
    console.log(` ↷ ${file} já existe — preservado (${label}).`);
    continue;
  }
  const source = join(root, example);
  if (!keys) {
    copyFileSync(source, destination);
    console.log(` ✔ ${file} criado a partir de ${example} (${label}).`);
    continue;
  }
  let text = readFileSync(source, 'utf8');
  for (const key of keys)
    text = text.replace(
      new RegExp(`^${key}=\\s*$`, 'm'),
      `${key}=${randomBytes(32).toString('hex')}`,
    );
  writeFileSync(destination, text, { mode: 0o600 });
  console.log(
    ` ✔ ${file} criado (${label}) com chaves de criptografia LOCAIS aleatórias (valores não exibidos).`,
  );
}
console.log(
  '\nPróximos passos: pnpm env:check  ·  pnpm dev:api:sqlite  ·  docs/development/ENVIRONMENT_SETUP.md',
);
