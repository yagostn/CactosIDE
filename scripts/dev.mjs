#!/usr/bin/env node
// Executor de ambientes de desenvolvimento (multiplataforma: macOS, Windows, Linux — só Node, sem sintaxe de shell).
//   node scripts/dev.mjs desktop staging|local   → Tauri dev apontando para a API de staging ou local
//   node scripts/dev.mjs web     staging|local   → landing/console admin (Vite) apontando para staging ou local
//   node scripts/dev.mjs api     sqlite|postgres → API local com SQLite ou PostgreSQL local
// Não imprime valores secretos, não copia credenciais e nunca aponta o desenvolvimento para o banco do staging.
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  DEFAULT_API_PORT,
  DESKTOP_DEV_ORIGIN,
  OAUTH_GROUPS,
  STAGING_API_URL,
  WEB_DEV_ORIGINS,
  WEB_DEV_PORTS,
  apiPortOf,
  checkEnvironment,
  hasErrors,
  localApiUrl,
  parseDotenv,
} from './env-lib.mjs';

const root = join(import.meta.dirname, '..');
const [target, mode] = process.argv.slice(2);
const MODES = {
  desktop: ['staging', 'local'],
  web: ['staging', 'local'],
  api: ['sqlite', 'postgres'],
};

if (!MODES[target]?.includes(mode)) {
  console.error(
    'Uso: node scripts/dev.mjs desktop|web staging|local   ou   node scripts/dev.mjs api sqlite|postgres',
  );
  process.exit(2);
}

const readEnvFile = (relative) => {
  const path = join(root, relative);
  return existsSync(path) ? parseDotenv(readFileSync(path, 'utf8')) : {};
};
const fail = (lines) => {
  for (const line of lines) console.error(` ✖ ${line}`);
  process.exit(1);
};
const report = (results) => {
  for (const entry of results.filter((e) => e.level === 'aviso'))
    console.warn(` ⚠ [${entry.scope}] ${entry.message}`);
  const errors = results.filter((e) => e.level === 'erro');
  if (errors.length) fail(errors.map((e) => `[${e.scope}] ${e.message}`));
};

function run(command, args, { cwd, env, shell = false }) {
  if (process.env.CACTOS_DEV_DRY_RUN === '1') {
    // Teste/diagnóstico: mostra o comando e as variáveis PÚBLICAS/não secretas que seriam usadas, sem iniciar nada.
    console.log(
      `DRY-RUN comando: ${command === process.execPath ? 'node' : command} ${args.join(' ')} (cwd=${cwd === root ? '.' : cwd.replace(root, '.')})`,
    );
    for (const name of [
      'VITE_CACTOS_API_URL',
      'CACTOS_API_PORT',
      'CACTOS_API_HOST',
      'CACTOS_API_DATABASE',
      'CACTOS_ALLOWED_ORIGINS',
      'CACTOS_DESKTOP_EXTRA_ORIGINS',
      'CACTOS_WEB_BASE_URL',
    ])
      if (env[name] !== undefined && env[name] !== '') console.log(`DRY-RUN ${name}=${env[name]}`);
    console.log(
      `DRY-RUN banco: ${String(env.DATABASE_URL ?? '').trim() ? 'PostgreSQL (DATABASE_URL definida)' : 'SQLite'}`,
    );
    process.exit(0);
  }
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', shell });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  child.on('error', (error) => fail([`Não foi possível iniciar "${command}": ${error.message}`]));
}

// O Vite escuta em "localhost" (pode ser só ::1 ou só 127.0.0.1): a porta só é livre se IPv4 E IPv6 estiverem livres.
const canListen = (port, host) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', (error) => resolve(error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT'));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
const portIsFree = async (port) => (await canListen(port, '127.0.0.1')) && (await canListen(port, '::1'));

async function healthy(url) {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

// Variável vazia (ex.: linhas em branco copiadas do .env.example) conta como NÃO definida e não apaga o padrão.
const nonEmpty = (vars) =>
  Object.fromEntries(
    Object.entries(vars).filter(([, value]) => value !== undefined && String(value).trim() !== ''),
  );
const apiDotenv = readEnvFile('services/api/.env');

if (target === 'api') {
  // Precedência: ambiente do shell > services/api/.env > padrões de desenvolvimento deste script.
  const defaults = {
    NODE_ENV: 'development',
    CACTOS_API_HOST: '127.0.0.1',
    CACTOS_API_PORT: String(DEFAULT_API_PORT),
    CACTOS_ALLOWED_ORIGINS: WEB_DEV_ORIGINS.join(','),
    CACTOS_DESKTOP_EXTRA_ORIGINS: DESKTOP_DEV_ORIGIN,
    CACTOS_WEB_BASE_URL: 'http://localhost:5173',
    CACTOS_ADMIN_MFA_REQUIRED: 'false',
  };
  const env = { ...defaults, ...nonEmpty(apiDotenv), ...nonEmpty(process.env) };
  if (mode === 'sqlite') {
    env.DATABASE_URL = ''; // vazio = SQLite, mesmo que exista DATABASE_URL no .env ou no shell
    env.CACTOS_API_DATABASE = env.CACTOS_API_DATABASE || './data/cactos-dev.sqlite3';
  } else if (!String(env.DATABASE_URL ?? '').trim()) {
    fail([
      'DATABASE_URL não definida. Para PostgreSQL local defina em services/api/.env, por exemplo: DATABASE_URL=postgres://usuario:senha@127.0.0.1:5432/cactos_dev (veja docs/development/ENVIRONMENT_SETUP.md).',
    ]);
  }
  // Callback OAuth local derivado SOMENTE quando o par ID+secret existe e o redirect não foi definido.
  const port = apiPortOf(env) ?? DEFAULT_API_PORT;
  const derived = [];
  for (const group of OAUTH_GROUPS) {
    if (
      env[`${group.prefix}_CLIENT_ID`] &&
      env[`${group.prefix}_CLIENT_SECRET`] &&
      !env[`${group.prefix}_REDIRECT_URI`]
    ) {
      env[`${group.prefix}_REDIRECT_URI`] = `http://127.0.0.1:${port}${group.path}`;
      derived.push(
        `${group.label}: cadastre no provedor o callback http://127.0.0.1:${port}${group.path}`,
      );
    }
  }
  report(
    checkEnvironment({
      target: 'api',
      mode: 'local',
      files: { api: env, present: { api: true } },
      env: {},
    }),
  );
  console.log(
    `\n API local (${mode === 'sqlite' ? 'SQLite' : 'PostgreSQL local'}) em http://127.0.0.1:${port}`,
  );
  for (const group of OAUTH_GROUPS) {
    const configured = ['CLIENT_ID', 'CLIENT_SECRET', 'REDIRECT_URI'].every(
      (suffix) => env[`${group.prefix}_${suffix}`],
    );
    console.log(
      ` ${configured ? '✔' : 'ℹ'} OAuth ${group.label}: ${configured ? 'configurado' : 'não configurado (responde oauth_not_configured)'}`,
    );
  }
  for (const note of derived) console.log(` ℹ ${note}`);
  console.log('');
  run(process.execPath, ['--watch', 'src/server.mjs'], { cwd: join(root, 'services/api'), env });
} else {
  const apiUrlRaw =
    mode === 'staging'
      ? STAGING_API_URL
      : localApiUrl({
          ...nonEmpty(apiDotenv),
          ...nonEmpty({ CACTOS_API_PORT: process.env.CACTOS_API_PORT, PORT: process.env.PORT }),
        });
  // A landing (navegador) precisa do MESMO "site" da API para o cookie de sessão ser enviado:
  // localhost ↔ localhost (127.0.0.1 seria outro site e o login não persistiria).
  const apiUrl = target === 'web' && mode === 'local' ? apiUrlRaw.replace('127.0.0.1', 'localhost') : apiUrlRaw;
  const appKey = target;
  const apiEffective = {
    ...nonEmpty(apiDotenv),
    ...nonEmpty({ CACTOS_API_PORT: process.env.CACTOS_API_PORT, PORT: process.env.PORT }),
  };
  const files = {
    [appKey]: readEnvFile(`apps/${target}/.env.local`),
    api: apiEffective,
    present: { [appKey]: true, api: existsSync(join(root, 'services/api/.env')) },
  };
  report(checkEnvironment({ target, mode, files, env: { VITE_CACTOS_API_URL: apiUrl } }));
  console.log(
    `\n ${target === 'desktop' ? 'Desktop (Tauri)' : 'Landing + console admin (/admin)'} → API de ${mode === 'staging' ? 'STAGING (Heroku)' : 'desenvolvimento LOCAL'}: ${apiUrl}`,
  );
  if (!(await healthy(apiUrl))) {
    console.warn(
      mode === 'local'
        ? ` ⚠ A API local não respondeu em ${apiUrl}. Em outro terminal rode: pnpm dev:api:sqlite`
        : ` ⚠ A API de staging não respondeu agora (rede/dormindo?). O app abrirá, mas login e integrações falharão até ela voltar.`,
    );
  } else console.log(' ✔ API respondeu em /api/health');
  let webPort = WEB_DEV_PORTS[0];
  if (target === 'web') {
    webPort = undefined;
    for (const port of WEB_DEV_PORTS)
      if (await portIsFree(port)) {
        webPort = port;
        break;
      }
    if (!webPort)
      fail([
        `As portas ${WEB_DEV_PORTS.join(', ')} estão ocupadas. Libere uma (a API local só aceita essas origens de desenvolvimento).`,
      ]);
    if (webPort !== WEB_DEV_PORTS[0])
      console.warn(
        ` ⚠ A porta ${WEB_DEV_PORTS[0]} está ocupada; usando ${webPort}. A API local aceita ${WEB_DEV_PORTS.join('/')}.`,
      );
    console.log(
      ` ℹ Landing: http://localhost:${webPort} · Console administrativo: http://localhost:${webPort}/admin`,
    );
  }
  console.log('');
  // A landing local usa proxy same-origin para /api. A chamada direta ao host do
  // Heroku falha no preflight CORS e impede que cookies de sessão funcionem em localhost.
  const webUsesProxy = target === 'web';
  const env = {
    ...process.env,
    VITE_CACTOS_API_URL: webUsesProxy ? '' : apiUrl,
    VITE_CACTOS_API_PROXY_TARGET: webUsesProxy ? apiUrl : '',
    VITE_CACTOS_API_PROXY_ORIGIN: webUsesProxy
      ? apiEffective.CACTOS_WEB_BASE_URL || (mode === 'staging' ? 'https://cactoside.vercel.app' : '')
      : '',
  };
  const args =
    target === 'desktop'
      ? ['--filter', '@cactos-ide/desktop', 'tauri', 'dev']
      : ['--filter', '@cactos-ide/web', 'dev', '--port', String(webPort), '--strictPort'];
  run('pnpm', args, { cwd: root, env, shell: process.platform === 'win32' });
}
