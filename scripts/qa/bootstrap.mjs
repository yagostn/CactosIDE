// Prepara o app de QA: onboarding, projeto temporário, Canvas, painel Supervisor e aba Fluxos. Uso: QA_PORT/QA_TOKEN + node bootstrap.mjs <projeto>
import { HELPERS } from './qa-app.mjs';
export const ev = async (code, timeout = 120000) => {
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
export const inv = (cmd, args = {}) =>
  ev(
    `return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`,
  );
export async function bootstrap(project) {
  await ev(`for (let i=0;i<14;i++){ const t=__qa.text(); if(!/\\d de 5/.test(t) && !t.includes('Começar configuração')) break;
    for (const c of __qa.all('input[type=checkbox]')) if(!c.checked) c.click();
    const b=__qa.find('Concluir e continuar','button')||__qa.find('Pular por enquanto','button')||__qa.find('Continuar','button')||__qa.find('Pular apresentação','button')||__qa.find('Próximo','button');
    if(!b||b.disabled){ await __qa.sleep(300); continue;} b.click(); await __qa.sleep(500);} return 1`);
  await inv('add_existing_project', { name: 'Projeto QA', path: project });
  await ev('location.reload(); return 1');
  await new Promise((r) => setTimeout(r, 6000));
  await ev(`await __qa.waitFor(()=>__qa.text().includes('Projeto QA'),30000,'projeto'); await __qa.click('Criar canvas'); await __qa.sleep(1000);
    await __qa.click('Adicionar painel','button'); await __qa.sleep(500);
    __qa.all('[role=menuitem]').find(e=>e.textContent.trim().startsWith('Supervisor')).click(); await __qa.sleep(1200);
    await __qa.click('Fluxos','button, label, [role=radio]'); await __qa.sleep(800); return 1`);
}
if (process.argv[1]?.endsWith('bootstrap.mjs')) {
  await bootstrap(process.argv[2]);
  console.log('pronto');
}
