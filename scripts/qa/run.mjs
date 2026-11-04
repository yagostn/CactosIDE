import { readFileSync } from 'node:fs';
const [file] = process.argv.slice(2);
const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, { method: 'POST', headers: { 'x-qa-token': process.env.QA_TOKEN }, body: readFileSync(file, 'utf8'), signal: AbortSignal.timeout(120000) });
const t = await r.text(); let b; try { b = JSON.parse(t); } catch { console.log('RAW:', t.slice(0, 400)); process.exit(1); }
if (!b.ok) { console.log('ERRO:', b.value ?? b.error); process.exit(1); }
console.log(JSON.stringify(JSON.parse(b.value), null, 1));
