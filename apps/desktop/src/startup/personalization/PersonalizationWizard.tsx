import { useEffect, useMemo, useState } from 'react';
import { Bot, GitBranch, Palette, SquareTerminal, Code2 } from 'lucide-react';
import { TerminalThemeSettings } from '../../components/settings/TerminalThemeSettings';
import { ACCENTS, THEMES, usePreferences, type AccentName, type Preferences, type ThemeName } from '../../components/settings/preferences';
import { detectInstalledMonospace } from '../../lib/installed-fonts';
import { runtimeErrorMessage } from '../../lib/runtime';
import { AgentDiscoveryStep } from '../onboarding/AgentDiscoveryStep';
import { OnboardingStepShell } from '../onboarding/OnboardingStepShell';
import { readGitSetup, type SetupGitStatus } from '../setup-service';
import { PERSONALIZATION_STEP_COUNT } from '../startup-state';
import { useStartupStore } from '../startup-store';

const LABELS = ['Aparência', 'Editor', 'Terminal', 'Git e GitHub', 'Agentes'] as const;
const COPY = [
  { icon: <Palette size={20} />, title: 'Aparência', description: 'Tema, destaque e densidade. A pré-visualização é a própria interface.' },
  { icon: <Code2 size={20} />, title: 'Editor', description: 'Fonte, tamanho e comportamento do código.' },
  { icon: <SquareTerminal size={20} />, title: 'Terminal', description: 'Tema, fonte e cursor do terminal integrado.' },
  { icon: <GitBranch size={20} />, title: 'Git e GitHub', description: 'O que já está conectado. Nada é exigido aqui.' },
  { icon: <Bot size={20} />, title: 'Agentes', description: 'Revise os agentes aprovados. Nenhum é executado automaticamente.' },
] as const;

type Update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
type ThemeMode = 'dark' | 'light' | 'system';

export const themeModeOf = (preferences: Pick<Preferences, 'followSystem' | 'theme'>): ThemeMode =>
  preferences.followSystem ? 'system' : preferences.theme === 'Daylight' || preferences.theme === 'Paper' ? 'light' : 'dark';

export function applyThemeMode(mode: ThemeMode, update: Update): void {
  update('followSystem', mode === 'system');
  if (mode !== 'system') update('theme', (mode === 'light' ? 'Daylight' : 'Obsidian') satisfies ThemeName);
}

/** Segundo fluxo (pós-login): opcional, retomável e salvo de forma incremental a cada alteração. */
export function PersonalizationWizard({ onDone }: { onDone: () => void }) {
  const step = useStartupStore((state) => state.personalization.step);
  const setStep = useStartupStore((state) => state.setPersonalizationStep);
  const finish = useStartupStore((state) => state.finishPersonalization);
  const { preferences, update } = usePreferences();
  const last = step === PERSONALIZATION_STEP_COUNT - 1;
  const copy = COPY[step];

  const close = (status: 'completed' | 'skipped') => {
    finish(status);
    onDone();
  };

  return (
    <main className="fr-shell" data-tauri-drag-region>
      <div className="fr-drag" data-tauri-drag-region />
      <div className="fr-wizard" style={{ width: 'min(960px, 100%)' }}>
        <OnboardingStepShell
          step={step}
          total={PERSONALIZATION_STEP_COUNT}
          labels={LABELS}
          icon={copy.icon}
          title={copy.title}
          description={copy.description}
          onBack={step > 0 ? () => setStep(step - 1) : undefined}
          onNext={() => (last ? close('completed') : setStep(step + 1))}
          nextLabel={last ? 'Concluir' : 'Próximo'}
          onSkip={() => close('skipped')}
          final={last}
        >
          {step === 0 && <AppearanceStep preferences={preferences} update={update} />}
          {step === 1 && <EditorStep preferences={preferences} update={update} />}
          {step === 2 && <TerminalStep preferences={preferences} update={update} />}
          {step === 3 && <GitStep />}
          {step === 4 && <AgentsStep />}
        </OnboardingStepShell>
        <p className="fr-muted" style={{ textAlign: 'center', marginTop: 10 }}>Você pode refazer isto em Configurações a qualquer momento. “Pular por enquanto” mantém os padrões.</p>
      </div>
    </main>
  );
}

function Radio<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ id: T; label: string; swatch?: string }>; onChange: (value: T) => void }) {
  return (
    <div className="fr-field">
      <span id={`fr-${label}`}>{label}</span>
      <div className="fr-options" role="radiogroup" aria-labelledby={`fr-${label}`}>
        {options.map((option) => (
          <button key={option.id} type="button" role="radio" aria-checked={value === option.id} className="fr-opt" onClick={() => onChange(option.id)}>
            {option.swatch && <i className="fr-swatch" style={{ background: option.swatch }} />}{option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function AppearanceStep({ preferences, update }: { preferences: Preferences; update: Update }) {
  return (
    <div className="fr-split">
      <div className="fr-body">
        <Radio<ThemeMode> label="Tema" value={themeModeOf(preferences)} options={[{ id: 'dark', label: 'Escuro' }, { id: 'light', label: 'Claro' }, { id: 'system', label: 'Sistema' }]} onChange={(mode) => applyThemeMode(mode, update)} />
        <Radio<AccentName> label="Cor de destaque" value={preferences.accent} options={ACCENTS.filter((accent) => ['Emerald', 'Blue', 'Violet', 'Amber', 'Monochrome'].includes(accent.name)).map((accent) => ({ id: accent.name, label: accent.name === 'Emerald' ? 'Verde Cactos' : accent.name, swatch: accent.color }))} onChange={(value) => update('accent', value)} />
        <Radio<Preferences['density']> label="Densidade" value={preferences.density === 'minimal' ? 'compact' : preferences.density} options={[{ id: 'compact', label: 'Compacta' }, { id: 'comfortable', label: 'Confortável' }]} onChange={(value) => update('density', value)} />
      </div>
      <ThemePreview preferences={preferences} />
    </div>
  );
}

function ThemePreview({ preferences }: { preferences: Preferences }) {
  const theme = THEMES.find((item) => item.name === preferences.theme) ?? THEMES[0];
  const accent = ACCENTS.find((item) => item.name === preferences.accent)?.color ?? 'var(--primary)';
  const pad = preferences.density === 'comfortable' ? 12 : 7;
  return (
    <div className="fr-preview" aria-label="Pré-visualização do tema" role="img" style={{ background: theme.background, color: theme.foreground }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ width: 70, background: theme.sidebar, borderRadius: 6, padding: pad, display: 'flex', flexDirection: 'column', gap: pad }}>
          <span style={{ height: 6, background: accent, borderRadius: 3 }} /><span style={{ height: 6, background: theme.foreground, opacity: .35, borderRadius: 3 }} /><span style={{ height: 6, background: theme.foreground, opacity: .35, borderRadius: 3 }} />
        </div>
        <div style={{ flex: 1, background: theme.card, borderRadius: 6, padding: pad + 4 }}>
          <strong style={{ display: 'block' }}>Cactos IDE</strong>
          <div style={{ marginTop: pad, display: 'inline-block', padding: '3px 10px', borderRadius: 6, background: accent, color: '#fff', fontSize: 11 }}>Ação principal</div>
        </div>
      </div>
    </div>
  );
}

function EditorStep({ preferences, update }: { preferences: Preferences; update: Update }) {
  const fonts = useMemo(() => {
    const installed = detectInstalledMonospace();
    return installed.includes(preferences.editorFont) || installed.length === 0 ? installed : [preferences.editorFont, ...installed];
  }, [preferences.editorFont]);
  return (
    <div className="fr-split">
      <div className="fr-body">
        <label className="fr-field">Fonte monoespaçada
          <select value={preferences.editorFont} onChange={(event) => update('editorFont', event.target.value)} disabled={fonts.length === 0}>
            {fonts.length === 0 ? <option>{preferences.editorFont}</option> : fonts.map((font) => <option key={font}>{font}</option>)}
          </select>
          {fonts.length === 0 && <small>Não foi possível listar fontes instaladas; a fonte atual será mantida.</small>}
        </label>
        <label className="fr-field">Tamanho
          <select value={preferences.editorFontSize} onChange={(event) => update('editorFontSize', Number(event.target.value))}>{[11, 12, 13, 14, 15, 16, 18].map((size) => <option key={size}>{size}</option>)}</select>
        </label>
        <label className="fr-field">Tamanho da tabulação
          <select value={preferences.tabSize} onChange={(event) => update('tabSize', Number(event.target.value))}>{[2, 4, 8].map((size) => <option key={size}>{size}</option>)}</select>
        </label>
        <label className="fr-check"><input type="checkbox" checked={preferences.wordWrap} onChange={(event) => update('wordWrap', event.target.checked)} /><span>Quebra de linha automática</span></label>
        <label className="fr-check"><input type="checkbox" checked={preferences.ligatures} onChange={(event) => update('ligatures', event.target.checked)} /><span>Ligaduras (só têm efeito em fontes que as suportam)</span></label>
      </div>
      <div className="fr-preview" role="img" aria-label="Pré-visualização do editor">
        <pre style={{ fontFamily: `"${preferences.editorFont}", monospace`, fontSize: preferences.editorFontSize, tabSize: preferences.tabSize, fontVariantLigatures: preferences.ligatures ? 'normal' : 'none', whiteSpace: preferences.wordWrap ? 'pre-wrap' : 'pre', overflowX: 'auto' }}>{`function saudacao(nome) {\n\tif (nome !== undefined && nome.length > 0) {\n\t\treturn \`Olá, \${nome}! => ligaduras ->\`;\n\t}\n\treturn 'Olá!';\n}`}</pre>
      </div>
    </div>
  );
}

function TerminalStep({ preferences, update }: { preferences: Preferences; update: Update }) {
  return (
    <div className="fr-body">
      <TerminalThemeSettings preferences={preferences} update={update} />
      <div className="fr-split">
        <label className="fr-field">Fonte do terminal
          <select value={preferences.terminalFont} onChange={(event) => update('terminalFont', event.target.value)}>
            {[...new Set([preferences.terminalFont, ...detectInstalledMonospace()])].map((font) => <option key={font}>{font}</option>)}
          </select>
        </label>
        <label className="fr-field">Tamanho
          <select value={preferences.terminalFontSize} onChange={(event) => update('terminalFontSize', Number(event.target.value))}>{[10, 11, 12, 13, 14, 16, 18].map((size) => <option key={size}>{size}</option>)}</select>
        </label>
      </div>
      <label className="fr-check"><input type="checkbox" checked={preferences.terminalCursorBlink} onChange={(event) => update('terminalCursorBlink', event.target.checked)} /><span>Cursor piscante</span></label>
      <p className="fr-muted">Shell padrão: <strong>Indisponível</strong> — o backend usa o shell do sistema e ainda não permite escolher outro, então nada é salvo aqui.</p>
    </div>
  );
}

function GitStep() {
  const intent = useStartupStore((state) => state.onboarding.choices.githubIntent);
  const [status, setStatus] = useState<SetupGitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { readGitSetup().then(setStatus).catch((caught) => setError(runtimeErrorMessage(caught, 'Não foi possível verificar o Git.'))); }, []);
  const label = { connect: 'Você pediu para conectar; a autorização é feita em Configurações → Integrações.', existing: 'Usando a sessão do GitHub CLI.', later: 'Você escolheu configurar depois.' };
  return (
    <div className="fr-panel" aria-live="polite">
      {error && <p role="alert" className="fr-error">{error}</p>}
      {!status && !error && <p className="fr-muted">Verificando…</p>}
      {status && <dl className="fr-kv"><dt>Git</dt><dd>{status.gitInstalled ? status.gitVersion : 'não instalado'}</dd><dt>Identidade</dt><dd>{status.userName && status.userEmail ? `${status.userName} <${status.userEmail}>` : 'não configurada'}</dd><dt>GitHub CLI</dt><dd>{status.ghAuthenticated ? 'com sessão ativa' : status.ghInstalled ? 'sem login' : 'não instalado'}</dd></dl>}
      <p className="fr-muted">{intent ? label[intent] : 'GitHub ainda não configurado.'} Nenhuma conexão é criada nesta etapa.</p>
    </div>
  );
}

function AgentsStep() {
  return (
    <>
      <AgentDiscoveryStep />
      <p className="fr-muted">Agente padrão para Chat e Canvas: <strong>Indisponível</strong> — a IDE ainda não guarda um agente padrão; você escolhe ao iniciar cada conversa.</p>
    </>
  );
}
