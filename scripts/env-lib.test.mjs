import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STAGING_API_URL,
  checkEnvironment,
  classifyApiUrl,
  hasErrors,
  isValidKey32,
  parseDotenv,
} from './env-lib.mjs';

const root = join(import.meta.dirname, '..');
const base = {
  root: {},
  desktop: {},
  web: {},
  api: {},
  present: { desktop: true, web: true, api: true },
};
const run = (overrides, options = {}) =>
  checkEnvironment({ files: { ...base, ...overrides }, env: {}, tracked: [], ...options });
const errors = (results) =>
  results.filter((entry) => entry.level === 'erro').map((entry) => entry.message);
const text = (results) => results.map((entry) => entry.message).join('\n');
const KEY = 'ab'.repeat(32);

test('parseDotenv: comentários, aspas, export e linhas inválidas', () => {
  assert.deepEqual(
    parseDotenv(
      '# c\nA=1\nexport B="dois"\nC=\'três\'\nD=x # comentário\nlinha inválida\n=sem nome\n',
    ),
    { A: '1', B: 'dois', C: 'três', D: 'x' },
  );
});

test('classifica a URL da API: staging, local, personalizada e inválida', () => {
  assert.equal(classifyApiUrl(STAGING_API_URL), 'staging');
  assert.equal(classifyApiUrl('http://127.0.0.1:8787'), 'local');
  assert.equal(classifyApiUrl('http://localhost:3000'), 'local');
  assert.equal(classifyApiUrl('https://api.exemplo.com'), 'custom');
  assert.equal(classifyApiUrl('ftp://x'), 'invalid');
});

test('desktop/web: segredos em variáveis públicas e DATABASE_URL são ERROS', () => {
  const results = run(
    {
      desktop: {
        VITE_CACTOS_API_URL: STAGING_API_URL,
        VITE_GITHUB_CLIENT_SECRET: 'segredo-x',
        VITE_ADMIN_PASSWORD: 'senha-y',
        DATABASE_URL: 'postgres://u:p@localhost/db',
        CACTOS_TASKHUB_TOKEN_KEY: KEY,
      },
    },
    { target: 'desktop' },
  );
  const joined = errors(results).join('\n');
  assert.match(joined, /VITE_GITHUB_CLIENT_SECRET/);
  assert.match(joined, /VITE_ADMIN_PASSWORD/);
  assert.match(joined, /DATABASE_URL não pode existir no desktop/);
  assert.match(joined, /CACTOS_TASKHUB_TOKEN_KEY é uma variável de SERVIDOR/);
  assert.ok(
    !text(results).includes('segredo-x') &&
      !text(results).includes('senha-y') &&
      !text(results).includes(KEY),
    'valores secretos nunca aparecem',
  );
});

test('VITE_* com valor que parece credencial ou URL com usuário/senha é erro', () => {
  const results = run(
    {
      web: {
        VITE_CACTOS_API_URL: 'https://u:p@api.exemplo.com',
        VITE_CACTOS_WHATSAPP_URL: 'https://evil.example/x',
        VITE_OUTRA: 'gho_abcdefghijklmnopqrstuvwxyz1234',
      },
    },
    { target: 'web' },
  );
  const joined = errors(results).join('\n');
  assert.match(joined, /usuário\/senha embutidos/);
  assert.match(joined, /parece uma credencial/);
  assert.match(joined, /VITE_CACTOS_WHATSAPP_URL deve ser https:\/\/wa\.me/);
});

test('modo esperado × URL real, porta local divergente e http fora de localhost', () => {
  assert.match(
    errors(
      run(
        { desktop: { VITE_CACTOS_API_URL: 'http://127.0.0.1:8787' } },
        { target: 'desktop', mode: 'staging' },
      ),
    ).join(),
    /pedido é "staging".*"local"/,
  );
  assert.equal(
    hasErrors(
      run(
        { desktop: { VITE_CACTOS_API_URL: STAGING_API_URL } },
        { target: 'desktop', mode: 'staging' },
      ),
    ),
    false,
  );
  const mismatch = run(
    { web: { VITE_CACTOS_API_URL: 'http://127.0.0.1:3000' }, api: {} },
    { target: 'web' },
  );
  assert.match(text(mismatch), /porta 8787.*porta 3000/);
  assert.match(
    errors(
      run({ web: { VITE_CACTOS_API_URL: 'http://api.exemplo.com' } }, { target: 'web' }),
    ).join(),
    /http fora de localhost/,
  );
  assert.match(
    text(run({ desktop: {} }, { target: 'desktop' })),
    /VITE_CACTOS_API_URL não definida/,
  );
});

test('API: porta real (8787 por padrão), PORT do Heroku e porta inválida', () => {
  assert.match(
    text(run({}, { target: 'api' })),
    /Porta da API: 8787 \(padrão do código; não é 3000\)/,
  );
  assert.match(
    text(run({ api: { CACTOS_API_PORT: '9001' } }, { target: 'api' })),
    /Porta da API: 9001/,
  );
  assert.match(
    errors(run({ api: { CACTOS_API_PORT: 'abc' } }, { target: 'api' })).join(),
    /porta inválida|inválida/,
  );
});

test('API: banco — SQLite, PostgreSQL local OK, banco remoto/Heroku é erro no desenvolvimento', () => {
  assert.match(text(run({}, { target: 'api' })), /Banco: SQLite/);
  assert.equal(
    hasErrors(
      run({ api: { DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/dev' } }, { target: 'api' }),
    ),
    false,
  );
  const heroku = run(
    {
      api: { DATABASE_URL: 'postgres://u:senhasecreta@ec2-1-2-3-4.compute-1.amazonaws.com:5432/d' },
    },
    { target: 'api' },
  );
  assert.match(errors(heroku).join(), /banco REMOTO.*Heroku/);
  assert.ok(!text(heroku).includes('senhasecreta'));
  assert.match(
    errors(run({ api: { DATABASE_URL: 'mysql://x' } }, { target: 'api' })).join(),
    /não é uma URL postgres/,
  );
});

test('API: formato das chaves de 32 bytes e chaves repetidas', () => {
  assert.equal(isValidKey32(KEY), true);
  assert.equal(isValidKey32(Buffer.alloc(32, 7).toString('base64url')), true);
  assert.equal(isValidKey32('curta'), false);
  assert.match(
    errors(run({ api: { CACTOS_TASKHUB_TOKEN_KEY: 'curta' } }, { target: 'api' })).join(),
    /CACTOS_TASKHUB_TOKEN_KEY inválida/,
  );
  assert.match(
    errors(
      run(
        { api: { CACTOS_TASKHUB_TOKEN_KEY: KEY, CACTOS_ADMIN_MFA_ENCRYPTION_KEY: KEY } },
        { target: 'api' },
      ),
    ).join(),
    /são iguais/,
  );
});

test('OAuth: grupo incompleto, caminho errado, callback local e Apps do GitHub distintos', () => {
  const callback = (path) => `http://127.0.0.1:8787${path}`;
  const complete = (prefix, path) => ({
    [`${prefix}_CLIENT_ID`]: `id-${prefix}`,
    [`${prefix}_CLIENT_SECRET`]: `segredo-${prefix}`,
    [`${prefix}_REDIRECT_URI`]: callback(path),
  });
  const ok = run(
    {
      api: {
        ...complete('CACTOS_GOOGLE', '/api/auth/oauth/callback/google'),
        ...complete('CACTOS_GITHUB', '/api/auth/oauth/callback/github'),
        ...complete('CACTOS_TASKHUB_GITHUB', '/api/taskhub/oauth/callback/github'),
      },
    },
    { target: 'api' },
  );
  assert.equal(errors(ok).length, 0, errors(ok).join());
  assert.match(text(ok), /Google \(login\): configurado/);
  assert.ok(!text(ok).includes('segredo-'), 'o segredo nunca é impresso');

  assert.match(
    errors(run({ api: { CACTOS_GOOGLE_CLIENT_ID: 'x' } }, { target: 'api' })).join(),
    /Google \(login\): configuração INCOMPLETA — faltam CACTOS_GOOGLE_CLIENT_SECRET, CACTOS_GOOGLE_REDIRECT_URI/,
  );
  assert.match(
    errors(
      run(
        { api: complete('CACTOS_GITHUB', '/api/taskhub/oauth/callback/github') },
        { target: 'api' },
      ),
    ).join(),
    /GitHub \(login\): o callback deve terminar em \/api\/auth\/oauth\/callback\/github/,
  );
  assert.match(
    errors(
      run(
        {
          api: {
            ...complete('CACTOS_GITHUB', '/api/auth/oauth/callback/github'),
            CACTOS_GITHUB_REDIRECT_URI: 'http://x.com/api/auth/oauth/callback/github',
          },
        },
        { target: 'api' },
      ),
    ).join(),
    /http fora de localhost/,
  );
  const wrongPort = run(
    {
      api: {
        ...complete('CACTOS_GOOGLE', '/api/auth/oauth/callback/google'),
        CACTOS_API_PORT: '9100',
      },
    },
    { target: 'api' },
  );
  assert.match(
    text(wrongPort),
    /deve ser http:\/\/127\.0\.0\.1:9100\/api\/auth\/oauth\/callback\/google/,
  );
  const sameApp = run(
    {
      api: {
        CACTOS_GITHUB_CLIENT_ID: 'mesmo',
        CACTOS_TASKHUB_GITHUB_CLIENT_ID: 'mesmo',
        CACTOS_GITHUB_CLIENT_SECRET: 's',
        CACTOS_TASKHUB_GITHUB_CLIENT_SECRET: 's',
      },
    },
    { target: 'api' },
  );
  assert.match(errors(sameApp).join(), /MESMO Client ID/);
  assert.match(errors(sameApp).join(), /MESMO Client Secret/);
});

test('e-mail, CORS e bootstrap', () => {
  assert.match(
    errors(run({ api: { CACTOS_RESEND_API_KEY: 're_x' } }, { target: 'api' })).join(),
    /Resend exige/,
  );
  assert.match(
    errors(run({ api: { CACTOS_EMAIL_FROM: 'inválido' } }, { target: 'api' })).join(),
    /CACTOS_EMAIL_FROM/,
  );
  assert.equal(
    errors(
      run(
        {
          api: {
            CACTOS_RESEND_API_KEY: 're_x',
            CACTOS_EMAIL_FROM: 'Cactos <no-reply@exemplo.com>',
          },
        },
        { target: 'api' },
      ),
    ).length,
    0,
  );
  assert.match(
    errors(run({ api: { CACTOS_ALLOWED_ORIGINS: '*' } }, { target: 'api' })).join(),
    /contém "\*"/,
  );
  assert.match(
    errors(
      run({ api: { CACTOS_ALLOWED_ORIGINS: 'http://localhost:5173/caminho' } }, { target: 'api' }),
    ).join(),
    /não é uma origem válida/,
  );
  assert.match(
    text(run({ api: { CACTOS_ALLOWED_ORIGINS: 'https://app.exemplo.com' } }, { target: 'api' })),
    /não inclui a landing local/,
  );
  assert.match(
    errors(
      run(
        {
          api: {
            CACTOS_BOOTSTRAP_ADMIN_EMAIL: 'admin@exemplo.com',
            CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'curta',
          },
        },
        { target: 'api' },
      ),
    ).join(),
    /menos de 8 caracteres/,
  );
  assert.match(
    errors(run({ api: { NODE_ENV: 'production' } }, { target: 'api' })).join(),
    /exige CACTOS_ADMIN_MFA_ENCRYPTION_KEY/,
  );
});

test('Git: .env rastreado é erro (sem alterar nada) e .env.example é permitido; .env.local na raiz é sinalizado', () => {
  const tracked = run(
    {},
    {
      target: 'api',
      tracked: [
        'services/api/.env',
        'apps/web/.env.local',
        'services/api/.env.example',
        'README.md',
      ],
    },
  );
  assert.equal(errors(tracked).filter((message) => message.includes('RASTREADO')).length, 2);
  assert.match(
    text(run({}, { target: 'api', tracked: ['README.md'] })),
    /Nenhum arquivo .env real está rastreado/,
  );
  const orphan = run(
    { root: { CACTOS_BOOTSTRAP_ADMIN_PASSWORD: 'x'.repeat(12) } },
    { target: 'api' },
  );
  assert.match(text(orphan), /\.env\.local na RAIZ.*CACTOS_BOOTSTRAP_ADMIN_PASSWORD/);
  assert.ok(!text(orphan).includes('xxxxxxxxxxxx'));
});

test('os .env.example do repositório são válidos e não contêm segredos', () => {
  const read = (path) => parseDotenv(readFileSync(join(root, path), 'utf8'));
  const files = {
    root: {},
    desktop: read('apps/desktop/.env.example'),
    web: read('apps/web/.env.example'),
    api: read('services/api/.env.example'),
    present: { desktop: true, web: true, api: true },
  };
  const results = checkEnvironment({ files, env: {}, tracked: [] });
  assert.deepEqual(errors(results), []);
  for (const [name, value] of Object.entries(files.api)) {
    if (/(SECRET|PASSWORD|KEY|TOKEN)/.test(name) && !/_URL|_FROM|SCOPE|VERSION|MANIFEST/.test(name))
      assert.equal(value, '', `${name} deve estar vazio no exemplo`);
  }
  for (const app of ['desktop', 'web'])
    for (const name of Object.keys(files[app]))
      assert.ok(/^(VITE_|CACTOS_UPDATER_)/.test(name), `${app}: ${name} não pertence ao frontend`);
});

test('env:init cria só o que falta, gera chaves locais válidas e nunca sobrescreve', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'cactos-env-'));
  try {
    for (const dir of ['scripts', 'apps/desktop', 'apps/web', 'services/api'])
      mkdirSync(join(sandbox, dir), { recursive: true });
    cpSync(join(root, 'scripts/env-init.mjs'), join(sandbox, 'scripts/env-init.mjs'));
    for (const path of [
      'apps/desktop/.env.example',
      'apps/web/.env.example',
      'services/api/.env.example',
    ])
      cpSync(join(root, path), join(sandbox, path));
    writeFileSync(
      join(sandbox, 'apps/desktop/.env.local'),
      'VITE_CACTOS_API_URL=https://minha-api.exemplo.com\n',
    );
    const first = spawnSync(process.execPath, ['scripts/env-init.mjs'], {
      cwd: sandbox,
      encoding: 'utf8',
    });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(
      readFileSync(join(sandbox, 'apps/desktop/.env.local'), 'utf8'),
      'VITE_CACTOS_API_URL=https://minha-api.exemplo.com\n',
      'arquivo existente preservado',
    );
    const api = parseDotenv(readFileSync(join(sandbox, 'services/api/.env'), 'utf8'));
    assert.equal(isValidKey32(api.CACTOS_TASKHUB_TOKEN_KEY), true);
    assert.equal(isValidKey32(api.CACTOS_ADMIN_MFA_ENCRYPTION_KEY), true);
    assert.notEqual(api.CACTOS_TASKHUB_TOKEN_KEY, api.CACTOS_ADMIN_MFA_ENCRYPTION_KEY);
    assert.ok(
      !first.stdout.includes(api.CACTOS_TASKHUB_TOKEN_KEY),
      'a chave gerada não é impressa',
    );
    assert.ok(existsSync(join(sandbox, 'apps/web/.env.local')));
    const before = readFileSync(join(sandbox, 'services/api/.env'), 'utf8');
    const second = spawnSync(process.execPath, ['scripts/env-init.mjs'], {
      cwd: sandbox,
      encoding: 'utf8',
    });
    assert.match(second.stdout, /preservado/);
    assert.equal(
      readFileSync(join(sandbox, 'services/api/.env'), 'utf8'),
      before,
      'segunda execução não altera nada',
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('dev.mjs recusa combinações inválidas e banco do staging', () => {
  const bad = spawnSync(process.execPath, [join(root, 'scripts/dev.mjs'), 'api', 'staging'], {
    encoding: 'utf8',
  });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Uso:/);
  const remote = spawnSync(process.execPath, [join(root, 'scripts/dev.mjs'), 'api', 'postgres'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: 'postgres://u:senhasecreta@ec2-1-2-3-4.compute-1.amazonaws.com:5432/d',
    },
    timeout: 20_000,
  });
  assert.equal(remote.status, 1);
  assert.match(remote.stderr, /banco REMOTO/);
  assert.ok(!remote.stderr.includes('senhasecreta') && !remote.stdout.includes('senhasecreta'));
});

test('dev.mjs (dry-run): cada modo usa a API certa, a porta real e o banco certo', () => {
  const dry = (target, mode, env = {}) =>
    spawnSync(process.execPath, [join(root, 'scripts/dev.mjs'), target, mode], {
      encoding: 'utf8',
      env: {
        ...process.env,
        CACTOS_DEV_DRY_RUN: '1',
        DATABASE_URL: '',
        CACTOS_API_PORT: '',
        ...env,
      },
      timeout: 30_000,
    });
  const staging = dry('desktop', 'staging');
  assert.equal(staging.status, 0, staging.stderr);
  assert.match(staging.stdout, new RegExp(`VITE_CACTOS_API_URL=${STAGING_API_URL}`));
  assert.match(staging.stdout, /tauri dev/);
  const local = dry('desktop', 'local');
  assert.match(local.stdout, /VITE_CACTOS_API_URL=http:\/\/127\.0\.0\.1:8787/);
  assert.match(dry('web', 'staging').stdout, new RegExp(`VITE_CACTOS_API_URL=${STAGING_API_URL}`));
  assert.match(dry('web', 'local').stdout, /VITE_CACTOS_API_URL=http:\/\/localhost:8787/, 'a landing local usa localhost (mesmo site da API: cookie de sessão)');
  const sqlite = dry('api', 'sqlite', { DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/x' });
  assert.match(sqlite.stdout, /banco: SQLite/, 'sqlite ignora DATABASE_URL');
  assert.match(sqlite.stdout, /CACTOS_API_PORT=8787/);
  assert.match(sqlite.stdout, /CACTOS_DESKTOP_EXTRA_ORIGINS=http:\/\/localhost:1420/);
  const postgres = dry('api', 'postgres', {
    DATABASE_URL: 'postgres://u:senhasecreta@127.0.0.1:5432/cactos_dev',
  });
  assert.equal(postgres.status, 0, postgres.stderr);
  assert.match(postgres.stdout, /banco: PostgreSQL/);
  assert.ok(!postgres.stdout.includes('senhasecreta'), 'a senha do banco nunca é impressa');
  const noUrl = dry('api', 'postgres');
  assert.equal(noUrl.status, 1);
  assert.match(noUrl.stderr, /DATABASE_URL não definida/);
  // A porta do desktop/web local acompanha a porta REAL da API.
  assert.match(dry('api', 'sqlite', { CACTOS_API_PORT: '9123' }).stdout, /CACTOS_API_PORT=9123/);
});
