import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  Layers,
  Terminal as TerminalIcon,
  MessageSquare,
  CheckSquare,
  ArrowRight,
  ArrowLeft,
  Mouse,
  CheckCircle2,
  Clock,
  Sparkles,
  ShieldCheck,
  Code2,
} from 'lucide-react';
import { SiClaude, SiGooglegemini } from 'react-icons/si';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(Flip, ScrollTrigger);
}

export interface ModeItem {
  id: string;
  number: string;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  badge: string;
  accentColor: string;
  borderColor: string;
  gradientBg: string;
  features: string[];
}

export const modesData: ModeItem[] = [
  {
    id: 'canvas',
    number: '01',
    name: 'Canvas',
    shortName: 'Canvas Visual',
    tagline: 'Orquestre ideias e dependências no espaço visual.',
    description:
      'Distribua tarefas, layouts e resultados em um grafo interativo. O fluxo encaminha contexto autorizado entre múltiplos agentes e ferramentas locais — sem caixas pretas ou automações cegas.',
    badge: 'CANVAS ESPACIAL · MULTI-AGENTE',
    accentColor: '#43d99a',
    borderColor: 'rgba(67, 217, 154, 0.35)',
    gradientBg: 'linear-gradient(155deg, #142e20 0%, #0d1e15 60%, #07140e 100%)',
    features: [
      'Encaminhamento contextual entre múltiplos CLIs',
      'Proteção contra conflito e escrita concorrente',
      'Visualização espacial de nós de entrada e saída',
    ],
  },
  {
    id: 'terminal',
    number: '02',
    name: 'Terminal',
    shortName: 'Terminal PTY',
    tagline: 'PTY real no host local ou via Remote SSH.',
    description:
      'Processos longos, abas divididas, resize e histórico persistente. O shell roda diretamente no seu projeto e no host selecionado, com total acesso ao hardware sem emulação.',
    badge: 'EXECUÇÃO NATIVA · HOST LOCAL & SSH',
    accentColor: '#43d99a',
    borderColor: 'rgba(67, 217, 154, 0.35)',
    gradientBg: 'linear-gradient(155deg, #142e20 0%, #0d1e15 60%, #07140e 100%)',
    features: [
      'Alocação de PTY nativo (macOS, Linux e Windows)',
      'Suporte a sessões SSH remotas transparentes',
      'Persistência de buffers e processos de build',
    ],
  },
  {
    id: 'chat',
    number: '03',
    name: 'Chat',
    shortName: 'Chat Multi-Modelo',
    tagline: 'Converse com contexto preservado entre modos.',
    description:
      'Inicie diálogos com agentes detectados (Claude Code, Gemini CLI, Codex). Escolha o modelo e ajuste as permissões em tempo real sem perder o histórico do seu raciocínio.',
    badge: 'CHAT CONTEXTUAL · PERMISSÕES CLARAS',
    accentColor: '#43d99a',
    borderColor: 'rgba(67, 217, 154, 0.35)',
    gradientBg: 'linear-gradient(155deg, #142e20 0%, #0d1e15 60%, #07140e 100%)',
    features: [
      'Compatível com Claude 3.7, Gemini 2.5 e CLIs locais',
      'Configuração granular de leitura e escrita no disco',
      'Histórico unificado mantido ao transitar para o Terminal',
    ],
  },
  {
    id: 'tasks',
    number: '04',
    name: 'Tasks',
    shortName: 'Tasks & Roadmap',
    tagline: 'Checklist estruturado com aprovação humana antes do diff.',
    description:
      'Organize o roadmap e as tarefas do projeto em etapas acionáveis. Cada etapa valida pré-requisitos, acompanha o progresso dos agentes e exige sua revisão antes de qualquer commit.',
    badge: 'ROADMAP & APROVAÇÃO HUMANA DE DIFF',
    accentColor: '#43d99a',
    borderColor: 'rgba(67, 217, 154, 0.35)',
    gradientBg: 'linear-gradient(155deg, #142e20 0%, #0d1e15 60%, #07140e 100%)',
    features: [
      'Quebra automática de objetivos em micro-tarefas',
      'Visualização antecipada de diffs antes de aplicar',
      'Rastreabilidade ponta a ponta com histórico local',
    ],
  },
];

export const CactosModesShowcase = () => {
  // Order of card indices. order[0] is the Hero card, order[1..3] are rail thumbnails
  const [order, setOrder] = useState<number[]>([0, 1, 2, 3]);
  const [stageWidth, setStageWidth] = useState(0);

  const sectionRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const flipStateRef = useRef<ReturnType<typeof Flip.getState> | null>(null);
  const isAnimatingRef = useRef(false);
  const activeHeroIndexRef = useRef(0);
  const triggerRef = useRef<ScrollTrigger | null>(null);

  const heroItemIndex = order[0];
  const activeMode = modesData[heroItemIndex];
  const heroSlotLabel = heroItemIndex + 1;

  // Measure stage dimensions for responsive layout calculation
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const registerCard = useCallback((index: number, node: HTMLDivElement | null) => {
    if (node) cardRefs.current.set(index, node);
    else cardRefs.current.delete(index);
  }, []);

  const orderedCards = useCallback(
    () => order.map((i) => cardRefs.current.get(i)).filter(Boolean) as HTMLDivElement[],
    [order],
  );

  // GSAP Flip transition: swaps the selected card to order[0] (Hero)
  const select = useCallback(
    (itemIndex: number) => {
      if (itemIndex === activeHeroIndexRef.current || isAnimatingRef.current) return;

      const cards = orderedCards();
      flipStateRef.current = Flip.getState(cards, { props: 'borderRadius,boxShadow,opacity' });

      setOrder((prev) => {
        const next = [...prev];
        const from = next.indexOf(itemIndex);
        if (from === -1) return prev;
        next.splice(from, 1);
        next.unshift(itemIndex);
        return next;
      });
      activeHeroIndexRef.current = itemIndex;
    },
    [orderedCards],
  );

  // Ref to always access the latest select function inside ScrollTrigger without triggering re-initialization
  const selectRef = useRef(select);
  useEffect(() => {
    selectRef.current = select;
  }, [select]);

  // Animate GSAP Flip when order updates
  useLayoutEffect(() => {
    const state = flipStateRef.current;
    if (!state) return;
    flipStateRef.current = null;
    isAnimatingRef.current = true;

    Flip.from(state, {
      duration: 0.72,
      ease: 'power3.inOut',
      absolute: true,
      props: 'borderRadius,boxShadow,opacity',
      onComplete: () => {
        isAnimatingRef.current = false;
      },
    });
  }, [order]);

  // GSAP ScrollTrigger: Scroll down the page to swap cards seamlessly (created ONCE on mount).
  // useLayoutEffect (e não useEffect): o `pin` move a seção para dentro de um pin-spacer; a limpeza precisa reverter isso
  // ANTES de o React remover o nó, senão ele lança `removeChild` ao desmontar (login/logout re-renderizam a landing).
  useLayoutEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const mm = gsap.matchMedia();

    mm.add('(min-width: 900px)', () => {
      const trigger = ScrollTrigger.create({
        trigger: section,
        start: 'top top+=75',
        end: '+=1600',
        pin: true,
        anticipatePin: 1,
        scrub: 0.5,
        onUpdate: (self) => {
          const total = modesData.length;
          const p = Math.min(0.9999, Math.max(0, self.progress));
          const target = Math.floor(p * total);
          if (target !== activeHeroIndexRef.current && !isAnimatingRef.current) {
            selectRef.current(target);
          }
        },
        onLeave: () => {
          // Ao sair por baixo da seção, salva e mantém o Card 4 (último) ativo sem resetar!
          selectRef.current(modesData.length - 1);
        },
        onEnterBack: () => {
          // Ao retornar subindo pela base, mantém no Card 4
          selectRef.current(modesData.length - 1);
        },
        onLeaveBack: () => {
          // Ao sair por cima da seção, salva e mantém o Card 1
          selectRef.current(0);
        },
        onEnter: () => {
          // Ao entrar descendo pelo topo, garante o Card 1
          selectRef.current(0);
        },
      });

      triggerRef.current = trigger;

      return () => {
        trigger.kill(true);
        triggerRef.current = null;
      };
    });

    return () => {
      mm.revert();
    };
  }, []);

  // Keyboard navigation (Arrow keys: trava nas extremidades sem loop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        const next = Math.min(modesData.length - 1, activeHeroIndexRef.current + 1);
        selectRef.current(next);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        const prev = Math.max(0, activeHeroIndexRef.current - 1);
        selectRef.current(prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Geometric calculations matching Hyperiux Vault layout
  const isMobile = stageWidth > 0 && stageWidth < 768;
  const isNarrow = stageWidth > 0 && stageWidth < 1024;
  const railCount = modesData.length - 1; // 3
  const scale = isNarrow ? Math.min(1, stageWidth / 1024) : 1;

  const tW = Math.max(105, 120 * scale);
  const tH = Math.max(125, 140 * scale);
  const gap = 14 * scale;

  const hW = Math.min(480 * scale, Math.max(340, stageWidth * 0.44));
  const hH = Math.min(560 * scale, 540);

  const railX = Math.max(16, stageWidth * 0.03);
  const heroX = Math.max(railX + tW + 360, stageWidth - hW - Math.max(16, stageWidth * 0.03));

  const slotBox = (slot: number) => {
    if (slot === 0) {
      return { x: heroX, y: 0, w: hW, h: hH, r: 24 * scale, z: modesData.length + 2 };
    }
    const railHeight = railCount * tH + (railCount - 1) * gap;
    const top = -railHeight / 2 + (slot - 1) * (tH + gap);
    return {
      x: railX,
      y: top + tH / 2,
      w: tW,
      h: tH,
      r: 16 * scale,
      z: modesData.length - slot,
    };
  };

  const cardStyle = (itemIndex: number): React.CSSProperties => {
    const slot = order.indexOf(itemIndex);
    const isHero = slot === 0;

    if (isMobile) {
      if (isHero) {
        return {
          position: 'relative',
          width: '100%',
          minHeight: '360px',
          borderRadius: 20,
          zIndex: 10,
        };
      }
      return {
        position: 'relative',
        width: '100%',
        minHeight: '95px',
        borderRadius: 14,
        zIndex: 5,
      };
    }

    const box = slotBox(slot);
    return {
      position: 'absolute',
      left: box.x,
      top: '50%',
      width: box.w,
      height: box.h,
      borderRadius: box.r,
      transform: `translateY(calc(-50% + ${box.y}px))`,
      zIndex: box.z,
    };
  };

  // Text panel position in the middle between Rail and Hero, with generous separation from Hero
  const textLeft = railX + tW + Math.max(28, stageWidth * 0.04);
  const textWidth = Math.min(380, Math.max(240, heroX - textLeft - 64));

  return (
    <div
      ref={sectionRef}
      className="relative w-full py-6 select-none overflow-hidden"
    >
      {/* Top Left Slot Counter (matches Hyperiux 01 / 04 indicator) */}
      <div className="flex items-center gap-2 mb-4 font-mono text-xs tracking-widest text-[#a3b5aa]">
        <Sparkles className="w-3.5 h-3.5 text-[#43d99a]" />
        <span className="font-bold text-[#f4f7f4]">{String(heroSlotLabel).padStart(2, '0')}</span>
        <span className="opacity-40">/ {String(modesData.length).padStart(2, '0')}</span>
        <span className="ml-2 px-2 py-0.5 rounded-full bg-[#43d99a]/15 text-[#43d99a] text-[10px] uppercase font-bold border border-[#43d99a]/30">
          {activeMode.name}
        </span>
      </div>

      {/* Main Stage */}
      <div
        ref={stageRef}
        className={`relative w-full ${
          isMobile
            ? 'flex flex-col gap-6 min-h-0'
            : 'min-h-[580px] h-[580px]'
        }`}
      >
        {/* ======================================================== */}
        {/* MIDDLE TEXT PANEL: Título, Meta e Descrição do Modo      */}
        {/* ======================================================== */}
        <div
          className={`${
            isMobile
              ? 'order-2 w-full space-y-4'
              : 'absolute top-1/2 -translate-y-1/2 z-30 pointer-events-auto transition-all duration-300'
          }`}
          style={!isMobile ? { left: textLeft, width: textWidth } : undefined}
        >
          {/* Eyebrow & Meta */}
          <div className="flex items-center gap-2 text-xs font-mono text-[#8fa094]">
            <span
              className="px-2.5 py-0.5 rounded-md font-bold border tracking-wider uppercase text-[11px]"
              style={{
                backgroundColor: `${activeMode.accentColor}15`,
                borderColor: `${activeMode.accentColor}40`,
                color: activeMode.accentColor,
              }}
            >
              {activeMode.badge}
            </span>
          </div>

          {/* Heading */}
          <h2 className="text-2xl md:text-4xl font-bold tracking-tight text-[#f4f7f4] leading-[1.1] mt-2 mb-2">
            {activeMode.tagline}
          </h2>

          {/* Description */}
          <p className="text-xs md:text-sm text-[#a3b5aa] leading-relaxed m-0">
            {activeMode.description}
          </p>

          {/* Key Bullets */}
          <ul className="space-y-2 pt-2">
            {activeMode.features.map((feature, fIdx) => (
              <li
                key={fIdx}
                className="flex items-center gap-2.5 text-xs text-[#cbdad0]"
              >
                <CheckCircle2
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: activeMode.accentColor }}
                />
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          {/* Scroll & Interaction Hint */}
          <div className="pt-3 border-t border-white/10 flex items-center justify-between text-[11px] font-mono text-[#8fa094]">

            {/* Stepper Buttons (trava nos limites sem resetar) */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  const prev = Math.max(0, heroItemIndex - 1);
                  select(prev);
                }}
                disabled={heroItemIndex === 0}
                className="w-7 h-7 rounded-lg border border-[#274836] bg-[#11241a] flex items-center justify-center text-[#9db3a6] hover:text-[#43d99a] hover:border-[#43d99a] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Modo anterior"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  const next = Math.min(modesData.length - 1, heroItemIndex + 1);
                  select(next);
                }}
                disabled={heroItemIndex === modesData.length - 1}
                className="w-7 h-7 rounded-lg border border-[#274836] bg-[#11241a] flex items-center justify-center text-[#9db3a6] hover:text-[#43d99a] hover:border-[#43d99a] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Próximo modo"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* ======================================================== */}
        {/* CARDS (HERO ON RIGHT + RAIL ON LEFT - GSAP FLIP SWAP)   */}
        {/* ======================================================== */}
        {modesData.map((mode, itemIndex) => {
          const slot = order.indexOf(itemIndex);
          const isHero = slot === 0;

          return (
            <div
              key={mode.id}
              ref={(el) => registerCard(itemIndex, el)}
              onClick={() => (!isHero ? select(itemIndex) : undefined)}
              className={`overflow-hidden border transition-shadow duration-300 backdrop-blur-xl ${
                !isHero ? 'cursor-pointer hover:border-white/40' : 'cursor-default'
              }`}
              style={{
                ...cardStyle(itemIndex),
                background: mode.gradientBg,
                borderColor: isHero ? mode.accentColor : mode.borderColor,
                boxShadow: isHero
                  ? `0 24px 60px rgba(0,0,0,0.7), 0 0 50px ${mode.accentColor}25`
                  : '0 10px 24px rgba(0,0,0,0.4)',
              }}
            >
              {isHero ? (
                /* HERO CARD: Explicação visual interativa (NO IMAGES, 100% Cactos UI) */
                <div className="h-full w-full p-5 md:p-6 flex flex-col justify-between">
                  {/* Topbar: Apenas o título do modo */}
                  <div className="flex items-center gap-2.5 pb-3 border-b border-white/10">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{
                        backgroundColor: mode.accentColor,
                        boxShadow: `0 0 10px ${mode.accentColor}`,
                      }}
                    />
                    <span className="text-xs font-mono font-bold tracking-wider text-[#f4f7f4]">
                      {mode.number} · {mode.name.toUpperCase()}
                    </span>
                  </div>

                  {/* Visual UI Simulation com espaço total */}
                  <div className="my-auto py-2">
                    {mode.id === 'canvas' && <CanvasVisualMock />}
                    {mode.id === 'terminal' && <TerminalVisualMock />}
                    {mode.id === 'chat' && <ChatVisualMock />}
                    {mode.id === 'tasks' && <TasksVisualMock />}
                  </div>
                </div>
              ) : (
                /* RAIL CARD: Thumbnail no trilho que troca de lugar via GSAP Flip */
                <div className="h-full w-full p-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span
                      className="text-[10px] font-mono font-bold"
                      style={{ color: mode.accentColor }}
                    >
                      {mode.number}
                    </span>
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: mode.accentColor }}
                    />
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-[#f4f7f4] tracking-tight">
                      {mode.name}
                    </h4>
                    <p className="text-[9px] font-mono text-[#8fa094] line-clamp-1 mt-0.5">
                      {mode.shortName}
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-[9px] font-mono text-[#43d99a] pt-1 border-t border-white/10">
                    <span>Trocar</span>
                    <ArrowRight className="w-2.5 h-2.5" />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ========================================================================= */
/* MOCKS VISUAIS PARA CADA UM DOS 4 MODOS (SEM IMAGENS)                      */
/* ========================================================================= */

// 1. Mock Visual do Modo Canvas
const CanvasVisualMock = () => {
  return (
    <div className="w-full space-y-3 font-mono text-xs">
      <div className="relative rounded-xl border border-[#2b593f] bg-[#0a1b12]/90 p-4 shadow-inner overflow-hidden min-h-[220px] flex flex-col justify-between">
        <div
          className="absolute inset-0 pointer-events-none opacity-20"
          style={{
            backgroundImage: 'radial-gradient(#43d99a 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        />

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#142e20] border border-[#2f6345] text-[#43d99a] text-[11px]">
            <Layers className="w-3.5 h-3.5" />
            <span>mockup-layout.png</span>
          </div>
          <span className="text-[10px] text-[#718b7a] font-mono">Entrada de UI</span>
        </div>

        <div className="relative z-10 my-2 grid grid-cols-2 gap-3">
          <div className="p-2.5 rounded-lg bg-[#183627] border border-[#377551] space-y-1">
            <div className="flex items-center gap-1.5 text-[#43d99a] font-bold text-[11px]">
              <SiClaude className="w-3 h-3 text-[#D97757]" />
              <span>Claude Code</span>
            </div>
            <p className="text-[10px] text-[#8aa393]">Extraindo CSS & Grid...</p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#183627] border border-[#377551] space-y-1">
            <div className="flex items-center gap-1.5 text-[#43d99a] font-bold text-[11px]">
              <SiGooglegemini className="w-3 h-3 text-[#4E80EE]" />
              <span>Gemini CLI</span>
            </div>
            <p className="text-[10px] text-[#8aa393]">Validando Types & Props...</p>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between px-3 py-2 rounded-lg bg-[#0e2418] border border-[#2f6345]">
          <span className="text-[11px] text-[#67f0b2] flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-[#43d99a] animate-pulse" />
            <span>Fluxo sincronizado com o workspace</span>
          </span>
          <span className="text-[10px] text-[#789684]">3 nós ativos</span>
        </div>
      </div>
    </div>
  );
};

// 2. Mock Visual do Modo Terminal (Terminal autêntico com efeito de digitação e streaming de logs)
const TerminalVisualMock = () => {
  const fullCommand = '$ pnpm run build:agents';
  const [typedCommand, setTypedCommand] = useState('');
  const [visibleLogsCount, setVisibleLogsCount] = useState<number>(0);
  const [cycle, setCycle] = useState(0);

  const logs = [
    { text: '→ Carregando manifestos e runtimes locais...', color: 'text-[#8aa393]' },
    { text: '→ Conexão PTY bidirecional ativa (/dev/ttys004)', color: 'text-[#8aa393]' },
    { text: '→ Indexando AST do workspace (142 arquivos verificados)', color: 'text-[#8aa393]' },
    { text: '✓ Servidor TypeScript pronto sem violações de escopo', color: 'text-[#43d99a]' },
    { text: '✓ +142 linhas geradas e compiladas em 240ms (0 erros)', color: 'text-[#43d99a]' },
  ];

  useEffect(() => {
    let isCancelled = false;
    let charIndex = 0;
    setTypedCommand('');
    setVisibleLogsCount(0);

    // 1. Digita o comando caractere por caractere
    const typeInterval = setInterval(() => {
      if (isCancelled) return;
      charIndex++;
      setTypedCommand(fullCommand.slice(0, charIndex));

      if (charIndex >= fullCommand.length) {
        clearInterval(typeInterval);

        // 2. Stream dos logs do terminal linha por linha
        let logIndex = 0;
        const streamInterval = setInterval(() => {
          if (isCancelled) return;
          logIndex++;
          setVisibleLogsCount(logIndex);

          if (logIndex >= logs.length) {
            clearInterval(streamInterval);

            // 3. Pausa 5s exibindo o resultado antes de reiniciar o loop
            const restartTimeout = setTimeout(() => {
              if (isCancelled) return;
              setCycle((c) => c + 1);
            }, 5000);

            cleanupFns.push(() => clearTimeout(restartTimeout));
          }
        }, 360);

        cleanupFns.push(() => clearInterval(streamInterval));
      }
    }, 60);

    const cleanupFns: (() => void)[] = [() => clearInterval(typeInterval)];

    return () => {
      isCancelled = true;
      cleanupFns.forEach((fn) => fn());
    };
  }, [cycle]);

  return (
    <div className="w-full space-y-3 font-mono text-xs">
      <div className="rounded-xl border border-[#234934] bg-[#050c08] p-4 shadow-2xl min-h-[250px] flex flex-col justify-between">
        {/* Terminal Header */}
        <div className="flex items-center justify-between pb-2.5 border-b border-white/10 text-[11px]">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f56]/80" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#ffbd2e]/80" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#27c93f]/80" />
            </div>
            <span className="ml-1.5 text-[11px] text-[#718b7a]">cactos@workspace: ~/marlin (zsh)</span>
          </div>
          <span className="px-2 py-0.5 rounded bg-[#122e20] text-[#43d99a] border border-[#2a593e] text-[10px] font-bold">
            pty:local · PID 48291
          </span>
        </div>

        {/* Terminal Body with Live Typing Effect */}
        <div className="space-y-2 py-2 text-[11px] leading-relaxed">
          <div className="flex items-center gap-2 text-[#718b7a]">
            <span className="text-[#43d99a] font-bold">cactos@work</span>
            <span className="text-[#e2ede6] font-semibold">{typedCommand}</span>
            {visibleLogsCount === 0 && (
              <span className="w-1.5 h-4 bg-[#43d99a] animate-pulse inline-block" />
            )}
          </div>

          <div className="space-y-1 min-h-[105px]">
            {logs.slice(0, visibleLogsCount).map((log, i) => (
              <div key={i} className={`flex items-start gap-1.5 ${log.color} transition-opacity duration-200`}>
                <span>{log.text}</span>
              </div>
            ))}
            {visibleLogsCount > 0 && visibleLogsCount < logs.length && (
              <div className="flex items-center gap-1.5 text-[#43d99a] pt-0.5">
                <span className="w-1.5 h-3.5 bg-[#43d99a] animate-pulse inline-block" />
                <span className="text-[10px] text-[#718b7a]">executando no host local...</span>
              </div>
            )}
            {visibleLogsCount === logs.length && (
              <div className="flex items-center gap-2 text-[#718b7a] pt-1">
                <span className="text-[#43d99a] font-bold">cactos@work</span>
                <span className="text-[#718b7a]">$</span>
                <span className="w-1.5 h-3.5 bg-[#43d99a] animate-pulse inline-block" />
              </div>
            )}
          </div>
        </div>

        {/* Terminal Footer */}
        <div className="pt-2.5 border-t border-white/10 flex items-center justify-between text-[10px] text-[#718b7a]">
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#43d99a] animate-ping" />
            <span className="text-[#c3d6cb]">Shell: /bin/zsh</span>
          </div>
          <span className="text-[#43d99a] font-medium">Zero Latência · Host Nativo</span>
        </div>
      </div>
    </div>
  );
};

// 3. Mock Visual do Modo Chat (Alterna entre Terminal Claude Code e Terminal Gemini CLI)
const ChatVisualMock = () => {
  const [selectedCli, setSelectedCli] = useState<'claude' | 'gemini'>('claude');

  return (
    <div className="w-full space-y-3 font-mono text-xs">
      <div className="rounded-xl border border-[#234934] bg-[#050c08] p-4 shadow-2xl min-h-[250px] flex flex-col justify-between">
        {/* Header com botões clicáveis para alternar entre Claude Code e Gemini CLI */}
        <div className="flex items-center justify-between pb-2.5 border-b border-white/10 text-[11px]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCli('claude');
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono flex items-center gap-1.5 transition-all cursor-pointer ${
                selectedCli === 'claude'
                  ? 'bg-[#153423] text-[#43d99a] border border-[#43d99a]/50 shadow-[0_0_12px_rgba(67,217,154,0.2)]'
                  : 'bg-black/40 text-[#718b7a] border border-white/5 hover:text-[#c3d6cb] hover:border-white/15'
              }`}
            >
              <SiClaude className={`w-3.5 h-3.5 ${selectedCli === 'claude' ? 'text-[#43d99a]' : 'text-[#718b7a]'}`} />
              <span className="font-semibold">Claude Code</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCli('gemini');
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono flex items-center gap-1.5 transition-all cursor-pointer ${
                selectedCli === 'gemini'
                  ? 'bg-[#153423] text-[#43d99a] border border-[#43d99a]/50 shadow-[0_0_12px_rgba(67,217,154,0.2)]'
                  : 'bg-black/40 text-[#718b7a] border border-white/5 hover:text-[#c3d6cb] hover:border-white/15'
              }`}
            >
              <SiGooglegemini className={`w-3.5 h-3.5 ${selectedCli === 'gemini' ? 'text-[#43d99a]' : 'text-[#718b7a]'}`} />
              <span className="font-semibold">Gemini CLI</span>
            </button>
          </div>

          <span className="text-[10px] text-[#43d99a] font-mono">
            {selectedCli === 'claude' ? 'Claude 3.7 Sonnet' : 'Gemini 2.5 Pro (1.2M)'}
          </span>
        </div>

        {/* Terminal Content Dinâmico */}
        {selectedCli === 'claude' ? (
          /* Terminal Autêntico Claude Code */
          <div className="space-y-2 py-1 text-[11px] leading-relaxed">
            <div className="flex items-center gap-1.5 text-[10px] text-[#718b7a] pb-1 border-b border-white/5">
              <span className="w-2 h-2 rounded-full bg-[#43d99a]" />
              <span>claude-code — ~/marlin-core (session: #cl-8492)</span>
            </div>

            <div className="p-2 rounded-lg bg-[#0e2418] border border-[#214a33] text-[#43d99a] text-[10px]">
              <div className="flex items-center justify-between font-bold">
                <span className="flex items-center gap-1.5">
                  <SiClaude className="w-3 h-3 text-[#43d99a]" />
                  CLAUDE CODE CLI v1.0.4
                </span>
                <span className="text-[#718b7a] font-normal">CLAUDE.md carregado</span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[#e2ede6]">
                <span className="text-[#43d99a] font-bold">cactos-web %</span> claude "Refatore o hook de canvas espacial e conecte ao runtime"
              </div>
              <div className="pl-2 border-l-2 border-[#2b593f] space-y-0.5 text-[10px] text-[#a3bba9]">
                <div className="text-[#43d99a] flex items-center gap-1 font-semibold">
                  <span>⏺ Thinking...</span>
                  <span className="text-[#718b7a] font-normal">Analisando grafo AST</span>
                </div>
                <div>├─ Read 4 files in /src/components/ui</div>
                <div>├─ Patched canvas-spatial.tsx (+38 lines, -4 lines)</div>
                <div>└─ ✓ Testes unitários executados com sucesso</div>
              </div>
            </div>
          </div>
        ) : (
          /* Terminal Autêntico Gemini CLI */
          <div className="space-y-2 py-1 text-[11px] leading-relaxed">
            <div className="flex items-center gap-1.5 text-[10px] text-[#718b7a] pb-1 border-b border-white/5">
              <span className="w-2 h-2 rounded-full bg-[#43d99a]" />
              <span>gemini-cli — ~/marlin-core (model: gemini-2.5-pro)</span>
            </div>

            <div className="p-2 rounded-lg bg-[#0e2418] border border-[#214a33] text-[#43d99a] text-[10px]">
              <div className="flex items-center justify-between font-bold">
                <span className="flex items-center gap-1.5">
                  <SiGooglegemini className="w-3 h-3 text-[#43d99a]" />
                  GEMINI DEVELOPER CLI v2.0
                </span>
                <span className="text-[#718b7a] font-normal">1,200,000 tokens context</span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[#e2ede6]">
                <span className="text-[#43d99a] font-bold">gemini &gt;</span> analyze --multimodal --ast src/components/ui
              </div>
              <div className="pl-2 border-l-2 border-[#2b593f] space-y-0.5 text-[10px] text-[#a3bba9]">
                <div className="text-[#43d99a] flex items-center gap-1 font-semibold">
                  <span>✦ Multimodal AST Engine</span>
                </div>
                <div>✦ 18 componentes analisados sem regressão</div>
                <div>✦ Cache de imagens & diagramas alocado na GPU</div>
                <div>✦ Sugestão: 0 avisos de tipagem TypeScript no workspace</div>
              </div>
            </div>
          </div>
        )}

        {/* Footer com status */}
        <div className="pt-2.5 border-t border-white/10 flex items-center justify-between text-[10px] text-[#718b7a]">
          <span>
            {selectedCli === 'claude' ? 'Custo: $0.014 · Tokens: 12.8k / 940' : 'Latência: 92ms · 1.2M tokens window'}
          </span>
          <span className="text-[#43d99a] font-medium">
            {selectedCli === 'claude' ? 'Permissão de escrita aprovada' : 'Sincronizado com PTY local'}
          </span>
        </div>
      </div>
    </div>
  );
};

// 4. Mock Visual do Modo Tasks
const TasksVisualMock = () => {
  return (
    <div className="w-full space-y-3 font-mono text-xs">
      <div className="rounded-xl border border-[#234934] bg-[#091a11]/95 p-4 shadow-inner min-h-[220px] flex flex-col justify-between">
        <div className="flex items-center justify-between pb-2 border-b border-white/10 text-[11px]">
          <div className="flex items-center gap-2">
            <CheckSquare className="w-3.5 h-3.5 text-[#43d99a]" />
            <span className="text-[#43d99a] font-bold">ROADMAP DO WORKSPACE</span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-[#43d99a]/15 border border-[#43d99a]/30 text-[#43d99a] text-[10px] font-bold">
            3 / 4 Concluídas
          </span>
        </div>

        <div className="space-y-1.5 py-2 text-[11px]">
          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#0e2418] border border-[#1f4831] text-[#c3d6cb]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#43d99a]" />
              <span className="line-through opacity-80">1. Extração do design de cards</span>
            </span>
            <span className="text-[9px] text-[#43d99a]">Pronto</span>
          </div>

          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#0e2418] border border-[#1f4831] text-[#c3d6cb]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#43d99a]" />
              <span className="line-through opacity-80">2. Criação dos modos Canvas, Terminal, Chat</span>
            </span>
            <span className="text-[9px] text-[#43d99a]">Pronto</span>
          </div>

          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#143122] border border-[#2e6244] text-[#f4f7f4]">
            <span className="flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-[#43d99a] animate-spin" />
              <span className="font-semibold">3. Integração do modo Tasks & GSAP Flip</span>
            </span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#43d99a]/20 text-[#43d99a] font-bold">
              Ativo
            </span>
          </div>

          <div className="flex items-center justify-between p-1.5 rounded-lg bg-[#0b1b13] border border-white/5 text-[#718b7a]">
            <span className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-full border border-[#254d36] inline-block" />
              <span>4. Validação final de build & TypeScript</span>
            </span>
            <span className="text-[9px] text-[#556d5e]">Na fila</span>
          </div>
        </div>

        <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[10px]">
          <span className="text-[#718b7a]">Progresso total: 75%</span>
          <span className="text-[#43d99a] font-bold flex items-center gap-1">
            <span>Aprovação manual antes do commit</span>
            <ArrowRight className="w-3 h-3" />
          </span>
        </div>
      </div>
    </div>
  );
};
