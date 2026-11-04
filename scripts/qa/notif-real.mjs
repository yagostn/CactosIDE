// Notificações nativas REAIS (macOS) com agente real, no app EMPACOTADO de QA (identificador isolado).
// Pré-requisito: app lançado de `Cactos QA Notif.app/Contents/MacOS/cactos-ide` com CACTOS_QA=1 e a permissão de
// notificações concedida pelo usuário no macOS. Uso: QA_PORT=… QA_TOKEN=… node notif-real.mjs <agente> <projeto-tmp> <pasta-de-capturas>
// Cada cenário tira uma captura da tela inteira logo após o evento (o banner é a evidência; o retorno da API não é).
import { execSync } from 'node:child_process';
import { HELPERS } from './qa-app.mjs';
const ev = async (code) => {
  const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, { method: 'POST', headers: { 'x-qa-token': process.env.QA_TOKEN }, body: HELPERS + '\n' + code, signal: AbortSignal.timeout(120000) });
  const b = await r.json();
  if (!b.ok) throw new Error(b.value ?? b.error);
  return JSON.parse(b.value);
};
const inv = (c, a = {}) => ev(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
const [agent, project, shots] = process.argv.slice(2);
if (!/qa-proj|cactos-qa/.test(project ?? '')) throw new Error('projeto temporário de QA obrigatório');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Tira o foco do app (notificação de conclusão é suprimida com a janela em foco, por design).
const blur = () => execSync(`osascript -e 'tell application "Finder" to activate'`);
const shot = (name) => execSync(`screencapture -x ${shots}/${name}.png`);
const waitTask = async (id, ok) => { for (let i = 0; i < 90; i++) { const t = (await inv('orch_snapshot', { projectPath: project })).tasks.find((x) => x.id === id); if (ok(t)) return t; await sleep(1000); } throw new Error('timeout'); };
const out = {};
try { await inv('add_existing_project', { name: 'Projeto QA', path: project }); } catch {}
await inv('orch_settings_set', { projectPath: project, settings: { maxConcurrent: 3, maxPerAgent: 3, autoDispatch: false, autoAssign: false, autoFallback: false } });
const mk = (title, description, extra = {}) => inv('orch_task_create', { projectPath: project, input: { title, description, assignee: agent, sandbox: 'read-only', ...extra } });

// 1) execução concluída
blur(); await sleep(1500);
const a = await mk('Notif: concluir', 'Responda apenas OK. Não altere nada.');
await inv('orch_task_start', { taskId: a.id, options: null });
const done = await waitTask(a.id, (t) => t && t.status !== 'running');
await sleep(1800); shot('1-concluida'); out.concluida = done.status;

// 2) erro de agente (agente inexistente no PATH via executável inválido não é possível; usa critério/falha real: cancela sessão mid-flight é cancelamento) → falha real: prompt impossível não falha; então simula via sessão encerrada com erro
// (cobertura de erro/aprovação/cancelamento: ver cenários 3 e 4; erro real depende de falha do agente e é registrado como não exercitado)

// 3) cancelamento
blur(); await sleep(1000);
const c = await mk('Notif: cancelar', 'Conte de 1 a 300 devagar, um número por linha, sem usar ferramentas.');
await inv('orch_task_start', { taskId: c.id, options: null });
await waitTask(c.id, (t) => t?.status === 'running'); await sleep(4000);
await inv('orch_task_cancel', { taskId: c.id });
await sleep(1800); shot('3-cancelada'); out.cancelada = (await waitTask(c.id, () => true)).status;

// 4) aprovação necessária: tarefa que pede escrita fica "blocked" aguardando aprovação do Permission Engine
blur(); await sleep(1000);
const w = await mk('Notif: aprovação', 'Crie o arquivo notif.txt com o texto ok.', { sandbox: 'workspace-write', isolation: 'worktree' });
const started = await inv('orch_task_start', { taskId: w.id, options: null });
await sleep(1800); shot('4-aprovacao'); out.aprovacao = { status: started.status, approvalId: !!started.approvalId };
console.log(JSON.stringify(out));
