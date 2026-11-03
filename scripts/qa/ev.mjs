// Avalia JS na webview do app de QA em execução. Uso: QA_PORT=… QA_TOKEN=… node scripts/qa/ev.mjs "return __qa.text()"
import { HELPERS } from './qa-app.mjs';
const code = process.argv[2] ?? (await new Response(process.stdin).text());
const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, {
  method: 'POST',
  headers: { 'x-qa-token': process.env.QA_TOKEN },
  body: HELPERS + '\n' + code,
});
const body = await r.json();
console.log(body.ok ? body.value : `ERRO: ${body.value ?? body.error}`);
