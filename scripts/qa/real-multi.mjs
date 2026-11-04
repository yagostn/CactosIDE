// Homologação com DOIS agentes reais (CLIs instaladas e autenticadas) em projeto temporário. Uso:
//   QA_PORT=… QA_TOKEN=… node scripts/qa/real-multi.mjs <codex> <claude> <projeto-temporario>
// Fases: A) sequencial com dependência e transferência de contexto; B) paralelo em tarefas independentes;
// C) falha controlada por critério de evidência. Prompts mínimos (consumo pequeno); nada é integrado ao projeto.
import { HELPERS } from './qa-app.mjs';
const ev = async (code, timeout = 120000) => {
  const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, {
    method: 'POST',
    headers: { 'x-qa-token': process.env.QA_TOKEN },
    body: HELPERS + '\n' + code,
    signal: AbortSignal.timeout(timeout),
  });
  const b = await r.json();
  if (!b.ok) throw new Error(b.value ?? b.error);
  return JSON.parse(b.value);
};
const inv = (cmd, args) =>
  ev(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const [implementer, reviewer, project] = process.argv.slice(2);
if (!implementer || !reviewer || !project?.startsWith('/'))
  throw new Error('uso: real-multi.mjs <agente-impl> <agente-revisor> <projeto-temporario>');
if (!/qa-proj|cactos-qa/.test(project)) throw new Error('recuso rodar fora de um projeto temporário de QA');
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
const snap = async () => (await inv('orch_snapshot', { projectPath: project })).tasks;
const get = async (id) => (await snap()).find((t) => t.id === id);
const create = (input) => inv('orch_task_create', { projectPath: project, input });

async function start(task) {
  let t = await inv('orch_task_start', { taskId: task.id, options: null });
  if (t.status === 'blocked' && t.approvalId) {
    await inv('resolve_approval', { approvalId: t.approvalId, decision: 'approved' });
    t = await inv('orch_task_start', { taskId: task.id, options: { approvalId: t.approvalId, forceOverlap: false } });
  }
  return t;
}
async function waitEnd(id, secs = 360) {
  for (let i = 0; i < secs / 4; i++) {
    const t = await get(id);
    if (t && !['running', 'planned', 'blocked', 'pending'].includes(t.status)) return t;
    await new Promise((r) => setTimeout(r, 4000));
  }
  return get(id);
}
const brief = (t) => ({ agent: t.assignee, status: t.status, session: (t.sessionId || '').slice(0, 8), result: (t.result || '').slice(0, 240), changed: t.changedFiles, error: t.error });
const out = {};

// Concorrência suficiente para a fase paralela.
await inv('orch_settings_set', { projectPath: project, settings: { maxConcurrent: 4, maxPerAgent: 2, autoDispatch: false, autoAssign: false, autoFallback: false } });

// ── A) sequencial: implementa → (critério por evidência) → revisa com o contexto da etapa anterior
const impl = await create({
  title: 'Implementar multiplica',
  description: 'Em calc.py adicione a função multiplica(a, b) que retorna a * b. Não altere mais nada e não rode comandos.',
  assignee: implementer,
  sandbox: 'workspace-write',
  isolation: 'worktree',
  criteria: [{ text: 'calc.py define multiplica', command: "grep -q 'def multiplica' calc.py" }],
});
log(`A1 ${implementer} iniciado`);
await start(impl);
let a1 = await waitEnd(impl.id);
log(`A1 → ${a1.status}`);
if (a1.status === 'review') a1 = await inv('orch_task_verify', { taskId: impl.id, criterionId: a1.criteria[0].id });
log(`A1 critério: ${a1.criteria[0].state} (${a1.criteria[0].evidence?.detail?.slice(0, 80)})`);
if (a1.criteria[0].state === 'met') a1 = await inv('orch_task_complete', { taskId: impl.id });
out.A1 = { ...brief(a1), criteria: a1.criteria.map((c) => c.state), worktree: a1.worktreePath };

const rev = await create({
  title: 'Revisar multiplica',
  description: 'Revise SOMENTE a função multiplica adicionada em calc.py pela etapa anterior. Responda em até 3 linhas: está correta? sugira um teste. Não altere arquivos.',
  assignee: reviewer,
  sandbox: 'read-only',
  dependsOn: [impl.id],
});
log(`A2 ${reviewer} iniciado (depende de A1: ${a1.status})`);
await start(rev);
const a2 = await waitEnd(rev.id);
const ctx = (await inv('orch_task_events', { taskId: rev.id })).filter((e) => e.kind === 'context.sent').map((e) => e.message);
out.A2 = { ...brief(a2), contextSent: ctx };
log(`A2 → ${a2.status}`);

// ── B) paralelo: duas tarefas independentes, um agente de cada vez em cada
const [p1, p2] = await Promise.all([
  create({ title: 'Paralelo 1', description: 'Liste em uma linha os arquivos .py do projeto. Não altere nada.', assignee: implementer, sandbox: 'read-only' }),
  create({ title: 'Paralelo 2', description: 'Diga em uma linha o que faz a função soma de calc.py. Não altere nada.', assignee: reviewer, sandbox: 'read-only' }),
]);
await Promise.all([start(p1), start(p2)]);
const running = (await snap()).filter((t) => t.status === 'running' && [p1.id, p2.id].includes(t.id)).length;
log(`B simultâneas em execução logo após o start: ${running}`);
const [b1, b2] = await Promise.all([waitEnd(p1.id), waitEnd(p2.id)]);
out.B = { simultaneasNoStart: running, p1: brief(b1), p2: brief(b2), janelas: [[b1.startedAt, b1.endedAt], [b2.startedAt, b2.endedAt]] };

// ── C) falha controlada: critério impossível → a tarefa NÃO é concluída
const bad = await create({
  title: 'Falha controlada',
  description: 'Responda apenas OK. Não altere nada.',
  assignee: implementer,
  sandbox: 'read-only',
  criteria: [{ text: 'arquivo inexistente deve existir', command: 'test -f arquivo-que-nao-existe.txt' }],
});
await start(bad);
let c1 = await waitEnd(bad.id);
if (c1.status === 'review') c1 = await inv('orch_task_verify', { taskId: bad.id, criterionId: c1.criteria[0].id });
let completeErr = null;
try { await inv('orch_task_complete', { taskId: bad.id }); } catch (e) { completeErr = String(e.message || e).slice(0, 160); }
out.C = { status: (await get(bad.id)).status, critério: c1.criteria[0].state, concluirRecusado: completeErr };

// ── consolidado
const all = await snap();
out.consolidado = all.map((t) => `${t.title} · ${t.assignee} · ${t.status}`);
console.log(JSON.stringify(out, null, 1));
