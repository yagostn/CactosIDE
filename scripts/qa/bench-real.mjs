// Benchmarks REAIS no app de QA (build de DEBUG: números absolutos são maiores que em release).
// Uso: QA_PORT=… QA_TOKEN=… node bench-real.mjs <projA> <projB>
// Mede RSS/CPU (ps) do processo principal, dos filhos (agentes) e dos processos WebKit.WebContent NOVOS desde antes
// do app abrir (atribuição por diferença; contaminável se outro app WebKit abrir ao mesmo tempo).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { HELPERS } from './qa-app.mjs';
const ev = async (code, t = 120000) => {
  const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, { method: 'POST', headers: { 'x-qa-token': process.env.QA_TOKEN }, body: HELPERS + '\n' + code, signal: AbortSignal.timeout(t) });
  const b = await r.json();
  if (!b.ok) throw new Error(b.value ?? b.error);
  return JSON.parse(b.value);
};
const inv = (c, a = {}) => ev(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const [A, B] = process.argv.slice(2);
if (![A, B].every((p) => /qa-proj/.test(p ?? ''))) throw new Error('projetos temporários de QA obrigatórios');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = () => execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,pcpu=,command=']).toString().split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/)).filter(Boolean).map(([, pid, ppid, rss, cpu, cmd]) => ({ pid: +pid, ppid: +ppid, rss: +rss, cpu: +cpu, cmd }));
const mainPid = () => ps().find((p) => /target\/debug\/cactos-ide/.test(p.cmd) && !/pnpm|node/.test(p.cmd))?.pid;
const before = new Set(readFileSync('/tmp/webkit-before.txt', 'utf8').split('\n').filter(Boolean).map(Number));
const kids = (rows, root) => { const out = []; const q = [root]; while (q.length) { const p = q.shift(); for (const r of rows) if (r.ppid === p) { out.push(r); q.push(r.pid); } } return out; };
const mb = (kb) => +(kb / 1024).toFixed(1);
async function sample(label, seconds, during) {
  const pid = mainPid(); const rows0 = []; const t0 = Date.now(); let task;
  if (during) task = during();
  while (Date.now() - t0 < seconds * 1000) { const rows = ps(); const main = rows.find((r) => r.pid === pid); const ch = kids(rows, pid); const web = rows.filter((r) => /WebKit\.WebContent/.test(r.cmd) && !before.has(r.pid)); rows0.push({ main: main?.rss ?? 0, mainCpu: main?.cpu ?? 0, kids: ch.reduce((a, r) => a + r.rss, 0), kidsCpu: ch.reduce((a, r) => a + r.cpu, 0), nk: ch.length, web: web.reduce((a, r) => a + r.rss, 0), webCpu: web.reduce((a, r) => a + r.cpu, 0) }); await sleep(1000); }
  if (task) await task;
  const avg = (k) => rows0.reduce((a, r) => a + r[k], 0) / rows0.length; const max = (k) => Math.max(...rows0.map((r) => r[k]));
  const res = { cenario: label, amostras: rows0.length, mainMB: mb(avg('main')), mainPicoMB: mb(max('main')), mainCpuMedio: +avg('mainCpu').toFixed(1), filhosMB: mb(avg('kids')), filhosPicoMB: mb(max('kids')), filhosCpuMedio: +avg('kidsCpu').toFixed(1), maxFilhos: max('nk'), webviewMB: mb(avg('web')), webviewPicoMB: mb(max('web')), webviewCpuMedio: +avg('webCpu').toFixed(1) };
  console.log(JSON.stringify(res)); return res;
}
const waitDone = async (project, ids) => { for (let i = 0; i < 150; i++) { const t = (await inv('orch_snapshot', { projectPath: project })).tasks.filter((x) => ids.includes(x.id)); if (t.every((x) => !['running', 'planned', 'pending', 'blocked'].includes(x.status))) return t; await sleep(2000); } };
const out = [];
for (const p of [A, B]) { try { await inv('add_existing_project', { name: p.split('/').pop(), path: p }); } catch {} }
// 1) ociosa
out.push(await sample('1 IDE ociosa (2 projetos abertos)', 20));
// 3) dois projetos x tres agentes (codex, claude, codex), tarefas minimas somente leitura
const ids = {};
const mk = (project, agent, i) => inv('orch_task_create', { projectPath: project, input: { title: `Bench ${agent} ${i}`, description: 'Responda em uma linha: o que faz soma em calc.py? Nao altere nada.', assignee: agent, sandbox: 'read-only' } });
for (const p of [A, B]) { await inv('orch_settings_set', { projectPath: p, settings: { maxConcurrent: 3, maxPerAgent: 3, autoDispatch: false, autoAssign: false, autoFallback: false } }); ids[p] = []; for (const [i, a] of ['codex', 'claude', 'codex'].entries()) ids[p].push((await mk(p, a, i)).id); }
const t0 = Date.now();
const r3 = await sample('3 dois projetos x 3 agentes reais', 90, async () => { for (const p of [A, B]) for (const id of ids[p]) await inv('orch_task_start', { taskId: id, options: null }); await Promise.all([A, B].map((p) => waitDone(p, ids[p]))); });
const fin = await Promise.all([A, B].map(async (p) => (await inv('orch_snapshot', { projectPath: p })).tasks.map((t) => `${t.assignee}:${t.status}`)));
console.log(JSON.stringify({ estadosFinais: fin, duracaoMs: Date.now() - t0 }));
out.push({ ...r3, estadosFinais: fin });
// 4) canvas com muitos nós (clique real em "Adicionar painel" → Notas, pela interface)
const N = 40;
const nodes0 = await ev(`return document.querySelectorAll('.react-flow__node').length`).catch(() => -1);
let addMs = [];
out.push(await sample(`4 Canvas com ${N} notas`, 20, async () => { for (let i = 0; i < N; i++) { const t = performance.now(); await ev(`await __qa.click('Adicionar painel','button'); await __qa.sleep(120); const it=__qa.all('[role=menuitem]').find(e=>/^Notas/.test(e.textContent.trim())); if(it) it.click(); await __qa.sleep(60); return 1`).catch(() => {}); addMs.push(performance.now() - t); } }));
const nodes1 = await ev(`return document.querySelectorAll('.react-flow__node').length`).catch(() => -1);
addMs.sort((x, y) => x - y);
console.log(JSON.stringify({ nosAntes: nodes0, nosDepois: nodes1, adicionarMedianaMs: +addMs[Math.floor(addMs.length / 2)]?.toFixed(0) }));
// 5) alternancia de workspaces (backend)
const lat = []; for (let i = 0; i < 40; i++) { const t = performance.now(); await inv('tenancy_set_active', { tenantId: 'personal' }); await inv('list_projects'); lat.push(performance.now() - t); }
lat.sort((a, b) => a - b); console.log(JSON.stringify({ cenario: '5 alternancia de Workspace (Pessoal→Pessoal)', medianaMs: +lat[20].toFixed(1), p95Ms: +lat[37].toFixed(1) }));
console.log('RESUMO', JSON.stringify(out));
