// Homologação com AGENTE REAL (CLI instalada e autenticada) em projeto temporário. Uso:
//   QA_PORT=… QA_TOKEN=… node scripts/qa/real-agent.mjs <agente> <caminho-do-projeto-temporario>
// Tarefa pequena e reversível: criar um arquivo num worktree isolado e verificá-lo por evidência.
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
  ev(
    `return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`,
  );
const [agent, project] = process.argv.slice(2);
if (!agent || !project?.startsWith('/'))
  throw new Error('uso: real-agent.mjs <agente> <projeto-temporario>');
if (!/qa-proj|cactos-qa/.test(project))
  throw new Error('recuso rodar fora de um projeto temporário de QA');
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

let task = await inv('orch_task_create', {
  projectPath: project,
  input: {
    title: `QA ${agent}: criar arquivo`,
    description:
      'Crie o arquivo qa-hello.txt na raiz do projeto contendo exatamente o texto: ola cactos. Não altere mais nada e não rode outros comandos.',
    assignee: agent,
    sandbox: 'workspace-write',
    isolation: 'worktree',
    criteria: [
      { text: 'o arquivo qa-hello.txt existe e tem o texto', command: 'cat qa-hello.txt' },
    ],
  },
});
log(`tarefa criada ${task.id} (${task.status})`);
task = await inv('orch_task_start', { taskId: task.id, options: null });
log(`start → ${task.status}${task.approvalId ? ` (aprovação ${task.approvalId})` : ''}`);
if (task.status === 'blocked' && task.approvalId) {
  await inv('resolve_approval', { approvalId: task.approvalId, decision: 'approved' });
  log('aprovação de escrita concedida pelo caminho do Permission Engine');
  task = await inv('orch_task_start', {
    taskId: task.id,
    options: { approvalId: task.approvalId, forceOverlap: false },
  });
  log(`start com aprovação → ${task.status}`);
}
for (let i = 0; i < 90 && ['running', 'planned', 'blocked'].includes(task.status); i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const snap = await inv('orch_snapshot', { projectPath: project });
  task = snap.tasks.find((t) => t.id === task.id);
}
log(`estado final do agente: ${task.status}${task.error ? ` — ${task.error}` : ''}`);
if (task.status === 'review') {
  task = await inv('orch_task_verify', { taskId: task.id, criterionId: task.criteria[0].id });
  const c = task.criteria[0];
  log(`critério por evidência: ${c.state} — ${c.evidence?.detail}`);
}
const events = await inv('orch_task_events', { taskId: task.id });
console.log(
  JSON.stringify(
    {
      agent,
      status: task.status,
      worktree: task.worktreePath,
      branch: task.branch,
      changedFiles: task.changedFiles,
      result: (task.result || '').slice(0, 300),
      criteria: task.criteria.map((c) => ({ state: c.state, detail: c.evidence?.detail })),
      events: events.map((e) => e.kind).reverse(),
    },
    null,
    1,
  ),
);
