/**
 * O cacto da marca em traços SVG e os seis ramos com as funções do app.
 * Usado na abertura (desenho automático) e na seção que cresce com o scroll.
 * Geometria num viewBox 1200×720, com o cacto centrado em (600, 360).
 */

export type Branch = { id: string; title: string; text: string; side: 'left' | 'right'; row: 0 | 1 | 2; path: string };

export const BRANCHES: Branch[] = [
  { id: 'canvas', title: 'Canvas', text: 'Agentes, notas e terminais numa mesa visual.', side: 'left', row: 0, path: 'M538 330 H430 Q410 330 410 310 V170 Q410 150 390 150 H258' },
  { id: 'terminal', title: 'Terminal', text: 'O shell real do sistema, em abas, local ou via SSH.', side: 'left', row: 1, path: 'M512 360 H258' },
  { id: 'chat', title: 'Chat', text: 'Converse com Claude Code, Codex ou Gemini.', side: 'left', row: 2, path: 'M538 388 H430 Q410 388 410 408 V550 Q410 570 390 570 H258' },
  { id: 'agentes', title: 'Agentes', text: 'Claude Code, Codex, Gemini e outros CLIs.', side: 'right', row: 0, path: 'M603 276 V190 Q603 150 643 150 H942' },
  { id: 'git', title: 'Git', text: 'Diff, stage, commit e pull request no painel.', side: 'right', row: 1, path: 'M680 342 H760 Q780 342 780 351 Q780 360 790 360 H942' },
  { id: 'tarefas', title: 'Tarefas', text: 'Issues e projetos do GitHub dentro do app.', side: 'right', row: 2, path: 'M603 446 V550 Q603 570 623 570 H942' },
];

/** Centro de cada traço da marca (o "<", o tronco e o braço), no espaço 512×470 do PNG. */
const MARK_STROKES = [
  'M172 104 L58 228 L172 352',
  'M265 58 V420',
  'M304 318 H342 C392 318 424 288 424 238 V150',
];

function markGroup(): string {
  // 512×470 → ~0.42, centrado em (600, 360).
  return `<g class="lp-cx-mark" transform="translate(492 262) scale(0.42)">${MARK_STROKES.map(
    (d, i) => `<path class="lp-cx-stroke" style="--s:${i}" d="${d}" pathLength="1" />`,
  ).join('')}</g>`;
}

function rings(): string {
  return `<g class="lp-cx-rings"><circle cx="600" cy="360" r="150" /><circle cx="600" cy="360" r="210" /><circle class="lp-cx-ring-dash" cx="600" cy="360" r="270" /></g>`;
}

/** SVG completo. `pulses` acrescenta partículas que correm pelos ramos (SMIL). */
export function cactusSvg(options: { pulses: boolean; idPrefix: string }): string {
  const traces = BRANCHES.map(
    (branch, i) => `<path id="${options.idPrefix}-${branch.id}" class="lp-cx-trace" data-branch="${branch.id}" style="--b:${i}" d="${branch.path}" pathLength="1" /><circle class="lp-cx-end" data-branch-end="${branch.id}" style="--b:${i}" cx="${branch.side === 'left' ? 258 : 942}" cy="${[150, 360, 570][branch.row]}" r="5" />`,
  ).join('');
  const pulses = options.pulses
    ? BRANCHES.map(
        (branch, i) => `<circle class="lp-cx-pulse" data-pulse="${branch.id}" r="3.5"><animateMotion dur="${2.2 + (i % 3) * 0.4}s" begin="${(i * 0.37).toFixed(2)}s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="linear"><mpath href="#${options.idPrefix}-${branch.id}" /></animateMotion></circle>`,
      ).join('')
    : '';
  return `<svg class="lp-cx-svg" viewBox="0 0 1200 720" aria-hidden="true"><defs><filter id="${options.idPrefix}-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter></defs>${rings()}<g filter="url(#${options.idPrefix}-glow)">${traces}${pulses}${markGroup()}</g></svg>`;
}

/** Ícones de traço (24×24) de cada ramo, desenhados no mesmo estilo dos ícones do app. */
const BRANCH_ICONS: Record<string, string> = {
  canvas: '<rect x="3" y="3" width="7" height="6" rx="1.5"/><rect x="14" y="15" width="7" height="6" rx="1.5"/><path d="M10 6h3.5a1.5 1.5 0 0 1 1.5 1.5V15"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7.5 9.5 3 2.5-3 2.5M13 15h4"/>',
  chat: '<path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4 20l1.2-4.3A7.5 7.5 0 1 1 20 12.5z"/><path d="M9 11h6M9 14h3.5"/>',
  agentes: '<rect x="5" y="7" width="14" height="12" rx="3"/><path d="M12 3v4M9.5 12v1.5M14.5 12v1.5M2.5 12v3M21.5 12v3"/>',
  git: '<circle cx="6" cy="5.5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="8.5" r="2"/><path d="M6 7.5v9M18 10.5c0 4-5 3.5-10.6 6.6"/>',
  tarefas: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11"/><circle cx="5" cy="18" r="1.4"/>',
};

/** SVG do ícone de uma função (canvas, terminal, chat, agentes, git, tarefas). */
export function featureIcon(id: string): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${BRANCH_ICONS[id] ?? ''}</svg>`;
}

function branchIcon(id: string): string {
  return `<i class="lp-cx-icon" aria-hidden="true">${featureIcon(id)}</i>`;
}

/** Rótulos HTML posicionados sobre as pontas dos ramos. */
export function branchNodes(withText: boolean): string {
  return BRANCHES.map(
    (branch, i) => `<div class="lp-cx-node is-${branch.side} is-row-${branch.row}" data-node="${branch.id}" style="--b:${i}">${branchIcon(branch.id)}<div class="lp-cx-node-text"><b>${branch.title}</b>${withText ? `<span>${branch.text}</span>` : ''}</div></div>`,
  ).join('');
}

/**
 * Mini onboarding do hero: cada passo destaca uma área do print (em % da imagem 1440×900)
 * e posiciona o balão perto dela. Ordem real de uso do app.
 */
export type TourStep = { title: string; text: string; area: [number, number, number, number]; tip: [number, number] };

export const TOUR: TourStep[] = [
  { title: 'Abra um projeto', text: 'Escolha uma pasta local, um repositório Git ou um servidor via SSH. Ele aparece aqui com os seus canvas.', area: [0.5, 9.5, 18.5, 29], tip: [21, 12] },
  { title: 'Peça ao agente', text: 'Descreva a tarefa no chat e escolha quem faz: Claude Code, Codex, Gemini ou outro CLI instalado.', area: [22, 86.6, 47.4, 9.2], tip: [31, 60] },
  { title: 'Acompanhe o plano', text: 'O agente lê o projeto, propõe um plano e conta o que mudou. Nada é aplicado sem você ver.', area: [20.2, 12, 50.8, 31.5], tip: [30, 46] },
  { title: 'Revise e faça o commit', text: 'O painel do Git lista cada arquivo alterado. Coloque em stage, escreva a mensagem e faça o commit.', area: [72.3, 4.8, 27.5, 51], tip: [42.5, 22] },
];
