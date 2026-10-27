import { useEffect, useRef, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { MeshGradient } from '@paper-design/shaders-react';
import { ArrowDown, ArrowRight, Sparkles } from 'lucide-react';
import { SiClaude, SiCursor } from 'react-icons/si';

const letterAnimation: Variants = {
  hidden: { opacity: 0, y: 18 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.32, ease: 'easeOut' } },
};

const containerAnimation: Variants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.02 },
  },
};

// SVG Ícone oficial OpenAI / Codex
const CodexIcon = () => (
  <svg className="w-5 h-5 text-[#43d99a] shrink-0" viewBox="0 0 24 24" fill="currentColor">
    <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1683a.071.071 0 0 1 .038.052v5.5826a4.5045 4.5045 0 0 1-4.4945 4.4947zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1683a.0757.0757 0 0 1-.071 0l-4.8303-2.7866A4.504 4.504 0 0 1 2.3408 7.8956zm16.597 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.406-.6669zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1635a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/>
  </svg>
);

// SVG Ícone Antigravity (Órbita Quântica / Levitação)
const AntigravityIcon = () => (
  <svg className="w-5 h-5 text-[#43d99a] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-30 12 12)" />
    <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(30 12 12)" />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" />
  </svg>
);

// SVG Ícone Grok / xAI
const GrokIcon = () => (
  <svg className="w-5 h-5 text-[#43d99a] shrink-0" viewBox="0 0 24 24" fill="currentColor">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

// Agentes suportados pela Cactos IDE
const AGENTS = [
  {
    id: 'codex',
    name: 'Codex',
    render: () => (
      <span className="flex items-center gap-2.5 font-mono text-xl md:text-2xl font-bold tracking-tight text-[#f4f7f4]">
        <CodexIcon />
        <span>Codex</span>
      </span>
    ),
  },
  {
    id: 'claude',
    name: 'Claude',
    render: () => (
      <span className="flex items-center gap-2.5 font-serif italic text-2xl md:text-3xl text-[#f4f7f4] font-normal tracking-wide">
        <SiClaude className="w-5 h-5 text-[#43d99a] shrink-0 not-italic" />
        <span>Claude</span>
      </span>
    ),
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    render: () => (
      <span className="flex items-center gap-2.5 font-sans font-black text-lg md:text-xl uppercase tracking-[0.24em] text-[#f4f7f4]">
        <AntigravityIcon />
        <span>ANTIGRAVITY</span>
      </span>
    ),
  },
  {
    id: 'cursor',
    name: 'cursor',
    render: () => (
      <span className="flex items-center gap-2 font-mono text-xl md:text-2xl lowercase tracking-tight text-[#f4f7f4] font-semibold">
        <SiCursor className="w-4 h-4 text-[#43d99a] shrink-0" />
        <span>cursor</span>
        <span className="text-[#43d99a] animate-pulse">_</span>
      </span>
    ),
  },
  {
    id: 'grok',
    name: 'Grok',
    render: () => (
      <span className="flex items-center gap-2.5 font-sans font-black text-2xl md:text-3xl uppercase tracking-tighter text-[#f4f7f4]">
        <GrokIcon />
        <span>GROK</span>
      </span>
    ),
  },
];

export interface CactosShaderHeroProps {
  onDownload?: () => void;
  onLearn?: () => void;
}

export const CactosShaderHero = ({ onDownload, onLearn }: CactosShaderHeroProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [platform, setPlatform] = useState<'macOS' | 'Windows' | 'Linux'>('macOS');

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent.toLowerCase();
      if (ua.includes('win')) setPlatform('Windows');
      else if (ua.includes('linux')) setPlatform('Linux');
      else setPlatform('macOS');
    }
  }, []);

  const titleGreen = 'Mais espaço ';
  const titleWhite = 'para pensar.';

  return (
    <div
      ref={containerRef}
      className="relative min-h-[95vh] w-full overflow-hidden bg-[#080b09] flex flex-col items-center justify-center pt-24 md:pt-28 pb-12"
    >
      {/* SVG Glass Distortion Filter */}
      <svg className="absolute inset-0 w-0 h-0 pointer-events-none" aria-hidden="true">
        <defs>
          <filter id="glass-effect" x="-50%" y="-50%" width="200%" height="200%">
            <feTurbulence baseFrequency="0.004" numOctaves="1" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="0.25" />
            <feColorMatrix
              type="matrix"
              values="1 0 0 0 0  
                      0 1 0 0 0
                      0 0 1 0 0
                      0 0 0 0.9 0"
              result="tint"
            />
          </filter>
        </defs>
      </svg>

      {/* Mesh Gradient 1: Deep Cactos Obsidian & Forest Green Waves */}
      <div className="absolute inset-0 w-full h-full pointer-events-none opacity-80">
        <MeshGradient
          className="w-full h-full"
          colors={['#080b09', '#0e231a', '#123426', '#43d99a']}
          speed={0.32}
          distortion={0.4}
          swirl={0.25}
        />
      </div>

      {/* Mesh Gradient 2: Subtle Neon Highlights */}
      <div className="absolute inset-0 w-full h-full pointer-events-none opacity-30 mix-blend-screen">
        <MeshGradient
          className="w-full h-full"
          colors={['#080b09', '#43d99a', '#67f0b2']}
          speed={0.24}
          distortion={0.6}
          grainMixer={0.1}
        />
      </div>

      {/* Radial Atmospheric Overlay for readability */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse at 50% 30%, rgba(8,11,9,0.3) 0%, rgba(8,11,9,0.85) 75%, #080b09 100%)',
        }}
      />

      <div className="relative z-10 flex flex-col items-center justify-center text-center px-4 max-w-5xl w-full mx-auto">
        {/* Brand Logo Card */}
        <motion.div
          initial={{ opacity: 0, scale: 0.85, y: -16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className="relative mb-6 flex items-center justify-center w-24 h-24 rounded-3xl bg-gradient-to-br from-[#183e2c] to-[#0a130f] border border-[#43d99a]/35 shadow-[0_20px_50px_rgba(0,0,0,0.6),0_0_50px_rgba(67,217,154,0.18)]"
        >
          <img
            src="/brand/cactos-mark-green.png"
            alt="Cactos IDE Logo"
            className="w-14 h-14 object-contain drop-shadow-[0_4px_16px_rgba(67,217,154,0.45)]"
          />
        </motion.div>

        {/* Animated Title */}
        <motion.h1
          variants={containerAnimation}
          initial="hidden"
          animate="visible"
          className="text-5xl md:text-7xl font-extrabold tracking-tight drop-shadow-xl flex flex-wrap justify-center leading-tight"
        >
          {titleGreen.split('').map((char, index) => (
            <motion.span
              key={`green-${index}`}
              variants={letterAnimation}
              className={`text-[#43d99a] ${char === ' ' ? 'w-3' : ''}`}
            >
              {char}
            </motion.span>
          ))}
          {titleWhite.split('').map((char, index) => (
            <motion.span
              key={`white-${index}`}
              variants={letterAnimation}
              className={`text-[#f4f7f4] ${char === ' ' ? 'w-3' : ''}`}
            >
              {char}
            </motion.span>
          ))}
        </motion.h1>

        {/* Value Proposition Lead */}
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45, duration: 0.5, ease: 'easeOut' }}
          className="mt-6 max-w-2xl text-base md:text-lg text-[#9aa69f] leading-relaxed"
        >
          A IDE desktop criada para orquestrar múltiplos agentes com clareza visual e controle absoluto. Um canvas espacial, terminais nativos e contexto contínuo em um único workspace.
        </motion.p>

        {/* Action Buttons */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7, duration: 0.5, ease: 'easeOut' }}
          className="mt-9 flex flex-wrap items-center justify-center gap-4"
        >
          <Button
            size="lg"
            onClick={onDownload}
            data-action="download"
            className="rounded-xl px-7 py-6 text-sm font-semibold bg-[#43d99a] text-[#07120c] hover:bg-[#67f0b2] shadow-[0_8px_25px_rgba(67,217,154,0.25)] transition-all hover:-translate-y-0.5 cursor-pointer"
          >
            Baixar para {platform} <ArrowDown className="ml-2 h-4 w-4" />
          </Button>

          <Button
            size="lg"
            variant="outline"
            onClick={onLearn}
            data-action="learn"
            className="rounded-xl px-6 py-6 text-sm font-semibold border-white/20 bg-white/5 text-[#f4f7f4] hover:bg-white/10 hover:border-white/40 backdrop-blur-sm transition-all cursor-pointer"
          >
            Conhecer o produto <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </motion.div>

        {/* Platform Footnote */}
        <motion.small
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.9, duration: 0.45 }}
          className="block mt-4 text-xs text-[#718078]"
        >
          Downloads exigem uma conta Cactos. A seleção de plataforma pode ser alterada.
        </motion.small>
      </div>

      {/* Infinite Agent Carousel / Marquee (Edge-to-Edge, 100% Fundo Transparente para destacar o background da seção) */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.05, duration: 0.55, ease: 'easeOut' }}
        className="relative z-10 w-full mt-10 md:mt-14"
      >
        {/* Eyebrow */}
        <div className="flex items-center justify-center gap-2 mb-3.5 font-mono text-[10px] md:text-[11px] tracking-widest text-[#718b7a] uppercase px-4">
          <span className="w-1.5 h-1.5 rounded-full bg-[#43d99a] animate-pulse" />
          <span>Compatibilidade nativa com seus agentes favoritos</span>
        </div>

        {/* Marquee Track Container: 100% TRANSPARENTE E DE UMA PONTA A OUTRA DA TELA */}
        <div
          className="w-full overflow-hidden py-4 md:py-6 border-y border-[#43d99a]/15 bg-transparent"
          style={{
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, black 4%, black 96%, transparent 100%)',
            maskImage:
              'linear-gradient(to right, transparent 0%, black 4%, black 96%, transparent 100%)',
          }}
        >
          {/* Marquee Flex Row (Moves Infinitely Right to Left) */}
          <div className="animate-marquee-left flex items-center">
            {[0, 1].map((copyIndex) => (
              <div key={copyIndex} className="flex items-center shrink-0">
                {AGENTS.map((agent) => (
                  <div key={`${copyIndex}-${agent.id}`} className="flex items-center shrink-0">
                    {agent.render()}
                    <span className="text-[#326148] font-light text-2xl md:text-3xl select-none mx-8 md:mx-14 shrink-0">
                      —
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
