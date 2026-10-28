#!/usr/bin/env node
// pnpm env:check [--target all|desktop|web|api] [--mode local|staging]
// Valida os arquivos .env do monorepo e o ambiente. Offline (não acessa serviços), sem imprimir valores secretos.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { checkEnvironment, hasErrors, parseDotenv } from './env-lib.mjs';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

export function loadFiles() {
  const read = (relative) => {
    const path = join(root, relative);
    return existsSync(path) ? parseDotenv(readFileSync(path, 'utf8')) : null;
  };
  const files = {
    root: read('.env.local') ?? {},
    desktop: read('apps/desktop/.env.local') ?? {},
    web: read('apps/web/.env.local') ?? {},
    api: read('services/api/.env') ?? {},
  };
  files.present = {
    desktop: existsSync(join(root, 'apps/desktop/.env.local')),
    web: existsSync(join(root, 'apps/web/.env.local')),
    api: existsSync(join(root, 'services/api/.env')),
  };
  return files;
}

export function trackedFiles() {
  const result = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.split('\n').filter(Boolean) : [];
}

export function runCheck({ target = 'all', mode = null, env = process.env } = {}) {
  return checkEnvironment({ target, mode, files: loadFiles(), env, tracked: trackedFiles() });
}

export function printReport(results, { target, mode }) {
  const icon = { ok: '✔', info: 'ℹ', aviso: '⚠', erro: '✖' };
  console.log(
    `\nValidação de ambiente — alvo: ${target}${mode ? `, modo: ${mode}` : ''} (offline; valores secretos nunca são exibidos)\n`,
  );
  for (const entry of results)
    console.log(` ${icon[entry.level]} [${entry.scope}] ${entry.message}`);
  const errors = results.filter((entry) => entry.level === 'erro').length;
  const warnings = results.filter((entry) => entry.level === 'aviso').length;
  console.log(
    `\nResultado: ${errors} erro(s), ${warnings} aviso(s).${errors ? ' Corrija os erros antes de continuar.' : ''}\n`,
  );
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('env-check.mjs')) {
  const target = option('target', 'all');
  const mode = option('mode', null);
  if (
    !['all', 'desktop', 'web', 'api'].includes(target) ||
    (mode && !['local', 'staging'].includes(mode))
  ) {
    console.error('Uso: pnpm env:check [--target all|desktop|web|api] [--mode local|staging]');
    process.exit(2);
  }
  const results = runCheck({ target, mode });
  printReport(results, { target, mode });
  process.exit(hasErrors(results) ? 1 : 0);
}
