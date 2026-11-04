// uso: node send.mjs "<texto com \r>"   — escreve no PTY do terminal do projeto QA e imprime geometria
const text = process.argv[2].replace(/\\r/g, '\r').replace(/\\e/g, '\x1b').replace(/\\n/g, '\n');
const code = `
const T = (await window.__TAURI_INTERNALS__.invoke('list_terminals', { projectPath: ${JSON.stringify(process.env.QA_PROJECT)}, workspaceId: null }).catch(async () => await window.__TAURI_INTERNALS__.invoke('list_terminals', { projectPath: ${JSON.stringify(process.env.QA_PROJECT)} })));
const t = T.filter(x => x.status === 'running').find(x => !x.agentId) ?? T.find(x => x.status === 'running');
await window.__TAURI_INTERNALS__.invoke('write_terminal', { sessionId: t.id, data: ${JSON.stringify(text)} });
return { id: t.id, n: T.length };`;
const r = await fetch(`http://127.0.0.1:${process.env.QA_PORT}/eval`, { method: 'POST', headers: { 'x-qa-token': process.env.QA_TOKEN }, body: code });
console.log((await r.text()).slice(0, 300));
