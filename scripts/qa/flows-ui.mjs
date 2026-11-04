// Homologação do Workflow Builder na janela Tauri real (via ponte de QA), com AGENTE REAL (Codex) em projeto temporário.
// Uso: QA_PORT=… QA_TOKEN=… node scripts/qa/flows-ui.mjs   (o app de QA precisa estar com o projeto "Projeto QA" aberto)
import { ev } from './bootstrap.mjs';
import { readFileSync } from 'node:fs';
const CONNECT = readFileSync(new URL('./connect.js', import.meta.url), 'utf8');
const PRE = `
${CONNECT}
const P = () => document.querySelector('.orch-panel');
const tab = (name) => [...P().querySelectorAll('[role=radio], button, label')].find((e) => e.textContent.trim() === name);
const pb = (t) => [...P().querySelectorAll('button')].find((b) => b.textContent.trim().includes(t));
const setv = async (el, v) => { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); await __qa.sleep(120); };
const ensure = async () => {
  if (P()) return;
  await __qa.click('Novo canvas', 'button'); await __qa.sleep(1200);
  await __qa.click('Adicionar painel', 'button'); await __qa.sleep(500);
  __qa.all('[role=menuitem]').find((e) => e.textContent.trim().startsWith('Supervisor')).click(); await __qa.sleep(1800);
};
const home = async () => { for (let i = 0; i < 3; i++) { const back = [...P().querySelectorAll('.fb-toolbar button')].find((b) => b.textContent.trim() === 'Fluxos'); if (!back) break; back.click(); await __qa.sleep(500); } tab('Fluxos')?.click(); await __qa.sleep(400); };
const runToolbar = () => P().querySelector('[aria-label="Execução do fluxo"] .fb-toolbar')?.innerText.replace(/\\s+/g, ' ') || '';
const waitRun = async (ms) => { const t0 = Date.now(); await __qa.waitFor(() => P().querySelector('[aria-label="Execução do fluxo"]'), 15000, 'tela da execução'); while (Date.now() - t0 < ms && !/Concluída|Falhou|Cancelada/.test(runToolbar())) await __qa.sleep(1500); return runToolbar(); };
await ensure();
`;
const results = [];
let prefix = '';
const only = process.env.ONLY?.split(',');
const step = async (name, body, timeout = 90000) => {
  if (only && !only.includes(name.slice(0, 2))) return null;
  try {
    const v = await ev(PRE + prefix + body, timeout);
    results.push({ name, ok: true });
    console.log('✔', name, JSON.stringify(v));
    return v;
  } catch (e) {
    results.push({ name, ok: false });
    console.log('✘', name, String(e.message).slice(0, 240));
    return null;
  }
};
const TINY = 'Responda apenas com a palavra OK. Não leia nem altere arquivos e não rode comandos.';

await step(
  '01 aba Fluxos lista os 6 templates do backend',
  `tab('Fluxos').click(); await __qa.sleep(500); return { templates: [...P().querySelectorAll('.fb-list li strong')].length, text: P().innerText.includes('Code Review') }`,
);
await step(
  '02 criar fluxo novo e adicionar nós (Canvas externo intacto)',
  `tab('Fluxos').click(); await __qa.sleep(300); pb('Novo fluxo').click(); await __qa.sleep(600);
  for (const k of ['Planner','Agente','Validação','Resultado']) { [...P().querySelectorAll('.fb-palette button')].find((b) => b.textContent.includes(k)).click(); await __qa.sleep(250); }
  const nodes=[...P().querySelectorAll('[data-testid^=fb-node-]')].map((n) => n.dataset.testid);
  return { nodes, validacao: [...P().querySelectorAll('[role=status]')].map((s) => s.textContent)[0], saveDisabled: pb('Salvar').disabled }`,
);
await step(
  '03 usar template Code Review → editor com grafo conectado',
  `await home();
  const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.textContent.includes('Code Review') && l.textContent.includes('Usar')); [...li.querySelectorAll('button')].find((b) => b.textContent.trim()==='Usar').click(); await __qa.sleep(1500);
  return { nodes: [...P().querySelectorAll('[data-testid^=fb-node-]')].map((n) => n.dataset.testid), edges: P().querySelectorAll('.fb-graph .react-flow__edge').length, valid: P().innerText.includes('Fluxo válido') }`,
);
await step(
  '04 configurar agente (Codex) e prompt mínimo nos 2 nós, salvar',
  `
  for (const id of ['analysis','review']) {
    P().querySelector('[data-testid="fb-node-'+id+'"]').click(); await __qa.sleep(400);
    const sel = P().querySelector('#fb-agent'); await setv(sel, 'codex');
    await setv(P().querySelector('#fb-prompt'), ${JSON.stringify(TINY)});
  }
  pb('Salvar').click(); await __qa.sleep(1200);
  return { salvo: P().innerText.includes('Fluxo salvo') }`,
);
await step(
  '05 fechar e reabrir o editor: persistência (agente e prompt)',
  `
  await home();
  const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.querySelector('strong')?.textContent==='Code Review' && l.textContent.includes('Editar')); if (!li) throw new Error('fluxo Code Review não listado'); [...li.querySelectorAll('button')].find((b) => b.textContent.trim()==='Editar').click(); await __qa.sleep(1200);
  P().querySelector('[data-testid="fb-node-review"]').click(); await __qa.sleep(400);
  return { agent: P().querySelector('#fb-agent').value, prompt: P().querySelector('#fb-prompt').value.slice(0,30), versao: [...P().querySelectorAll('.fb-toolbar input')][0].value }`,
);
const run = await step(
  '06 executar o fluxo (Codex real) e acompanhar estados',
  `
  pb('Executar').click(); await __qa.sleep(2000);
  const seen = new Set(); const t0 = Date.now();
  while (Date.now() - t0 < 80000) { const t = P().innerText; for (const s of ['Executando','Concluído','Aguardando']) if (t.includes(s)) seen.add(s); if (/Concluída|Falhou|Cancelada/.test(t)) break; await __qa.sleep(1500); }
  return { estados: [...seen], run: P().querySelector('.fb-toolbar')?.innerText.replace(/\\s+/g,' ').slice(0,120) }`,
  120000,
);
await step(
  '07 execução: registro (logs) da tarefa e resultado final',
  `
  const t0 = Date.now(); while (Date.now() - t0 < 60000 && !/Concluída|Falhou|Cancelada/.test(P().innerText)) await __qa.sleep(1500);
  const link = [...P().querySelectorAll('.fb-link')][0]; link.click(); await __qa.sleep(400);
  const logBtn = pb('Ver registro'); if (logBtn) { logBtn.click(); await __qa.sleep(1200); }
  return { status: P().querySelector('.fb-toolbar')?.innerText.replace(/\\s+/g,' ').slice(0,100), eventos: P().querySelectorAll('[aria-label="Registro da tarefa"] li').length, etapas: [...P().querySelectorAll('[aria-label="Etapas da execução"] li')].map((l) => l.innerText.replace(/\\s+/g,' ').slice(0,60)) }`,
  120000,
);
await step(
  '08 duplicar fluxo',
  `await home(); 
  [...P().querySelectorAll('button')].find((b) => b.textContent.includes('Fluxos')).click(); await __qa.sleep(600);
  const before=[...P().querySelectorAll('.fb-list li')].filter((l)=>l.textContent.includes('Code Review')).length;
  const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.textContent.includes('Code Review') && l.querySelector('[title=Duplicar]')); li.querySelector('[title=Duplicar]').click(); await __qa.sleep(1200);
  return { antes: before, copia: P().innerText.includes('(cópia)') }`,
);
await step(
  '09 exportar JSON e importar o mesmo JSON',
  `await home(); 
  const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.textContent.includes('Code Review') && !l.textContent.includes('(cópia)') && l.querySelector('[title^="Copiar JSON"]'));
  li.querySelector('[title^="Copiar JSON"]').click(); await __qa.sleep(1200);
  let json = null; const ta = P().querySelector('textarea[aria-label^="Conteúdo do fluxo"]'); if (ta) json = ta.value; else { try { json = await navigator.clipboard.readText(); } catch {} }
  if (!json) { const exp = await window.__TAURI_INTERNALS__.invoke('flow_list'); const id = exp.find((f)=>f.name==='Code Review').id; json = await window.__TAURI_INTERNALS__.invoke('flow_export', { id }); }
  pb('Importar').click(); await __qa.sleep(400);
  const box = P().querySelector('textarea[aria-label^="Conteúdo do fluxo"]'); await setv(box, json);
  [...P().querySelectorAll('button')].find((b) => b.textContent.includes('Importar fluxo')).click(); await __qa.sleep(1200);
  return { formato: JSON.parse(json).format, importado: [...P().querySelectorAll('.fb-list li strong')].filter((s) => s.textContent==='Code Review').length }`,
);

// Fluxos de aprovação / condição / integração via IMPORTAÇÃO pela interface (JSON versionado real).
const FLOW = (name, def) =>
  JSON.stringify({ format: 'cactos-flow', version: 1, name, description: 'QA', definition: def });
const n = (id, kind, title, extra = {}) => ({
  id,
  kind,
  title,
  prompt: ['planner', 'agent', 'validation'].includes(kind) ? TINY : '',
  agent: ['planner', 'agent'].includes(kind) ? 'codex' : null,
  x: 0,
  y: 0,
  ...extra,
});
const APPROVAL = FLOW('QA Aprovação', {
  nodes: [n('a', 'agent', 'Agente'), n('ok', 'approval', 'Liberar'), n('r', 'result', 'Resultado')],
  edges: [
    { from: 'a', to: 'ok' },
    { from: 'ok', to: 'r' },
  ],
});
const COND = FLOW('QA Condição', {
  nodes: [
    n('a', 'agent', 'Agente'),
    n('v', 'validation', 'Checagem falha', { command: 'false', agent: null }),
    n('c', 'condition', 'Passou?'),
    n('good', 'result', 'Ramo verdadeiro'),
    n('bad', 'result', 'Ramo falso'),
  ],
  edges: [
    { from: 'a', to: 'v' },
    { from: 'v', to: 'c' },
    { from: 'c', to: 'good', branch: 'true' },
    { from: 'c', to: 'bad', branch: 'false' },
  ],
});
const BADINT = FLOW('QA Integração sem aprovação', {
  nodes: [n('a', 'agent', 'Agente'), n('m', 'integration', 'Integrar')],
  edges: [{ from: 'a', to: 'm' }],
});
const importUi = (json) =>
  `let box = P().querySelector('textarea[aria-label^="Conteúdo do fluxo"]'); if (!box) { pb('Importar').click(); await __qa.sleep(300); box = P().querySelector('textarea[aria-label^="Conteúdo do fluxo"]'); } await setv(box, ${JSON.stringify(json)}); [...P().querySelectorAll('button')].find((b) => b.textContent.includes('Importar fluxo')).click(); await __qa.sleep(1200);`;
await step(
  '10 integração sem aprovação é recusada na importação',
  `await home(); ${importUi(BADINT)} return { erro: [...P().querySelectorAll('[role=alert]')].map((a) => a.textContent)[0] || null, listado: P().innerText.includes('QA Integração sem aprovação') }`,
);
await step(
  '11 fluxo com aprovação: rejeitar → execução falha',
  `await home(); ${importUi(APPROVAL)}
  const run = async (label) => { const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.textContent.includes('QA Aprovação') && l.textContent.includes('Executar')); [...li.querySelectorAll('button')].find((b) => b.textContent.includes('Executar')).click(); await __qa.sleep(1500);
    const t0=Date.now(); while (Date.now()-t0<80000 && !P().innerText.includes('Aguarda aprovação')) await __qa.sleep(1500); return P().innerText.includes('Aguarda aprovação'); };
  const waiting = await run(); P().querySelector('[aria-label="Etapas da execução"]'); 
  [...P().querySelectorAll('button')].find((b) => b.textContent.trim()==='Rejeitar').click(); await __qa.sleep(1500);
  return { aguardou: waiting, status: P().querySelector('.fb-toolbar')?.innerText.replace(/\\s+/g,' ').slice(0,100), resultadoPulado: P().innerText.includes('Pulado') }`,
  120000,
);
await step(
  '12 mesmo fluxo: aprovar → conclui; e cancelar uma execução pendente',
  `
  const go = async () => { await home(); const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.querySelector('strong')?.textContent==='QA Aprovação'); [...li.querySelectorAll('button')].find((b) => b.textContent.includes('Executar')).click(); await __qa.sleep(1500);
    const t0=Date.now(); while (Date.now()-t0<80000 && !P().innerText.includes('Aguarda aprovação')) await __qa.sleep(1500); };
  await go(); [...P().querySelectorAll('button')].find((b) => b.textContent.trim()==='Aprovar').click(); await __qa.sleep(1500);
  const aprovado = await waitRun(60000);
  await go(); [...P().querySelectorAll('button')].find((b) => b.textContent.includes('Cancelar')).click(); await __qa.sleep(2500);
  return { aprovado, cancelado: runToolbar() }`,
  240000,
);
await step(
  '13 condição: só o ramo falso executa (validação real falha)',
  `await home(); ${importUi(COND)}
  await home();
  const li=[...P().querySelectorAll('.fb-list li')].find((l) => l.querySelector('strong')?.textContent==='QA Condição'); if (!li) throw new Error('fluxo QA Condição não listado: '+[...P().querySelectorAll('[role=alert]')].map((a)=>a.textContent));
  [...li.querySelectorAll('button')].find((b) => b.textContent.includes('Executar')).click(); await __qa.sleep(1500);
  const status = await waitRun(100000);
  return { status, etapas: [...P().querySelectorAll('[aria-label="Etapas da execução"] li')].map((l) => l.innerText.replace(/\\s+/g,' ').slice(0,70)) }`,
  180000,
);
console.log(JSON.stringify(results));
