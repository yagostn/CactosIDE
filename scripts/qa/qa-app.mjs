// Driver de QA do desktop (Tauri) — usa a ponte de QA do build de DEBUG (`apps/desktop/src-tauri/src/qa.rs`).
// Sempre inicia o app com um identificador isolado e CACTOS_QA=1; nunca controla o app de uso pessoal.
//   import { QaApp } from './qa-app.mjs'; const app = await QaApp.start({ id: 'qa.demo' }); await app.ev('return document.title'); await app.stop();
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';

const root = join(import.meta.dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

/** Helpers injetados na página: seletores por texto/aria, clique, digitação em campos React e esperas. */
export const HELPERS = `
if (!window.__qa) {
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const all = (sel) => [...document.querySelectorAll(sel)].filter(visible);
  const find = (text, sel = 'button, [role=button], [role=menuitem], [role=tab], a, label, summary, li, h1, h2, h3, h4, span, div, p, small, strong') => {
    const exact = all(sel).filter((el) => norm(el.getAttribute('aria-label') || el.textContent) === text);
    if (exact.length) return exact.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0];
    return all(sel).filter((el) => norm(el.getAttribute('aria-label') || el.textContent).includes(text)).sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0] || null;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__qa = {
    find, all, sleep,
    async waitFor(fn, ms = 15000, what = 'condição') { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('tempo esgotado esperando ' + what); await sleep(150); } },
    async click(text, sel) { const el = await this.waitFor(() => find(text, sel), 15000, 'elemento “' + text + '”'); el.scrollIntoView?.({ block: 'center' }); el.click(); await sleep(120); return true; },
    async clickSel(sel) { const el = await this.waitFor(() => all(sel)[0], 15000, sel); el.click(); await sleep(120); return true; },
    async type(labelOrSel, value) {
      const el = await this.waitFor(() => document.querySelector(labelOrSel) || all('input, textarea, select').find((e) => norm(e.getAttribute('aria-label')) === labelOrSel || norm(document.querySelector('label[for="' + e.id + '"]')?.textContent) === labelOrSel), 15000, 'campo ' + labelOrSel);
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(80); return true;
    },
    text(sel = 'body') { return norm(document.querySelector(sel)?.innerText); },
  };
}`;

export class QaApp {
  static async start({ id, env = {}, vitePort, apiUrl, requireAuth = false, wipe = true }) {
    const identifier = `dev.cactoside.${id}`;
    const dataDir = join(homedir(), 'Library', 'Application Support', identifier);
    if (wipe) rmSync(dataDir, { recursive: true, force: true });
    const port = await freePort();
    const vite = vitePort ?? (await freePort());
    const token = randomBytes(16).toString('hex');
    const log = createWriteStream(join(process.env.QA_LOG_DIR ?? '/tmp', `${id}.log`));
    const child = spawn(
      'pnpm',
      [
        'tauri',
        'dev',
        '--config',
        JSON.stringify({
          identifier,
          build: {
            devUrl: `http://localhost:${vite}`,
            beforeDevCommand: `pnpm exec vite --port ${vite}`,
          },
        }),
      ],
      {
        cwd: join(root, 'apps', 'desktop'),
        env: {
          ...process.env,
          ...env,
          CACTOS_QA: '1',
          CACTOS_QA_PORT: String(port),
          CACTOS_QA_TOKEN: token, // Sem apiUrl, a URL fica VAZIA de propósito: o QA nunca fala com a API de staging nem com telemetria real.
          VITE_CACTOS_API_URL: apiUrl ?? '',
          ...(requireAuth ? { VITE_REQUIRE_CACTOS_AUTH: 'true' } : {}),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      },
    );
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    const app = new QaApp({ child, port, token, identifier, dataDir, vite });
    await app.waitReady();
    return app;
  }
  constructor(parts) {
    Object.assign(this, parts);
  }
  async raw(code, timeoutMs = 130000) {
    const response = await fetch(`http://127.0.0.1:${this.port}/eval`, {
      method: 'POST',
      headers: { 'x-qa-token': this.token },
      body: code,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json();
    if (!body.ok) throw new Error(`QA: ${body.value ?? body.error}`);
    return JSON.parse(body.value);
  }
  async waitReady(ms = 420000) {
    const start = Date.now();
    for (;;) {
      try {
        await this.raw('return document.readyState', 4000);
        await this.raw(HELPERS + '\nreturn true', 8000);
        return;
      } catch {
        /* ainda compilando/iniciando */
      }
      if (Date.now() - start > ms) throw new Error('o app de QA não ficou pronto');
      await sleep(2000);
    }
  }
  /** Executa JS na webview com os helpers `__qa` disponíveis. O corpo é o de uma função async (use `return`). */
  ev(code, timeoutMs) {
    return this.raw(HELPERS + '\n' + code, timeoutMs);
  }
  invoke(command, args = {}) {
    return this.ev(
      `return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`,
    );
  }
  async stop() {
    try {
      process.kill(-this.child.pid, 'SIGTERM');
    } catch {
      /* já encerrado */
    }
    await sleep(1500);
  }
}
