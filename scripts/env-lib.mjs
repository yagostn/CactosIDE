// Biblioteca do validador/executor de ambientes. Sem efeitos colaterais, sem rede e SEM imprimir valores secretos.

export const STAGING_API_URL = 'https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com';
export const DEFAULT_API_PORT = 8787;
export const DESKTOP_DEV_ORIGIN = 'http://localhost:1420';
// A landing local usa a 1ª porta livre entre 5173 e 5175 (o Vite pularia sozinho e o CORS bloquearia); a API aceita as três.
export const WEB_DEV_PORTS = [5173, 5174, 5175];
export const WEB_DEV_ORIGINS = WEB_DEV_PORTS.flatMap((port) => [
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
]);

/** Provedores OAuth reais do código (services/api/src/server.mjs). `path` é o caminho de callback que o backend espera. */
export const OAUTH_GROUPS = [
  {
    id: 'google',
    label: 'Google (login)',
    prefix: 'CACTOS_GOOGLE',
    path: '/api/auth/oauth/callback/google',
  },
  {
    id: 'github',
    label: 'GitHub (login)',
    prefix: 'CACTOS_GITHUB',
    path: '/api/auth/oauth/callback/github',
  },
  {
    id: 'taskhub-github',
    label: 'GitHub (Task Hub)',
    prefix: 'CACTOS_TASKHUB_GITHUB',
    path: '/api/taskhub/oauth/callback/github',
  },
  {
    id: 'trello',
    label: 'Trello (Task Hub)',
    prefix: 'CACTOS_TRELLO',
    path: '/api/taskhub/oauth/callback/trello',
  },
  {
    id: 'notion',
    label: 'Notion (Task Hub)',
    prefix: 'CACTOS_NOTION',
    path: '/api/taskhub/oauth/callback/notion',
  },
  {
    id: 'linear',
    label: 'Linear (Task Hub)',
    prefix: 'CACTOS_TASKHUB_LINEAR',
    path: '/api/taskhub/oauth/callback/linear',
  },
  {
    id: 'jira',
    label: 'Jira (Task Hub)',
    prefix: 'CACTOS_TASKHUB_JIRA',
    path: '/api/taskhub/oauth/callback/jira',
  },
];

/** Interpreta um arquivo .env simples (KEY=VALUE, comentários, aspas). Nunca lança e nunca registra valores. */
export function parseDotenv(text) {
  const vars = {};
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2)
      value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    vars[match[1]] = value;
  }
  return vars;
}

const PUBLIC_FORBIDDEN_NAME =
  /(SECRET|PASSWORD|PASSWD|PRIVATE|TOKEN|ENCRYPTION|DATABASE|API_KEY|CREDENTIAL)/i;
const SECRET_VALUE_PATTERNS = [
  /postgres(?:ql)?:\/\//i,
  /-----BEGIN [A-Z ]*KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bre_[A-Za-z0-9_]{20,}/,
  /\bsk-[A-Za-z0-9]{20,}/,
];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const isLocalHost = (host) =>
  LOCAL_HOSTS.has(String(host).toLowerCase()) || String(host).toLowerCase().endsWith('.localhost');

export function parseUrl(value) {
  try {
    const url = new URL(String(value));
    return ['http:', 'https:'].includes(url.protocol) && url.hostname ? url : null;
  } catch {
    return null;
  }
}

export function apiPortOf(apiVars) {
  const raw = apiVars.CACTOS_API_PORT ?? apiVars.PORT;
  const port = raw === undefined || raw === '' ? DEFAULT_API_PORT : Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

export const localApiUrl = (apiVars) =>
  `http://127.0.0.1:${apiPortOf(apiVars) ?? DEFAULT_API_PORT}`;

/** Chave de 32 bytes: 64 dígitos hex ou base64url — mesma regra de adminMfaEncryptionKey/taskHubTokenKey no servidor. */
export function isValidKey32(value) {
  const text = String(value ?? '').trim();
  const bytes = /^[0-9a-f]{64}$/i.test(text)
    ? Buffer.from(text, 'hex')
    : Buffer.from(text, 'base64url');
  return bytes.length === 32;
}

export function classifyApiUrl(value) {
  const url = parseUrl(value);
  if (!url) return 'invalid';
  if (url.origin === STAGING_API_URL) return 'staging';
  return isLocalHost(url.hostname) ? 'local' : 'custom';
}

const item = (level, scope, message) => ({ level, scope, message });

function checkPublicApp(scope, vars, { expect, apiVars, results, raw = vars }) {
  const names = Object.keys(vars).filter((name) => name.startsWith('VITE_'));
  for (const name of Object.keys(raw)) {
    if (
      !name.startsWith('VITE_') &&
      /^(CACTOS_.*(SECRET|PASSWORD|TOKEN|ENCRYPTION|DATABASE)|DATABASE_URL)/i.test(name) &&
      !/^CACTOS_(UPDATER|QA)_/.test(name)
    )
      results.push(
        item(
          'erro',
          scope,
          `${name} é uma variável de SERVIDOR e não deve estar no arquivo do ${scope} (o frontend/desktop nunca recebe segredos).`,
        ),
      );
  }
  if ('DATABASE_URL' in raw)
    results.push(
      item(
        'erro',
        scope,
        'DATABASE_URL não pode existir no desktop/web: o banco é acessado somente pela API.',
      ),
    );
  for (const name of names) {
    if (PUBLIC_FORBIDDEN_NAME.test(name.replace(/^VITE_/, '')))
      results.push(
        item(
          'erro',
          scope,
          `${name}: nome sugere segredo, mas variáveis VITE_* são PÚBLICAS (vão para o código entregue ao usuário).`,
        ),
      );
    const value = String(vars[name] ?? '');
    if (SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value)))
      results.push(
        item(
          'erro',
          scope,
          `${name}: o valor parece uma credencial; variáveis VITE_* são públicas.`,
        ),
      );
    const url = parseUrl(value);
    if (url && (url.username || url.password))
      results.push(item('erro', scope, `${name}: a URL contém usuário/senha embutidos.`));
  }
  const api = vars.VITE_CACTOS_API_URL;
  if (api === undefined || api === '') {
    results.push(
      item(
        'aviso',
        scope,
        'VITE_CACTOS_API_URL não definida: login e integrações ficam desativados (o app avisa na tela).',
      ),
    );
  } else {
    const kind = classifyApiUrl(api);
    const url = parseUrl(api);
    if (kind === 'invalid')
      results.push(item('erro', scope, 'VITE_CACTOS_API_URL não é uma URL http(s) válida.'));
    else {
      if (url.protocol === 'http:' && !isLocalHost(url.hostname))
        results.push(
          item('erro', scope, 'VITE_CACTOS_API_URL usa http fora de localhost: use https.'),
        );
      if (String(api).endsWith('/'))
        results.push(
          item(
            'aviso',
            scope,
            'VITE_CACTOS_API_URL termina com "/" (o código remove, mas padronize sem barra final).',
          ),
        );
      if (url.pathname.replace(/\/$/, '') !== '')
        results.push(
          item(
            'aviso',
            scope,
            'VITE_CACTOS_API_URL tem caminho; informe só a origem (esquema://host:porta).',
          ),
        );
      if (expect && expect !== kind)
        results.push(
          item(
            'erro',
            scope,
            `O ambiente pedido é "${expect}", mas VITE_CACTOS_API_URL aponta para "${kind}".`,
          ),
        );
      if (kind === 'local') {
        const port = apiPortOf(apiVars);
        if (port && Number(url.port || (url.protocol === 'https:' ? 443 : 80)) !== port)
          results.push(
            item(
              'aviso',
              scope,
              `A API local está configurada na porta ${port}, mas VITE_CACTOS_API_URL usa a porta ${url.port || '(padrão)'}.`,
            ),
          );
      }
      results.push(
        item(
          'ok',
          scope,
          `API de ${kind === 'staging' ? 'STAGING (Heroku)' : kind === 'local' ? 'desenvolvimento LOCAL' : 'destino personalizado'}: ${url.origin}`,
        ),
      );
    }
  }
  if (
    vars.VITE_REQUIRE_CACTOS_AUTH !== undefined &&
    !['true', 'false'].includes(vars.VITE_REQUIRE_CACTOS_AUTH)
  )
    results.push(item('erro', scope, 'VITE_REQUIRE_CACTOS_AUTH deve ser "true" ou "false".'));
  const whatsapp = vars.VITE_CACTOS_WHATSAPP_URL;
  if (whatsapp) {
    const url = parseUrl(whatsapp);
    if (!url || url.protocol !== 'https:' || !['wa.me', 'api.whatsapp.com'].includes(url.hostname))
      results.push(
        item(
          'erro',
          scope,
          'VITE_CACTOS_WHATSAPP_URL deve ser https://wa.me/... ou https://api.whatsapp.com/...',
        ),
      );
  }
  for (const name of [
    'VITE_CACTOS_TERMS_URL',
    'VITE_CACTOS_PRIVACY_URL',
    'VITE_CACTOS_RELEASES_URL',
  ]) {
    if (vars[name] && !parseUrl(vars[name]))
      results.push(item('erro', scope, `${name} não é uma URL válida.`));
  }
}

function checkOrigins(results, name, value, { allowWildcard = false } = {}) {
  for (const origin of String(value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    if (origin === '*') {
      if (!allowWildcard)
        results.push(
          item(
            'erro',
            'api',
            `${name} contém "*": com sessões/cookies o CORS exige origens explícitas.`,
          ),
        );
      continue;
    }
    if (/^tauri:\/\/localhost$/.test(origin)) continue;
    const url = parseUrl(origin);
    if (!url || url.origin !== origin)
      results.push(
        item(
          'erro',
          'api',
          `${name}: "${origin}" não é uma origem válida (esquema://host[:porta], sem caminho).`,
        ),
      );
  }
}

function checkApi(vars, { mode, results }) {
  const scope = 'api';
  const port = apiPortOf(vars);
  if (port === null)
    results.push(
      item('erro', scope, 'CACTOS_API_PORT/PORT inválida (use um inteiro entre 1 e 65535).'),
    );
  else
    results.push(
      item(
        'ok',
        scope,
        `Porta da API: ${port}${vars.CACTOS_API_PORT || vars.PORT ? '' : ' (padrão do código; não é 3000)'}`,
      ),
    );
  const host = vars.CACTOS_API_HOST ?? (vars.PORT ? '0.0.0.0' : '127.0.0.1');
  if (host === '0.0.0.0' && mode === 'local')
    results.push(
      item(
        'aviso',
        scope,
        'CACTOS_API_HOST=0.0.0.0 expõe a API local na rede; prefira 127.0.0.1 em desenvolvimento.',
      ),
    );

  // Banco
  const databaseUrl = String(vars.DATABASE_URL ?? '').trim();
  if (databaseUrl) {
    const url = (() => {
      try {
        return new URL(databaseUrl);
      } catch {
        return null;
      }
    })();
    if (!url || !/^postgres(ql)?:$/.test(url.protocol))
      results.push(item('erro', scope, 'DATABASE_URL não é uma URL postgres:// válida.'));
    else if (!isLocalHost(url.hostname) && !/^(db|postgres|postgresql)$/i.test(url.hostname)) {
      const remote = /amazonaws\.com|herokuapp\.com|heroku/i.test(url.hostname);
      results.push(
        item(
          mode === 'local' || remote ? 'erro' : 'aviso',
          scope,
          `DATABASE_URL aponta para um banco REMOTO${remote ? ' (parece o Heroku)' : ''}. Em desenvolvimento use SQLite ou um PostgreSQL local; nunca copie o banco do staging.`,
        ),
      );
    } else results.push(item('ok', scope, 'Banco: PostgreSQL local (DATABASE_URL).'));
  } else
    results.push(
      item('ok', scope, `Banco: SQLite (${vars.CACTOS_API_DATABASE || './data/cactos.sqlite3'}).`),
    );
  if (vars.CACTOS_DB_POOL_MAX && !(Number(vars.CACTOS_DB_POOL_MAX) >= 1))
    results.push(item('erro', scope, 'CACTOS_DB_POOL_MAX deve ser um inteiro ≥ 1.'));

  // Chaves
  for (const name of ['CACTOS_TASKHUB_TOKEN_KEY', 'CACTOS_ADMIN_MFA_ENCRYPTION_KEY']) {
    if (!vars[name])
      results.push(
        item(
          'aviso',
          scope,
          `${name} não definida: ${name === 'CACTOS_TASKHUB_TOKEN_KEY' ? 'o Task Hub não consegue guardar tokens de integração' : 'o MFA administrativo fica indisponível'}. Gere uma chave local com \`pnpm env:init\`.`,
        ),
      );
    else if (!isValidKey32(vars[name]))
      results.push(
        item('erro', scope, `${name} inválida: precisa de 32 bytes (64 dígitos hex ou base64url).`),
      );
    else results.push(item('ok', scope, `${name}: formato válido.`));
  }
  if (
    vars.CACTOS_TASKHUB_TOKEN_KEY &&
    vars.CACTOS_TASKHUB_TOKEN_KEY === vars.CACTOS_ADMIN_MFA_ENCRYPTION_KEY
  )
    results.push(
      item(
        'erro',
        scope,
        'CACTOS_TASKHUB_TOKEN_KEY e CACTOS_ADMIN_MFA_ENCRYPTION_KEY são iguais: use uma chave por finalidade.',
      ),
    );

  // OAuth
  const origins = new Map();
  for (const group of OAUTH_GROUPS) {
    const names = ['CLIENT_ID', 'CLIENT_SECRET', 'REDIRECT_URI'].map(
      (suffix) => `${group.prefix}_${suffix}`,
    );
    // Callback pré-preenchido no .env.example sem ID/secret = provedor NÃO configurado (o servidor exige os três).
    const present = vars[names[0]] || vars[names[1]] ? names.filter((name) => vars[name]) : [];
    if (present.length === 0) {
      results.push(
        item(
          'info',
          scope,
          `${group.label}: não configurado (a API responde "oauth_not_configured"; nenhum login é simulado).`,
        ),
      );
      continue;
    }
    if (present.length < 3) {
      results.push(
        item(
          'erro',
          scope,
          `${group.label}: configuração INCOMPLETA — faltam ${names.filter((name) => !vars[name]).join(', ')}.`,
        ),
      );
      continue;
    }
    const redirect = parseUrl(vars[names[2]]);
    if (!redirect) {
      results.push(item('erro', scope, `${names[2]} não é uma URL válida.`));
      continue;
    }
    if (redirect.pathname !== group.path)
      results.push(
        item(
          'erro',
          scope,
          `${group.label}: o callback deve terminar em ${group.path} (o backend recusa outro caminho).`,
        ),
      );
    else if (redirect.search || redirect.hash)
      results.push(item('erro', scope, `${group.label}: o callback não pode ter query/fragmento.`));
    else if (redirect.protocol === 'http:' && !isLocalHost(redirect.hostname))
      results.push(
        item('erro', scope, `${group.label}: callback http fora de localhost; use https.`),
      );
    else {
      origins.set(group.id, redirect.origin);
      if (
        mode === 'local' &&
        port &&
        (!isLocalHost(redirect.hostname) || Number(redirect.port) !== port)
      )
        results.push(
          item(
            'aviso',
            scope,
            `${group.label}: em desenvolvimento local o callback deve ser http://127.0.0.1:${port}${group.path} (e estar cadastrado no provedor).`,
          ),
        );
      else
        results.push(
          item(
            'ok',
            scope,
            `${group.label}: configurado, callback ${redirect.origin}${group.path}`,
          ),
        );
    }
  }
  const githubLogin = vars.CACTOS_GITHUB_CLIENT_ID;
  const githubTaskhub = vars.CACTOS_TASKHUB_GITHUB_CLIENT_ID;
  if (githubLogin && githubTaskhub && githubLogin === githubTaskhub)
    results.push(
      item(
        'erro',
        scope,
        'O login do GitHub e o Task Hub usam o MESMO Client ID: o GitHub aceita um só callback por app. Use dois OAuth Apps distintos.',
      ),
    );
  if (
    vars.CACTOS_GITHUB_CLIENT_SECRET &&
    vars.CACTOS_GITHUB_CLIENT_SECRET === vars.CACTOS_TASKHUB_GITHUB_CLIENT_SECRET
  )
    results.push(item('erro', scope, 'O login do GitHub e o Task Hub usam o MESMO Client Secret.'));
  const distinctOrigins = new Set(origins.values());
  if (distinctOrigins.size > 1)
    results.push(
      item(
        'aviso',
        scope,
        'Os callbacks OAuth apontam para origens diferentes entre si; confira se é intencional.',
      ),
    );

  // E-mail e links
  const resend = Boolean(vars.CACTOS_RESEND_API_KEY);
  const from = Boolean(vars.CACTOS_EMAIL_FROM);
  if (resend !== from)
    results.push(
      item('erro', scope, 'Resend exige CACTOS_RESEND_API_KEY E CACTOS_EMAIL_FROM juntos.'),
    );
  else if (resend) results.push(item('ok', scope, 'E-mail: Resend configurado.'));
  else if (vars.CACTOS_EMAIL_WEBHOOK_URL) {
    const hook = parseUrl(vars.CACTOS_EMAIL_WEBHOOK_URL);
    results.push(
      hook && (hook.protocol === 'https:' || isLocalHost(hook.hostname))
        ? item('ok', scope, 'E-mail: webhook configurado.')
        : item('erro', scope, 'CACTOS_EMAIL_WEBHOOK_URL deve ser https (ou localhost).'),
    );
  } else
    results.push(
      item(
        'info',
        scope,
        'E-mail não configurado: verificação de e-mail e recuperação de senha não são entregues (em dev, crie o admin pelo bootstrap).',
      ),
    );
  if (
    vars.CACTOS_EMAIL_FROM &&
    !/^[^<>@\s]+@[^<>@\s]+$|^[^<>]+<[^<>@\s]+@[^<>@\s]+>$/.test(vars.CACTOS_EMAIL_FROM)
  )
    results.push(
      item('erro', scope, 'CACTOS_EMAIL_FROM deve ser "email@dominio" ou "Nome <email@dominio>".'),
    );
  const web = vars.CACTOS_WEB_BASE_URL;
  if (web && !parseUrl(web))
    results.push(item('erro', scope, 'CACTOS_WEB_BASE_URL não é uma URL válida.'));
  else if (web && mode !== 'local' && isLocalHost(parseUrl(web).hostname))
    results.push(
      item(
        'aviso',
        scope,
        'CACTOS_WEB_BASE_URL aponta para localhost fora do ambiente local: links de e-mail não funcionariam para os usuários.',
      ),
    );

  // CORS e desktop
  checkOrigins(results, 'CACTOS_ALLOWED_ORIGINS', vars.CACTOS_ALLOWED_ORIGINS);
  checkOrigins(results, 'CACTOS_DESKTOP_EXTRA_ORIGINS', vars.CACTOS_DESKTOP_EXTRA_ORIGINS);
  if (mode === 'local') {
    const allowed = String(vars.CACTOS_ALLOWED_ORIGINS ?? 'http://localhost:5173')
      .split(',')
      .map((part) => part.trim());
    if (!allowed.some((origin) => WEB_DEV_ORIGINS.includes(origin)))
      results.push(
        item(
          'aviso',
          scope,
          'CACTOS_ALLOWED_ORIGINS não inclui a landing local (http://localhost:5173): o navegador será bloqueado por CORS.',
        ),
      );
    if (
      !String(vars.CACTOS_DESKTOP_EXTRA_ORIGINS ?? '')
        .split(',')
        .map((part) => part.trim())
        .includes(DESKTOP_DEV_ORIGIN)
    )
      results.push(
        item(
          'aviso',
          scope,
          `CACTOS_DESKTOP_EXTRA_ORIGINS não inclui ${DESKTOP_DEV_ORIGIN}: no \`tauri dev\` o login não recebe o token da sessão.`,
        ),
      );
  }

  // Produção/bootstrap
  if (vars.NODE_ENV === 'production') {
    if (!vars.CACTOS_ADMIN_MFA_ENCRYPTION_KEY)
      results.push(
        item('erro', scope, 'NODE_ENV=production exige CACTOS_ADMIN_MFA_ENCRYPTION_KEY.'),
      );
    if (!vars.CACTOS_TRUST_PROXY && vars.PORT)
      results.push(
        item(
          'aviso',
          scope,
          'Atrás de proxy (Heroku) defina CACTOS_TRUST_PROXY=true para o rate limit usar o IP real.',
        ),
      );
  }
  if (
    vars.CACTOS_BOOTSTRAP_ADMIN_EMAIL &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vars.CACTOS_BOOTSTRAP_ADMIN_EMAIL)
  )
    results.push(item('erro', scope, 'CACTOS_BOOTSTRAP_ADMIN_EMAIL não é um e-mail válido.'));
  if (
    vars.CACTOS_BOOTSTRAP_ADMIN_EMAIL &&
    !(String(vars.CACTOS_BOOTSTRAP_ADMIN_PASSWORD ?? '').length >= 8)
  )
    results.push(
      item(
        'erro',
        scope,
        'CACTOS_BOOTSTRAP_ADMIN_PASSWORD ausente ou com menos de 8 caracteres (o bootstrap é ignorado).',
      ),
    );
  if (vars.CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING === 'true')
    results.push(
      item(
        'aviso',
        scope,
        'CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING=true promove uma conta já cadastrada a administradora; use só conscientemente.',
      ),
    );
}

/**
 * Valida o ambiente. `files` = variáveis lidas de cada arquivo (root/desktop/web/api), `env` = process.env.
 * Retorna uma lista de {level: 'ok'|'info'|'aviso'|'erro', scope, message}. Nunca inclui valores secretos nas mensagens.
 */
export function checkEnvironment({ target = 'all', mode = null, files, env = {}, tracked = [] }) {
  const results = [];
  const pick = (vars, filter) => ({
    ...vars,
    ...Object.fromEntries(Object.entries(env).filter(([name]) => filter(name))),
  });
  const isPublic = (name) => name.startsWith('VITE_');
  const isApiVar = (name) =>
    name.startsWith('CACTOS_') || ['DATABASE_URL', 'PORT', 'NODE_ENV'].includes(name);
  const apiVars = pick(files.api ?? {}, isApiVar);
  const wants = (name) => target === 'all' || target === name;

  const trackedEnv = tracked.filter(
    (file) => /(^|\/)\.env(\..+)?$/.test(file) && !file.endsWith('.example'),
  );
  for (const file of trackedEnv)
    results.push(
      item(
        'erro',
        'git',
        `${file} está RASTREADO pelo Git: remova do índice (git rm --cached) e troque as credenciais que ele contém. Nada foi alterado automaticamente.`,
      ),
    );
  if (tracked.length && !trackedEnv.length)
    results.push(item('ok', 'git', 'Nenhum arquivo .env real está rastreado pelo Git.'));

  const rootNames = Object.keys(files.root ?? {});
  if (rootNames.length) {
    const sensitive = rootNames.filter((name) => PUBLIC_FORBIDDEN_NAME.test(name));
    results.push(
      item(
        sensitive.length ? 'aviso' : 'info',
        'raiz',
        `.env.local na RAIZ do monorepo: nenhuma aplicação o lê (Vite usa o .env.local de cada app; a API só lê services/api/.env ou o ambiente).${sensitive.length ? ` Contém variáveis sensíveis (${sensitive.join(', ')}): mova-as para services/api/.env e apague daqui.` : ''}`,
      ),
    );
  }

  if (wants('desktop')) {
    if (!files.present?.desktop)
      results.push(
        item(
          'aviso',
          'desktop',
          'apps/desktop/.env.local não existe (use `pnpm env:init` ou `pnpm dev:desktop:staging|local`, que injetam a URL da API).',
        ),
      );
    checkPublicApp('desktop', pick(files.desktop ?? {}, isPublic), {
      expect: mode === 'staging' || mode === 'local' ? mode : null,
      apiVars,
      results,
      raw: files.desktop ?? {},
    });
  }
  if (wants('web')) {
    if (!files.present?.web)
      results.push(
        item(
          'aviso',
          'web',
          'apps/web/.env.local não existe (use `pnpm env:init` ou `pnpm dev:web:staging|local`).',
        ),
      );
    checkPublicApp('web', pick(files.web ?? {}, isPublic), {
      expect: mode === 'staging' || mode === 'local' ? mode : null,
      apiVars,
      results,
      raw: files.web ?? {},
    });
  }
  if (wants('api')) {
    if (!files.present?.api)
      results.push(
        item(
          'info',
          'api',
          'services/api/.env não existe: a API usa apenas o ambiente e os padrões do código (SQLite, porta 8787).',
        ),
      );
    checkApi(apiVars, { mode: mode === 'staging' ? 'staging' : 'local', results });
  }
  return results;
}

export const hasErrors = (results) => results.some((entry) => entry.level === 'erro');
