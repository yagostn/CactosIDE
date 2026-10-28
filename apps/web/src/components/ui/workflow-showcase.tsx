import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Image as ImageIcon,
  FileText,
  Terminal,
  CheckCircle2,
  GitBranch,
  Layers,
  ArrowRight,
  Code2,
} from 'lucide-react';
import { SiClaude, SiGooglegemini } from 'react-icons/si';

interface Point {
  x: number;
  y: number;
}

export const WorkflowShowcase = () => {
  const [activeNode, setActiveNode] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const photoOutRef = useRef<HTMLDivElement>(null);
  const textOutRef = useRef<HTMLDivElement>(null);
  const claudeInPhotoRef = useRef<HTMLDivElement>(null);
  const claudeInTextRef = useRef<HTMLDivElement>(null);
  const geminiInTextRef = useRef<HTMLDivElement>(null);
  const claudeBottomRef = useRef<HTMLDivElement>(null);
  const geminiTopRef = useRef<HTMLDivElement>(null);
  const claudeOutRef = useRef<HTMLDivElement>(null);
  const geminiOutRef = useRef<HTMLDivElement>(null);
  const terminalInTopRef = useRef<HTMLDivElement>(null);
  const terminalInBottomRef = useRef<HTMLDivElement>(null);

  const [paths, setPaths] = useState<{
    photoToClaude: string;
    textToClaude: string;
    textToGemini: string;
    claudeToGemini: string;
    claudeToTerminal: string;
    geminiToTerminal: string;
  }>({
    photoToClaude: '',
    textToClaude: '',
    textToGemini: '',
    claudeToGemini: '',
    claudeToTerminal: '',
    geminiToTerminal: '',
  });

  useEffect(() => {
    const updatePaths = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const stageRect = stage.getBoundingClientRect();

      const getCenter = (el: HTMLElement | null): Point | null => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          x: rect.left - stageRect.left + rect.width / 2,
          y: rect.top - stageRect.top + rect.height / 2,
        };
      };

      const makeHCurve = (p1: Point | null, p2: Point | null): string => {
        if (!p1 || !p2) return '';
        const dx = Math.abs(p2.x - p1.x) * 0.5;
        return `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
      };

      const makeVCurve = (p1: Point | null, p2: Point | null): string => {
        if (!p1 || !p2) return '';
        const dy = Math.abs(p2.y - p1.y) * 0.5;
        return `M ${p1.x} ${p1.y} C ${p1.x} ${p1.y + dy}, ${p2.x} ${p2.y - dy}, ${p2.x} ${p2.y}`;
      };

      const pPhotoOut = getCenter(photoOutRef.current);
      const pTextOut = getCenter(textOutRef.current);
      const pClaudeInPhoto = getCenter(claudeInPhotoRef.current);
      const pClaudeInText = getCenter(claudeInTextRef.current);
      const pGeminiInText = getCenter(geminiInTextRef.current);
      const pClaudeBottom = getCenter(claudeBottomRef.current);
      const pGeminiTop = getCenter(geminiTopRef.current);
      const pClaudeOut = getCenter(claudeOutRef.current);
      const pGeminiOut = getCenter(geminiOutRef.current);
      const pTerminalInTop = getCenter(terminalInTopRef.current);
      const pTerminalInBottom = getCenter(terminalInBottomRef.current);

      setPaths({
        photoToClaude: makeHCurve(pPhotoOut, pClaudeInPhoto),
        textToClaude: makeHCurve(pTextOut, pClaudeInText),
        textToGemini: makeHCurve(pTextOut, pGeminiInText),
        claudeToGemini: makeVCurve(pClaudeBottom, pGeminiTop),
        claudeToTerminal: makeHCurve(pClaudeOut, pTerminalInTop),
        geminiToTerminal: makeHCurve(pGeminiOut, pTerminalInBottom),
      });
    };

    updatePaths();

    // Re-check after images/fonts settle
    const timer = setTimeout(updatePaths, 100);
    window.addEventListener('resize', updatePaths);

    const resizeObserver = new ResizeObserver(() => {
      updatePaths();
    });

    if (stageRef.current) {
      resizeObserver.observe(stageRef.current);
    }

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updatePaths);
      resizeObserver.disconnect();
    };
  }, []);

  return (
    <div className="relative w-full">
      <div className="relative z-10 w-full">
        {/* Section Header */}
        <div className="text-center mb-14">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#43d99a]/15 border border-[#43d99a]/35 text-[#43d99a] text-xs font-mono tracking-widest uppercase mb-4 shadow-[0_0_20px_rgba(67,217,154,0.2)]"
          >
            <Layers className="w-3.5 h-3.5" />
            CANVAS ESPACIAL · ORQUESTRAÇÃO MULTI-AGENTE
          </motion.div>
          <motion.h2
            initial={{ opacity: 0, y: 15 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.1 }}
            className="text-3xl md:text-5xl font-bold tracking-tight text-[#f4f7f4]"
          >
            Seus agentes conectados em um <span className="text-[#43d99a]">único fluxo</span>
          </motion.h2>
          <motion.p
            initial={{ opacity: 0, y: 15 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.2 }}
            className="mt-3.5 text-sm md:text-base text-[#b4c4ba] max-w-2xl mx-auto leading-relaxed"
          >
            Conecte fotos, especificações e múltiplos CLIs. Cada nó recebe permissão, troca contexto
            e converge no seu terminal local sem perda de código.
          </motion.p>
        </div>

        {/* Interactive Canvas Stage */}
        <div
          ref={stageRef}
          className="relative w-full rounded-2xl border border-[#346b4c] bg-gradient-to-b from-[#143d28]/90 via-[#0e2a1c]/95 to-[#091d13]/95 p-6 md:p-10 shadow-[0_24px_70px_rgba(0,0,0,0.65),0_0_60px_rgba(67,217,154,0.18),inset_0_1px_2px_rgba(67,217,154,0.3)] backdrop-blur-md overflow-hidden"
        >
          {/* Canvas Stage Grid Pattern */}
          <div
            className="absolute inset-0 pointer-events-none opacity-[0.16]"
            style={{
              backgroundImage:
                'radial-gradient(#43d99a 1px, transparent 1px), radial-gradient(#67f0b2 1px, transparent 1px)',
              backgroundSize: '24px 24px',
              backgroundPosition: '0 0, 12px 12px',
            }}
          />

          {/* Canvas Mode Indicator Pill */}
          <div className="flex items-center gap-2 px-3 py-1.5 mb-6 w-fit rounded-lg bg-[#173a28] border border-[#34694b] text-[11px] font-mono text-[#b9cebe] shadow-sm">
            <span className="w-2 h-2 rounded-full bg-[#43d99a] animate-pulse shadow-[0_0_10px_#43d99a]" />
            CANVAS ATIVO · 5 NÓS CONECTADOS
          </div>

          {/* SVG Connection Cables (Precisely Rendered between Anchors) */}
          <svg
            className="hidden md:block absolute inset-0 w-full h-full pointer-events-none z-0"
            style={{ width: '100%', height: '100%' }}
          >
            <defs>
              <linearGradient id="wire-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#43d99a" stopOpacity="0.3" />
                <stop offset="50%" stopColor="#67f0b2" stopOpacity="1" />
                <stop offset="100%" stopColor="#43d99a" stopOpacity="0.4" />
              </linearGradient>
              <filter id="wire-glow">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Base cables */}
            {paths.photoToClaude && (
              <path d={paths.photoToClaude} fill="none" stroke="#2d583f" strokeWidth="2.5" />
            )}
            {paths.textToClaude && (
              <path d={paths.textToClaude} fill="none" stroke="#2d583f" strokeWidth="2.5" />
            )}
            {paths.textToGemini && (
              <path d={paths.textToGemini} fill="none" stroke="#2d583f" strokeWidth="2.5" />
            )}
            {paths.claudeToGemini && (
              <path
                d={paths.claudeToGemini}
                fill="none"
                stroke="#43d99a"
                strokeOpacity="0.45"
                strokeWidth="2"
                strokeDasharray="4 4"
              />
            )}
            {paths.claudeToTerminal && (
              <path d={paths.claudeToTerminal} fill="none" stroke="#2d583f" strokeWidth="2.5" />
            )}
            {paths.geminiToTerminal && (
              <path d={paths.geminiToTerminal} fill="none" stroke="#2d583f" strokeWidth="2.5" />
            )}

            {/* Animated Energy Pulses (Flowing precisely from Anchor to Anchor) */}
            {paths.photoToClaude && (
              <motion.path
                d={paths.photoToClaude}
                fill="none"
                stroke="url(#wire-gradient)"
                strokeWidth="3"
                strokeDasharray="14 36"
                filter="url(#wire-glow)"
                animate={{ strokeDashoffset: [0, -50] }}
                transition={{ repeat: Infinity, ease: 'linear', duration: 1.8 }}
              />
            )}
            {paths.textToClaude && (
              <motion.path
                d={paths.textToClaude}
                fill="none"
                stroke="url(#wire-gradient)"
                strokeWidth="3"
                strokeDasharray="14 36"
                filter="url(#wire-glow)"
                animate={{ strokeDashoffset: [0, -50] }}
                transition={{ repeat: Infinity, ease: 'linear', duration: 2.1 }}
              />
            )}
            {paths.textToGemini && (
              <motion.path
                d={paths.textToGemini}
                fill="none"
                stroke="url(#wire-gradient)"
                strokeWidth="3"
                strokeDasharray="14 36"
                filter="url(#wire-glow)"
                animate={{ strokeDashoffset: [0, -50] }}
                transition={{ repeat: Infinity, ease: 'linear', duration: 2.3 }}
              />
            )}
            {paths.claudeToTerminal && (
              <motion.path
                d={paths.claudeToTerminal}
                fill="none"
                stroke="url(#wire-gradient)"
                strokeWidth="3"
                strokeDasharray="14 36"
                filter="url(#wire-glow)"
                animate={{ strokeDashoffset: [0, -50] }}
                transition={{ repeat: Infinity, ease: 'linear', duration: 1.6 }}
              />
            )}
            {paths.geminiToTerminal && (
              <motion.path
                d={paths.geminiToTerminal}
                fill="none"
                stroke="url(#wire-gradient)"
                strokeWidth="3"
                strokeDasharray="14 36"
                filter="url(#wire-glow)"
                animate={{ strokeDashoffset: [0, -50] }}
                transition={{ repeat: Infinity, ease: 'linear', duration: 1.9 }}
              />
            )}
          </svg>

          {/* Workflow Nodes Grid Container */}
          <div className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-14">
            {/* Column 1: Inputs (Foto + Texto) */}
            <div className="flex flex-col gap-6 justify-between">
              {/* Node 1: Quadrado de Foto */}
              <motion.div
                whileHover={{ scale: 1.02, translateY: -2 }}
                onHoverStart={() => setActiveNode('photo')}
                onHoverEnd={() => setActiveNode(null)}
                className={`relative rounded-xl border p-4 bg-gradient-to-br from-[#183d2a] to-[#10271b] transition-all duration-300 ${
                  activeNode === 'photo'
                    ? 'border-[#43d99a] shadow-[0_0_35px_rgba(67,217,154,0.35)]'
                    : 'border-[#2d5d42] shadow-lg'
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
                      <ImageIcon className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-mono font-medium text-[#f4f7f4]">
                      mockup-landing.png
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    FOTO / UI
                  </span>
                </div>

                {/* Photo Mock Preview */}
                <div className="w-full h-24 rounded-lg bg-gradient-to-br from-[#1a422e] via-[#122e20] to-[#1e4d35] border border-[#3b7352]/40 p-2.5 flex flex-col justify-between overflow-hidden relative group shadow-inner">
                  <div className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-400/80" />
                    <span className="w-1.5 h-1.5 rounded-full bg-yellow-400/80" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#43d99a]" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="w-2/3 h-2 rounded bg-[#43d99a]/40" />
                    <div className="w-1/2 h-1.5 rounded bg-white/20" />
                  </div>
                  <div className="text-[10px] font-mono text-[#67f0b2] flex items-center gap-1 font-semibold">
                    <span>Layout extraído</span>
                    <ArrowRight className="w-2.5 h-2.5" />
                  </div>
                </div>

                {/* Right Connector Anchor */}
                <div
                  ref={photoOutRef}
                  className="hidden md:block absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
              </motion.div>

              {/* Node 2: Quadrado de Texto */}
              <motion.div
                whileHover={{ scale: 1.02, translateY: -2 }}
                onHoverStart={() => setActiveNode('text')}
                onHoverEnd={() => setActiveNode(null)}
                className={`relative rounded-xl border p-4 bg-gradient-to-br from-[#183d2a] to-[#10271b] transition-all duration-300 ${
                  activeNode === 'text'
                    ? 'border-[#43d99a] shadow-[0_0_35px_rgba(67,217,154,0.35)]'
                    : 'border-[#2d5d42] shadow-lg'
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-mono font-medium text-[#f4f7f4]">
                      especificacao.md
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    PROMPT
                  </span>
                </div>

                <div className="w-full rounded-lg bg-[#0e2418] border border-[#2d5c40] p-2.5 text-[11px] font-mono text-[#c0cfc5] leading-relaxed shadow-inner">
                  <span className="text-[#43d99a] font-semibold"># Objetivo:</span> "Transformar o
                  design em componentes React com Tailwind e conectar ao PTY local."
                </div>

                {/* Right Connector Anchor */}
                <div
                  ref={textOutRef}
                  className="hidden md:block absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
              </motion.div>
            </div>

            {/* Column 2: Agentes (Claude CLI + Gemini CLI) */}
            <div className="flex flex-col gap-6 justify-between">
              {/* Node 3: Claude CLI */}
              <motion.div
                whileHover={{ scale: 1.02, translateY: -2 }}
                onHoverStart={() => setActiveNode('claude')}
                onHoverEnd={() => setActiveNode(null)}
                className={`relative rounded-xl border p-4 bg-gradient-to-br from-[#1e442f] to-[#122c1e] transition-all duration-300 ${
                  activeNode === 'claude'
                    ? 'border-[#43d99a] shadow-[0_0_35px_rgba(67,217,154,0.35)]'
                    : 'border-[#36704e] shadow-lg'
                }`}
              >
                {/* Left Connector Anchors (Upper for Photo, Lower for Text) */}
                <div
                  ref={claudeInPhotoRef}
                  className="hidden md:block absolute -left-2 top-1/3 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
                <div
                  ref={claudeInTextRef}
                  className="hidden md:block absolute -left-2 top-2/3 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />

                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#D97757]/20 border border-[#D97757]/40 flex items-center justify-center text-[#fca080]">
                      <SiClaude className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-mono font-bold text-[#f4f7f4]">Claude CLI</h4>
                      <p className="text-[10px] text-[#91a89b] font-mono">Agente Arquiteto</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#43d99a]/15 border border-[#43d99a]/35 text-[10px] font-mono text-[#43d99a]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#43d99a] animate-ping" />
                    <span>Gerando código</span>
                  </div>
                </div>

                <div className="rounded-lg bg-[#0e2418] border border-[#2d5c40] p-2.5 font-mono text-[11px] text-[#c0cfc5] space-y-1 shadow-inner">
                  <div className="text-[#fca080] flex items-center gap-1.5 font-medium">
                    <Code2 className="w-3 h-3" />
                    <span>Lendo layout da foto...</span>
                  </div>
                  <p className="text-[#96a99e] text-[10px]">
                    → Componente React estruturado
                    <br />→ Hooks e animações tipadas
                  </p>
                </div>

                {/* Bottom Connector to Gemini */}
                <div
                  ref={claudeBottomRef}
                  className="hidden md:block absolute left-1/2 -bottom-2 -translate-x-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />

                {/* Right Connector Anchor */}
                <div
                  ref={claudeOutRef}
                  className="hidden md:block absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
              </motion.div>

              {/* Node 4: Gemini CLI */}
              <motion.div
                whileHover={{ scale: 1.02, translateY: -2 }}
                onHoverStart={() => setActiveNode('gemini')}
                onHoverEnd={() => setActiveNode(null)}
                className={`relative rounded-xl border p-4 bg-gradient-to-br from-[#1e442f] to-[#122c1e] transition-all duration-300 ${
                  activeNode === 'gemini'
                    ? 'border-[#43d99a] shadow-[0_0_35px_rgba(67,217,154,0.35)]'
                    : 'border-[#36704e] shadow-lg'
                }`}
              >
                {/* Top Connector from Claude */}
                <div
                  ref={geminiTopRef}
                  className="hidden md:block absolute left-1/2 -top-2 -translate-x-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />

                {/* Left Connector Anchor */}
                <div
                  ref={geminiInTextRef}
                  className="hidden md:block absolute -left-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />

                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#4E80EE]/20 border border-[#4E80EE]/40 flex items-center justify-center text-[#90b4ff]">
                      <SiGooglegemini className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-mono font-bold text-[#f4f7f4]">Gemini CLI</h4>
                      <p className="text-[10px] text-[#91a89b] font-mono">Agente de Testes & Refactor</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#4E80EE]/15 border border-[#4E80EE]/35 text-[10px] font-mono text-[#90b4ff]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4E80EE] animate-pulse" />
                    <span>Validando</span>
                  </div>
                </div>

                <div className="rounded-lg bg-[#0e2418] border border-[#2d5c40] p-2.5 font-mono text-[11px] text-[#c0cfc5] space-y-1 shadow-inner">
                  <div className="text-[#90b4ff] flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Validação de Types & Testes</span>
                  </div>
                  <p className="text-[#96a99e] text-[10px]">
                    → Zero erros no tsc --noEmit
                    <br />→ 100% tipagem compatível
                  </p>
                </div>

                {/* Right Connector Anchor */}
                <div
                  ref={geminiOutRef}
                  className="hidden md:block absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
              </motion.div>
            </div>

            {/* Column 3: Output & Execução Real (Terminal PTY) */}
            <div className="flex items-center">
              {/* Node 5: Terminal PTY Local + Diff */}
              <motion.div
                whileHover={{ scale: 1.02, translateY: -2 }}
                onHoverStart={() => setActiveNode('terminal')}
                onHoverEnd={() => setActiveNode(null)}
                className={`relative w-full rounded-xl border p-5 bg-gradient-to-br from-[#1a3f2c] to-[#10291d] transition-all duration-300 ${
                  activeNode === 'terminal'
                    ? 'border-[#43d99a] shadow-[0_0_40px_rgba(67,217,154,0.35)]'
                    : 'border-[#336849] shadow-xl'
                }`}
              >
                {/* Left Connector Anchors (Top for Claude, Bottom for Gemini) */}
                <div
                  ref={terminalInTopRef}
                  className="hidden md:block absolute -left-2 top-1/3 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />
                <div
                  ref={terminalInBottomRef}
                  className="hidden md:block absolute -left-2 top-2/3 -translate-y-1/2 w-4 h-4 rounded-full bg-[#0d2418] border-2 border-[#43d99a] shadow-[0_0_10px_#43d99a] z-20"
                />

                <div className="flex items-center justify-between mb-4 pb-2 border-b border-[#2f5b40]">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#43d99a]/20 border border-[#43d99a]/40 flex items-center justify-center text-[#43d99a]">
                      <Terminal className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-mono font-bold text-[#f4f7f4]">
                        Terminal PTY & Git
                      </h4>
                      <p className="text-[10px] text-[#91a89b] font-mono">Execução Nativa no Host</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#43d99a]/20 text-[#43d99a] border border-[#43d99a]/35 flex items-center gap-1 font-semibold">
                    <GitBranch className="w-3 h-3" />
                    <span>main</span>
                  </span>
                </div>

                {/* Simulated Terminal Screen */}
                <div className="rounded-lg bg-[#0a1f15] border border-[#27533a] p-3.5 font-mono text-xs text-[#c0cfc5] space-y-2 shadow-inner">
                  <div className="flex items-center gap-2 text-[#91a89b] text-[11px]">
                    <span className="text-[#43d99a] font-bold">~</span>
                    <span>$ pnpm test && pnpm build</span>
                  </div>
                  <div className="text-[#67f0b2] text-[11px] pl-3 border-l-2 border-[#43d99a]/70">
                    ✓ 4 agentes sincronizados
                    <br />
                    ✓ Build concluído em 52ms
                    <br />✓ +240 linhas geradas no workspace
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-[#43d99a] pt-1 font-medium">
                    <span className="w-2 h-2 rounded-full bg-[#43d99a] shadow-[0_0_6px_#43d99a]" />
                    <span>Diff pronto para revisão local</span>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#2f5b40]/60 flex items-center justify-between text-[11px] font-mono text-[#8ca395]">
                  <span>Local-First</span>
                  <span className="text-[#43d99a] font-medium">100% sob seu controle</span>
                </div>
              </motion.div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
