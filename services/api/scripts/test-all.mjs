// Roda a suíte da API nos dois bancos: SQLite (padrão) e Postgres de verdade (PGlite).
// `--postgres-only` roda apenas a integração em Postgres.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const run = (label, target, env = {}) => {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(process.execPath, ['--test', target], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

if (!process.argv.includes('--postgres-only')) run('SQLite — suíte completa', 'src/*.test.mjs');
run('Postgres — integração completa', 'src/server.integration.test.mjs', {
  CACTOS_TEST_BACKEND: 'postgres',
});
