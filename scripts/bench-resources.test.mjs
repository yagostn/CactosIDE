import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, parsePs } from './bench-resources.mjs';

const PS = `
  100     1  204800  3.5 /Applications/Cactos IDE.app/Contents/MacOS/cactos-ide
  101   100  409600  1.0 /System/Library/Frameworks/WebKit.framework/WebContent
  102   100  102400 12.0 /usr/local/bin/claude --print
  103   102   51200  4.0 node /x/mcp-server.js
  104   100   20480  0.0 /usr/local/bin/codex exec
  200     1  999999 90.0 /other/unrelated
`;

test('separa processo principal, WebView e agentes sem contar processos de fora da árvore', () => {
  const rows = parsePs(PS);
  assert.equal(rows.length, 6);
  const r = classify(rows, 100);
  assert.equal(r.main.rssMb, 200);
  assert.deepEqual([r.webview.processes, r.webview.rssMb], [1, 400]);
  assert.equal(r.agents.processes, 3);
  assert.equal(r.agents.rssMb, 100 + 50 + 20);
});

test('sem filhos reporta zero em vez de inventar valores', () => {
  const r = classify(parsePs('7 1 1024 0.1 /bin/cactos-ide'), 7);
  assert.deepEqual([r.webview.processes, r.agents.processes], [0, 0]);
});
