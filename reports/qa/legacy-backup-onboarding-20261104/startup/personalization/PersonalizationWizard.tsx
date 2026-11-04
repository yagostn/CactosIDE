import { useContext, useEffect, useMemo, useState } from 'react';
import { CactosAuthContext } from '../../components/AuthGate';
import { ClipboardList, FileDown, Palette, SquareTerminal, Code2 } from 'lucide-react';
import { TerminalThemeSettings } from '../../components/settings/TerminalThemeSettings';
import { ACCENTS, THEMES, usePreferences, type Preferences, type ThemeName } from '../../components/settings/preferences';
import { EDITOR_THEMES, effectivePalette } from '../../lib/editor-themes';
import { detectInstalledMonospace } from '../../lib/installed-fonts';
import { EditorThemeGallery } from './EditorThemeGallery';
import { VscodeImportPanel } from '../../components/settings/VscodeImportPanel';
import { CodePreview } from '../shared/CodePreview';
import { GithubConnectCard } from '../shared/GithubConnectCard';
import { OnboardingStepShell } from '../onboarding/OnboardingStepShell';
import { scanEnvironment, type EnvironmentSummary } from '../setup-service';
import { PERSONALIZATION_STEP_COUNT } from '../startup-state';
import { useStartupStore } from '../startup-store';

const LABELS = ['Aparência', 'Editor', 'Terminal', 'Importar VS Code', 'Resumo'] as const;
const COPY = [
  { icon: <Palette size={20} />, title: 'Aparência', description: 'Tema, destaque e densidade. A pré-visualização é a própria interface.' },
  { icon: <Code2 size={20} />, title: 'Editor', description: 'Tema, fonte, tamanho e comportamento do código. A escolha vale no editor real.' },
  { icon: <SquareTerminal size={20} />, title: 'Terminal', description: 'Tema, fonte e cursor do terminal integrado.' },
  { icon: <FileDown size={20} />, title: 'Importar do VS Code', description: 'Opcional. Escolha item a item o que trazer; extensões nunca são instaladas.' },
  { icon: <ClipboardList size={20} />, title: 'Resumo', description: 'Suas escolhas. Agentes e GitHub já foram tratados antes e ficam em Configurações.' },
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
  const session = useContext(CactosAuthContext) !== null;
  const githubIntent = useStartupStore((state) => state.onboarding.choices.githubIntent);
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
          nextLabel={last ? 'Entrar no Cactos IDE' : 'Próximo'}
          onSkip={() => close('skipped')}
          final={last}
        >
          {step === 0 && <AppearanceStep preferences={preferences} update={update} />}
          {step === 1 && <EditorStep preferences={preferences} update={update} />}
          {step === 2 && <TerminalStep preferences={preferences} update={update} />}
          {step === 3 && <VscodeImportPanel preferences={preferences} update={update} />}
          {step === 4 && <SummaryStep preferences={preferences} />}
        </OnboardingStepShell>
        {githubIntent === 'connect' && session && (
          <div className="fr-resume" role="region" aria-label="Conexão do GitHub pendente">
            <p className="fr-muted">Você pediu para conectar o GitHub. Agora que está logado, continue quando quiser:</p>
            <GithubConnectCard session={session} />
          </div>
        )}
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
        <div className="fr-field">
          <span id="fr-temas">Tema da interface</span>
          <div className="theme-cards" role="radiogroup" aria-labelledby="fr-temas">
            {THEMES.map((theme) => (
              <button key={theme.name} type="button" role="radio" aria-checked={!preferences.followSystem && preferences.theme === theme.name} aria-label={`Tema ${theme.name}`} className="theme-card" onClick={() => { update('followSystem', false); update('theme', theme.name); }}>
                <i style={{ background: theme.background }}><b style={{ background: theme.sidebar }} /><u style={{ background: theme.foreground }} /><s style={{ background: ACCENTS.find((item) => item.name === 'Emerald')?.color ?? 'var(--primary)' }} /></i>
                <span>{theme.name}</span>
              </button>
            ))}
          </div>
        </div>
        <Radio<Preferences['density']> label="Densidade" value={preferences.density === 'minimal' ? 'compact' : preferences.density} options={[{ id: 'compact', label: 'Compacta' }, { id: 'comfortable', label: 'Confortável' }]} onChange={(value) => update('density', value)} />
      </div>
      <ThemePreview preferences={preferences} />
    </div>
  );
}

function ThemePreview({ preferences }: { preferences: Preferences }) {
  const theme = THEMES.find((item) => item.name === preferences.theme) ?? THEMES[0];
  const accent = ACCENTS.find((item) => item.name === 'Emerald')?.color ?? 'var(--primary)';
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
  const light = themeModeOf(preferences) === 'light';
  const palette = effectivePalette(preferences.editorTheme, light).palette;
  return (
    <div className="fr-body">
      <EditorThemeGallery choice={preferences.editorTheme} light={light} onChange={(value) => update('editorTheme', value)} />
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
      <CodePreview preferences={preferences} light={light} themePalette={palette} />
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
        <label className="fr-field">Altura da linha
          <select value={preferences.terminalLineHeight} onChange={(event) => update('terminalLineHeight', Number(event.target.value))}>{[1, 1.15, 1.25, 1.4, 1.6].map((size) => <option key={size} value={size}>{size}</option>)}</select>
        </label>
      </div>
      <label className="fr-check"><input type="checkbox" checked={preferences.terminalCursorBlink} onChange={(event) => update('terminalCursorBlink', event.target.checked)} /><span>Cursor piscante</span></label>
      <p className="fr-muted">Shell padrão: <strong>Indisponível</strong> — o backend usa o shell do sistema e ainda não permite escolher outro, então nada é salvo aqui.</p>
    </div>
  );
}

const GITHUB_LABEL = { connect: 'Autorização pendente (feita após o login, em Configurações → Integrações)', existing: 'Usando a sessão do GitHub CLI', later: 'Configurar depois' } as const;

function SummaryStep({ preferences }: { preferences: Preferences }) {
  const githubIntent = useStartupStore((state) => state.onboarding.choices.githubIntent);
  const [env, setEnv] = useState<EnvironmentSummary | null>(null);
  useEffect(() => { let cancelled = false; scanEnvironment().then((value) => !cancelled && setEnv(value)).catch(() => undefined); return () => { cancelled = true; }; }, []);
  const enabled = env?.agents.filter((agent) => agent.status === 'active') ?? [];
  const rows: Array<[string, string]> = [
    ['Tema', preferences.followSystem ? 'Segue o sistema' : preferences.theme],
    ['Editor', `${EDITOR_THEMES.find((theme) => theme.id === preferences.editorTheme)?.name ?? 'Automático'} · ${preferences.editorFont} · ${preferences.editorFontSize}px`],
    ['Terminal', `${preferences.terminalTheme} · ${preferences.terminalFont} · ${preferences.terminalFontSize}px · linha ${preferences.terminalLineHeight}`],
    ['Agentes habilitados', env ? (enabled.length ? enabled.map((agent) => agent.name).join(', ') : 'Nenhum') : 'Verificando…'],
    ['GitHub', githubIntent ? GITHUB_LABEL[githubIntent] : 'Não configurado'],
  ];
  return (
    <dl className="sum-grid" aria-label="Resumo das escolhas">
      {rows.map(([label, value]) => <div key={label} className="sum-row"><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}
