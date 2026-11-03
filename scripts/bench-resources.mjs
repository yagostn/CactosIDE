#!/usr/bin/env node
// Mede RAM/CPU da Cactos IDE separando: processo principal, WebView e processos dos agentes (claude/codex/gemini).
// Uso: node scripts/bench-resources.mjs --pid <PID do processo principal> [--seconds 30] [--interval 1] [--label "1 projeto, 1 agente"]
// Só mede o que existe: se não há WebView/agentes na árvore, reporta 0 processos (não inventa números).
// Em macOS/Linux usa `ps`; no Windows não é suportado por este script.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function parsePs(output) {
  return output
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, rss, cpu, command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      rssKb: Number(rss),
      cpu: Number(cpu),
      command,
    }));
}

export function descendants(rows, rootPid) {
  const out = [];
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    for (const row of rows) if (row.ppid === parent) (out.push(row), queue.push(row.pid));
  }
  return out;
}

const AGENT = /(^|[\\/\s])(claude|codex|gemini)(\s|$)/i;
const WEBVIEW = /(WebKit|WebContent|msedgewebview2|WebKitWebProcess)/i;

export function classify(rows, rootPid) {
  const root = rows.find((row) => row.pid === rootPid);
  const tree = descendants(rows, rootPid);
  const roots = tree.filter((row) => AGENT.test(row.command));
  // Subprocessos do agente (MCPs, node, shells) contam como consumo do agente, não da IDE.
  const agents = [...new Set(roots.flatMap((row) => [row, ...descendants(rows, row.pid)]))];
  const web = tree.filter((row) => WEBVIEW.test(row.command) && !agents.includes(row));
  const sum = (list, key) => list.reduce((total, row) => total + row[key], 0);
  return {
    main: { rssMb: (root?.rssKb ?? 0) / 1024, cpu: root?.cpu ?? 0 },
    webview: { processes: web.length, rssMb: sum(web, 'rssKb') / 1024, cpu: sum(web, 'cpu') },
    agents: {
      processes: agents.length,
      rssMb: sum(agents, 'rssKb') / 1024,
      cpu: sum(agents, 'cpu'),
    },
  };
}

function snapshot(pid) {
  return classify(
    parsePs(execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,%cpu=,command='], { encoding: 'utf8' })),
    pid,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const pid = Number(arg('pid'));
  if (!Number.isInteger(pid)) {
    console.error('Informe --pid <PID do processo principal da Cactos IDE>');
    process.exit(2);
  }
  const seconds = Number(arg('seconds', 30));
  const interval = Number(arg('interval', 1));
  const samples = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    samples.push(snapshot(pid));
    execFileSync('sleep', [String(interval)]);
  }
  const peak = (pick) => Math.max(...samples.map(pick));
  const mean = (pick) => samples.reduce((t, s) => t + pick(s), 0) / samples.length;
  console.log(
    JSON.stringify(
      {
        label: arg('label', ''),
        samples: samples.length,
        mainRssMb: { mean: mean((s) => s.main.rssMb), peak: peak((s) => s.main.rssMb) },
        mainCpuPct: { mean: mean((s) => s.main.cpu), peak: peak((s) => s.main.cpu) },
        webviewRssMb: { mean: mean((s) => s.webview.rssMb), peak: peak((s) => s.webview.rssMb) },
        agentsRssMb: { mean: mean((s) => s.agents.rssMb), peak: peak((s) => s.agents.rssMb) },
        agentProcessesPeak: peak((s) => s.agents.processes),
        note: 'No macOS os processos WebKit WebContent não são filhos do app: webviewRssMb=0 NÃO significa ausência de WebView. Meça-os à parte (Monitor de Atividade) até haver coleta nativa.',
      },
      null,
      2,
    ),
  );
}
