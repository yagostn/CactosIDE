/**
 * Animações da landing. `initLandingMotion` liga tudo e devolve a função que desliga:
 * a landing é re-renderizada por innerHTML (toast, login), então observers, timers e
 * listeners precisam ser descartados antes de cada render.
 */

import { branchNodes, cactusSvg, BRANCHES, TOUR } from './landing-cactus';

const INTRO_KEY = 'cactos.intro.v1';
/** Estado da abertura no carregamento da página; sobrevive aos re-renders da landing. */
let introState: 'idle' | 'playing' | 'done' = 'idle';

function markReady() {
  document.querySelector('.lp')?.classList.add('is-ready');
}

/**
 * Abertura: o cacto se desenha, ramifica até as funções do app e se abre num clarão
 * que revela o hero. Uma vez por sessão; pulável com clique, Esc ou Enter.
 */
function playIntro(reduced: boolean) {
  let seen = false;
  try {
    seen = sessionStorage.getItem(INTRO_KEY) === '1';
  } catch {
    // sem storage: mostra a abertura
  }
  if (introState !== 'idle' || reduced || seen || window.location.hash) {
    if (introState !== 'playing') introState = 'done';
    return;
  }
  introState = 'playing';
  try {
    sessionStorage.setItem(INTRO_KEY, '1');
  } catch {
    // ignora
  }
  const overlay = document.createElement('div');
  overlay.className = 'lp-intro';
  overlay.setAttribute('role', 'presentation');
  overlay.innerHTML = `<div class="lp-intro-grid"></div><div class="lp-intro-scan"></div><div class="lp-cx lp-cx-intro">${cactusSvg({ pulses: true, idPrefix: 'intro' })}${branchNodes(false)}</div><div class="lp-intro-hud"><span>cactos</span><span class="lp-intro-status">iniciando workspace</span><span class="lp-intro-count">000</span></div><div class="lp-intro-bar"><span></span></div><button class="lp-intro-skip" type="button">Pular</button>`;
  document.body.append(overlay);
  document.documentElement.classList.add('lp-intro-lock');

  const timers: number[] = [];
  const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
  const count = overlay.querySelector<HTMLElement>('.lp-intro-count')!;
  const status = overlay.querySelector<HTMLElement>('.lp-intro-status')!;
  const started = performance.now();
  const total = 2900;
  let raf = 0;
  const tick = () => {
    const t = Math.min(1, (performance.now() - started) / total);
    count.textContent = String(Math.round((1 - Math.pow(1 - t, 2.2)) * 100)).padStart(3, '0');
    overlay.style.setProperty('--load', t.toFixed(3));
    if (t < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    timers.forEach((id) => window.clearTimeout(id));
    cancelAnimationFrame(raf);
    overlay.classList.add('is-open');
    introState = 'done';
    markReady();
    document.documentElement.classList.remove('lp-intro-lock');
    window.removeEventListener('keydown', onKey);
    window.setTimeout(() => overlay.remove(), 900);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') finish();
  };
  window.addEventListener('keydown', onKey);
  overlay.addEventListener('click', finish);

  requestAnimationFrame(() => overlay.classList.add('is-draw'));
  at(1250, () => {
    overlay.classList.add('is-branch');
    status.textContent = 'ramificando';
  });
  at(2500, () => (status.textContent = 'pronto'));
  at(total + 150, finish);
}

const TERMINAL_SCRIPT: Array<{ text: string; kind: 'cmd' | 'out' | 'ok' | 'dim' }> = [
  { text: 'pnpm dev', kind: 'cmd' },
  { text: '> acme-checkout@0.4.0 dev', kind: 'dim' },
  { text: '  VITE v7.1.9  pronto em 312 ms', kind: 'ok' },
  { text: '  ➜  Local:   http://localhost:5173/', kind: 'out' },
  { text: 'pnpm test validators', kind: 'cmd' },
  { text: ' ✓ tests/checkout/validators.test.ts (24)', kind: 'ok' },
  { text: ' Test Files  1 passed (1)', kind: 'out' },
  { text: 'git status --short', kind: 'cmd' },
  { text: ' M src/checkout/AddressForm.tsx', kind: 'out' },
  { text: ' M src/checkout/validators.ts', kind: 'out' },
  { text: '?? tests/checkout/validators.test.ts', kind: 'out' },
];

/** Roteiros dos nós "ao vivo" do canvas da seção de modos. */
const CANVAS_LOGS: Record<string, Array<{ text: string; kind: 'read' | 'edit' | 'run' | 'ok' | 'note' | 'cmd' | 'out' }>> = {
  claude: [
    { text: 'Lendo src/checkout/AddressForm.tsx', kind: 'read' },
    { text: 'Lendo src/checkout/validators.ts', kind: 'read' },
    { text: 'Editando validators.ts  +12 −3', kind: 'edit' },
    { text: 'Editando AddressForm.tsx  +36 −8', kind: 'edit' },
    { text: 'Rodando pnpm test validators', kind: 'run' },
    { text: '24 testes passaram', kind: 'ok' },
    { text: 'Pronto. Aguardando sua revisão.', kind: 'note' },
  ],
  codex: [
    { text: 'Aguardando o diff do Claude Code', kind: 'note' },
    { text: 'Revisando validators.ts', kind: 'read' },
    { text: 'Sugestão: cobrir CEP vazio', kind: 'edit' },
    { text: 'Sugestão: aceitar CEP com espaço', kind: 'edit' },
    { text: 'Revisão anexada ao objetivo', kind: 'ok' },
  ],
  term: [
    { text: 'pnpm dev', kind: 'cmd' },
    { text: 'VITE pronto em 312 ms', kind: 'ok' },
    { text: '➜ localhost:5173', kind: 'out' },
    { text: 'hmr validators.ts', kind: 'out' },
    { text: 'hmr AddressForm.tsx', kind: 'out' },
    { text: 'GET /checkout 200', kind: 'out' },
  ],
};

export function initLandingMotion(root: HTMLElement): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  playIntro(reduced);
  if (introState === 'done') markReady();
  const cleanups: Array<() => void> = [];
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };
  const clearTimers = () => {
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
  };

  // Revelação ao rolar. Filhos de [data-stagger] entram em sequência.
  root.querySelectorAll<HTMLElement>('[data-stagger]').forEach((group) => {
    Array.from(group.children).forEach((child, index) => {
      (child as HTMLElement).dataset.reveal ??= '';
      (child as HTMLElement).style.setProperty('--d', `${index * 70}ms`);
    });
  });
  const revealables = root.querySelectorAll<HTMLElement>('[data-reveal]');
  if (reduced || !('IntersectionObserver' in window)) {
    revealables.forEach((el) => el.classList.add('is-in'));
  } else {
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        }),
      { threshold: 0.18, rootMargin: '0px 0px -8% 0px' },
    );
    revealables.forEach((el) => observer.observe(el));
    cleanups.push(() => observer.disconnect());
  }

  // Nav ganha fundo ao rolar; o screenshot do hero se endireita conforme a página desce.
  const nav = root.querySelector<HTMLElement>('.lp-nav');
  const hero = root.querySelector<HTMLElement>('.lp-hero');
  const grow = root.querySelector<HTMLElement>('.lp-grow');
  const growMark = grow ? Array.from(grow.querySelectorAll<SVGPathElement>('.lp-cx-stroke')) : [];
  const growParts = grow
    ? BRANCHES.map((branch) => ({
        trace: grow.querySelector<SVGPathElement>(`[data-branch="${branch.id}"]`),
        end: grow.querySelector<SVGElement>(`[data-branch-end="${branch.id}"]`),
        pulse: grow.querySelector<SVGElement>(`[data-pulse="${branch.id}"]`),
        node: grow.querySelector<HTMLElement>(`[data-node="${branch.id}"]`),
      }))
    : [];
  const narrow = window.matchMedia('(max-width: 860px)');
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  /** Seção fixada: o progresso do scroll desenha o cacto e depois cada ramo, em sequência. */
  const updateGrow = () => {
    if (!grow) return;
    let p = 1;
    if (!reduced && !narrow.matches) {
      const rect = grow.getBoundingClientRect();
      p = clamp(-rect.top / Math.max(1, rect.height - window.innerHeight));
    }
    grow.style.setProperty('--p', p.toFixed(3));
    growMark.forEach((stroke, i) => (stroke.style.strokeDashoffset = String(1 - clamp((p - i * 0.04) / 0.1))));
    growParts.forEach((part, i) => {
      const b = clamp((p - 0.16 - i * 0.12) / 0.1);
      if (part.trace) part.trace.style.strokeDashoffset = String(1 - b);
      const on = b >= 1;
      part.end?.classList.toggle('is-on', on);
      part.pulse?.classList.toggle('is-on', on);
      part.node?.classList.toggle('is-on', on);
    });
  };
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const y = window.scrollY;
      nav?.classList.toggle('is-scrolled', y > 12);
      if (hero && !reduced) hero.style.setProperty('--tilt', String(Math.max(0, 1 - y / 520)));
      updateGrow();
    });
  };
  window.addEventListener('resize', onScroll);
  cleanups.push(() => window.removeEventListener('resize', onScroll));
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  cleanups.push(() => {
    window.removeEventListener('scroll', onScroll);
    cancelAnimationFrame(frame);
  });

  // Ícones flutuantes do hero acompanham o ponteiro de leve.
  if (hero && !reduced && window.matchMedia('(pointer: fine)').matches) {
    const onMove = (event: PointerEvent) => {
      const rect = hero.getBoundingClientRect();
      hero.style.setProperty('--mx', ((event.clientX - rect.left) / rect.width - 0.5).toFixed(3));
      hero.style.setProperty('--my', ((event.clientY - rect.top) / rect.height - 0.5).toFixed(3));
    };
    hero.addEventListener('pointermove', onMove);
    cleanups.push(() => hero.removeEventListener('pointermove', onMove));
  }

  // Terminal digitado, usado na aba "Terminal".
  const terminal = root.querySelector<HTMLElement>('[data-terminal]');
  let terminalRun = 0;
  const playTerminal = () => {
    if (!terminal) return;
    const run = ++terminalRun;
    terminal.innerHTML = '';
    const line = (kind: string) => {
      const el = document.createElement('div');
      el.className = `lp-term-line is-${kind}`;
      terminal.append(el);
      return el;
    };
    if (reduced) {
      TERMINAL_SCRIPT.forEach((item) => (line(item.kind).textContent = item.text));
      return;
    }
    let step = 0;
    const next = () => {
      if (run !== terminalRun || step >= TERMINAL_SCRIPT.length) return;
      const item = TERMINAL_SCRIPT[step++];
      const el = line(item.kind);
      if (item.kind !== 'cmd') {
        el.textContent = item.text;
        later(next, 120);
        return;
      }
      let i = 0;
      el.classList.add('is-typing');
      const type = () => {
        if (run !== terminalRun) return;
        el.textContent = item.text.slice(0, ++i);
        if (i < item.text.length) later(type, 38 + Math.random() * 40);
        else {
          el.classList.remove('is-typing');
          later(next, 360);
        }
      };
      later(type, step === 1 ? 300 : 520);
    };
    next();
  };

  // Mini onboarding do hero: o destaque desliza entre as áreas do print e o balão explica cada passo.
  // A barra de progresso do passo ativo avança sozinha (animationend) só com o hero na tela.
  const tour = root.querySelector<HTMLElement>('[data-tour]');
  if (tour) {
    const steps = Array.from(tour.querySelectorAll<HTMLButtonElement>('[data-tour-step]'));
    const spot = tour.querySelector<HTMLElement>('.lp-tour-spot')!;
    const tip = tour.querySelector<HTMLElement>('.lp-tour-tip')!;
    const count = tip.querySelector<HTMLElement>('.lp-tour-count')!;
    const title = tip.querySelector<HTMLElement>('.lp-tour-title')!;
    const text = tip.querySelector<HTMLElement>('.lp-tour-text')!;
    const show = (index: number, focus = false) => {
      const step = TOUR[index];
      const [x, y, w, h] = step.area;
      spot.style.cssText = `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
      tip.style.setProperty('--tx', `${step.tip[0]}%`);
      tip.style.setProperty('--ty', `${step.tip[1]}%`);
      count.textContent = `Passo ${index + 1} de ${TOUR.length}`;
      title.textContent = step.title;
      text.textContent = step.text;
      tip.setAttribute('aria-labelledby', `tour-tab-${index}`);
      tip.classList.remove('is-swap');
      void tip.offsetWidth;
      tip.classList.add('is-swap');
      steps.forEach((button, i) => {
        button.setAttribute('aria-selected', String(i === index));
        button.tabIndex = i === index ? 0 : -1;
        button.classList.toggle('is-done', i < index);
        if (i === index && focus) button.focus();
      });
    };
    steps.forEach((button, index) => {
      const onClick = () => show(index);
      const onKey = (event: KeyboardEvent) => {
        const forward = event.key === 'ArrowRight';
        if (!forward && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        show((index + (forward ? 1 : steps.length - 1)) % steps.length, true);
      };
      const bar = button.querySelector('.lp-tour-progress');
      const onEnd = () => show((index + 1) % steps.length);
      button.addEventListener('click', onClick);
      button.addEventListener('keydown', onKey);
      bar?.addEventListener('animationend', onEnd);
      cleanups.push(() => {
        button.removeEventListener('click', onClick);
        button.removeEventListener('keydown', onKey);
        bar?.removeEventListener('animationend', onEnd);
      });
    });
    const tourObserver = new IntersectionObserver(([entry]) => tour.classList.toggle('is-active', entry.isIntersecting), { threshold: 0.35 });
    tourObserver.observe(tour);
    cleanups.push(() => tourObserver.disconnect());
    show(0);
  }

  // Canvas vivo: o palco tem 760×470 e escala para caber na janela.
  const canvas = root.querySelector<HTMLElement>('[data-canvas]');
  if (canvas && 'ResizeObserver' in window) {
    // No celular o enquadramento corta a nota e mostra só agentes e terminal (500 px do palco), para o texto continuar legível.
    const resize = new ResizeObserver(([entry]) =>
      canvas.style.setProperty('--k', String(entry.contentRect.width / (narrow.matches ? 500 : 760))),
    );
    resize.observe(canvas);
    cleanups.push(() => resize.disconnect());
  }
  const logs = canvas ? Array.from(canvas.querySelectorAll<HTMLElement>('[data-live]')) : [];
  let canvasRun = 0;
  let canvasOnScreen = false;
  let canvasSelected = false;
  const fillLogs = () =>
    logs.forEach((log) => {
      log.innerHTML = '';
      (CANVAS_LOGS[log.dataset.live!] ?? []).slice(-5).forEach((item) => {
        const el = document.createElement('div');
        el.className = `lp-cvs-line is-${item.kind}`;
        el.textContent = item.text;
        log.append(el);
      });
    });
  const playCanvas = () => {
    const run = ++canvasRun;
    if (reduced) return fillLogs();
    logs.forEach((log, li) => {
      const script = CANVAS_LOGS[log.dataset.live!] ?? [];
      log.innerHTML = '';
      let step = 0;
      const next = () => {
        if (run !== canvasRun) return;
        if (step >= script.length) {
          later(() => {
            if (run !== canvasRun) return;
            log.innerHTML = '';
            step = 0;
            next();
          }, 2600);
          return;
        }
        const item = script[step++];
        const el = document.createElement('div');
        el.className = `lp-cvs-line is-${item.kind}`;
        el.textContent = item.text;
        log.append(el);
        while (log.children.length > 5) log.firstElementChild?.remove();
        later(next, 900 + Math.random() * 700);
      };
      later(next, 300 + li * 650);
    });
  };
  const syncCanvas = () => {
    if (canvasOnScreen && canvasSelected) playCanvas();
    else canvasRun++;
  };
  if (canvas) {
    fillLogs();
    const canvasObserver = new IntersectionObserver(([entry]) => {
      const was = canvasOnScreen;
      canvasOnScreen = entry.isIntersecting;
      // A rotação das abas (barra de progresso) só corre com a seção na tela.
      entry.target.classList.toggle('is-active', canvasOnScreen);
      if (was !== canvasOnScreen) syncCanvas();
    });
    canvasObserver.observe(canvas.closest('section') ?? canvas);
    cleanups.push(() => canvasObserver.disconnect());
  }

  // Abas de modos: avançam sozinhas pela barra de progresso (animationend) e pausam no hover.
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mode-tab]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[data-mode-panel]'));
  const select = (id: string, focus = false) => {
    tabs.forEach((tab) => {
      const active = tab.dataset.modeTab === id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    panels.forEach((panel) => (panel.hidden = panel.dataset.modePanel !== id));
    if (id === 'terminal') playTerminal();
    else terminalRun++;
    const wasCanvas = canvasSelected;
    canvasSelected = id === 'canvas';
    if (wasCanvas !== canvasSelected) syncCanvas();
  };
  tabs.forEach((tab, index) => {
    const onClick = () => select(tab.dataset.modeTab!);
    const onKey = (event: KeyboardEvent) => {
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
      if (!forward && !back) return;
      event.preventDefault();
      const next = tabs[(index + (forward ? 1 : tabs.length - 1)) % tabs.length];
      select(next.dataset.modeTab!, true);
    };
    const bar = tab.querySelector<HTMLElement>('.lp-tab-progress');
    const onEnd = () => select(tabs[(index + 1) % tabs.length].dataset.modeTab!);
    tab.addEventListener('click', onClick);
    tab.addEventListener('keydown', onKey);
    bar?.addEventListener('animationend', onEnd);
    cleanups.push(() => {
      tab.removeEventListener('click', onClick);
      tab.removeEventListener('keydown', onKey);
      bar?.removeEventListener('animationend', onEnd);
    });
  });
  if (tabs.length) select(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')?.dataset.modeTab ?? tabs[0].dataset.modeTab!);

  // Rodapé: a luz sobre a palavra "cactos" segue o ponteiro; sem ponteiro, passeia sozinha.
  // O loop só roda enquanto o rodapé está visível.
  const footerMark = root.querySelector<HTMLElement>('.lp-footer-mark');
  if (footerMark && !reduced) {
    let visible = false;
    let hovering = false;
    let loop = 0;
    const drift = (time: number) => {
      if (!visible) return;
      if (!hovering) {
        footerMark.style.setProperty('--fx', `${50 + Math.sin(time / 2400) * 38}%`);
        footerMark.style.setProperty('--fy', `${50 + Math.cos(time / 1700) * 22}%`);
      }
      loop = requestAnimationFrame(drift);
    };
    const footerObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      cancelAnimationFrame(loop);
      if (visible) loop = requestAnimationFrame(drift);
    });
    footerObserver.observe(footerMark);
    const onMove = (event: PointerEvent) => {
      hovering = true;
      const rect = footerMark.getBoundingClientRect();
      footerMark.style.setProperty('--fx', `${((event.clientX - rect.left) / rect.width) * 100}%`);
      footerMark.style.setProperty('--fy', `${((event.clientY - rect.top) / rect.height) * 100}%`);
    };
    const onLeave = () => (hovering = false);
    footerMark.addEventListener('pointermove', onMove);
    footerMark.addEventListener('pointerleave', onLeave);
    cleanups.push(() => {
      footerObserver.disconnect();
      cancelAnimationFrame(loop);
      footerMark.removeEventListener('pointermove', onMove);
      footerMark.removeEventListener('pointerleave', onLeave);
    });
  }

  return () => {
    terminalRun++;
    canvasRun++;
    clearTimers();
    cleanups.forEach((fn) => fn());
  };
}
