import { beforeEach, describe, expect, it } from 'vitest';
import { AGENT_CATALOG, CHAT_AGENTS, INTEGRATED_LOGIN, PERMISSION_MODES, agentDefinition, supportsChat } from './agent-catalog';
import { authLabel, hasAuthStatusCommand } from './agent-auth';
import { buildAgentCommand } from './agent-command';
import { AGENT_SETTINGS_KEY, defaultHostSettings, effectiveMode, hostSettings, isEnabled, parseExtraArgs, readAgentSettings, resolveDefaultAgent, updateAgent, updateHost, writeAgentSettings } from './agent-settings';

const host = (patch: Partial<ReturnType<typeof defaultHostSettings>> = {}) => ({ ...defaultHostSettings(), agents: { claude: { enabled: true }, codex: { enabled: true }, gemini: { enabled: true }, 'kiro-cli': { enabled: true }, copilot: { enabled: true } }, ...patch });

describe('catálogo', () => {
  it('ids únicos, todos oferecem "Configurações próprias" sem argumentos e nenhum modo vem preenchido sem verificação', () => {
    expect(new Set(AGENT_CATALOG.map((a) => a.id)).size).toBe(AGENT_CATALOG.length);
    for (const agent of AGENT_CATALOG) {
      expect(agent.modes.own).toEqual({ args: [] });
      if (!agent.verified) for (const mode of ['ask', 'auto', 'full'] as const) expect(agent.modes[mode]).toBeNull();
    }
  });
  it('agentes prioritários e secundários existem; secundários só têm documentação', () => {
    for (const id of ['claude', 'codex', 'copilot', 'cursor-agent', 'kiro-cli', 'opencode']) expect(agentDefinition(id)?.category).toBe('principal');
    expect(AGENT_CATALOG.filter((a) => a.category === 'secundario').length).toBeGreaterThan(0);
  });
  it.each([
    ['cline', 'cline', ['auth'], 'npm install -g cline'],
    ['mistral-vibe', 'vibe', ['--setup'], 'uv tool install --python 3.14 mistral-vibe'],
  ] as const)('%s tem instalação/login explícitos e é exclusivamente de terminal', (id, executable, loginArgs, installCommand) => {
    const agent = agentDefinition(id)!;
    expect(agent).toMatchObject({ category: 'principal', executable, os: ['macos', 'windows', 'linux'], verified: false, loginArgs, statusArgs: null });
    expect(agent.install[0].command).toBe(installCommand);
    expect(agent.modes).toMatchObject({ own: { args: [] }, ask: null, auto: null, full: null });
    expect(INTEGRATED_LOGIN).toContain(id);
    expect(CHAT_AGENTS).not.toContain(id);
    expect(supportsChat(id)).toBe(false);
    expect(hasAuthStatusCommand(id)).toBe(false);
    expect(authLabel(id, undefined).text).toBe('Login não verificável');
  });
  it('nenhum argumento do catálogo contém espaços ou metacaracteres de shell', () => {
    for (const agent of AGENT_CATALOG) for (const mode of PERMISSION_MODES) for (const arg of agent.modes[mode]?.args ?? []) expect(arg).toMatch(/^[A-Za-z0-9._:=/@+,-]+$/);
  });
  it('acesso total sempre usa a opção oficial e nunca é o argumento de outro modo', () => {
    const full = (id: string) => agentDefinition(id)!.modes.full!.args;
    expect(full('claude')).toEqual(['--dangerously-skip-permissions']);
    expect(full('codex')).toEqual(['--dangerously-bypass-approvals-and-sandbox']);
    for (const agent of AGENT_CATALOG) {
      const full = agent.modes.full?.args.join(' ');
      for (const mode of ['ask', 'auto'] as const) if (full !== undefined && agent.modes[mode]) expect(agent.modes[mode]!.args.join(' ')).not.toBe(full);
    }
  });
});

describe('modo efetivo e herança', () => {
  it('individual prevalece; "global" herda; mudar o global não apaga exceções', () => {
    const claude = agentDefinition('claude')!;
    let h = host({ globalMode: 'ask' });
    h = updateAgent(h, 'claude', { mode: 'auto' });
    expect(effectiveMode(h, claude)).toMatchObject({ chosen: 'auto', source: 'individual', applied: 'auto' });
    h = { ...h, globalMode: 'own' };
    expect(effectiveMode(h, claude).chosen).toBe('auto');
    expect(effectiveMode(h, agentDefinition('codex')!)).toMatchObject({ chosen: 'own', source: 'global' });
    h = updateAgent(h, 'claude', { mode: 'global' });
    expect(effectiveMode(h, claude)).toMatchObject({ chosen: 'own', source: 'global' });
  });
  it('modo não suportado volta para "Configurações próprias" (nunca para acesso total)', () => {
    const copilot = agentDefinition('copilot')!;
    const mode = effectiveMode(host({ globalMode: 'auto' }), copilot);
    expect(mode).toMatchObject({ chosen: 'auto', applied: 'own', downgraded: true });
    const command = buildAgentCommand('copilot', host({ globalMode: 'auto' }), '/bin/copilot', 'posix')!;
    expect(command.args).toEqual([]);
    expect(command.warnings[0]).toMatch(/não oferece/);
  });
});

describe('comando gerado', () => {
  it('claude em cada modo: executável e argumentos separados, sem acesso total fora do modo full', () => {
    const args = (mode: 'own' | 'ask' | 'auto' | 'full') => buildAgentCommand('claude', host({ globalMode: mode }), '/Users/a/.local/bin/claude', 'posix')!.args;
    expect(args('own')).toEqual([]);
    expect(args('ask')).toEqual(['--permission-mode', 'manual']);
    expect(args('auto')).toEqual(['--permission-mode', 'acceptEdits']);
    expect(args('full')).toEqual(['--dangerously-skip-permissions']);
  });
  it('kiro usa o subcomando chat; codex combina sandbox e aprovação', () => {
    expect(buildAgentCommand('kiro-cli', host({ globalMode: 'full' }), '/bin/kiro-cli', 'posix')!.args).toEqual(['chat', '--trust-all-tools']);
    expect(buildAgentCommand('codex', host({ globalMode: 'auto' }), '/bin/codex', 'posix')!.args).toEqual(['--ask-for-approval', 'never', '--sandbox', 'workspace-write']);
  });
  it('linha digitada tem cada token entre aspas; caminho com espaço/aspas é protegido; PowerShell usa &', () => {
    const posix = buildAgentCommand('claude', host({ globalMode: 'ask' }), "/Users/o'brien/a b/claude", 'posix')!;
    expect(posix.line).toBe("'/Users/o'\\''brien/a b/claude' '--permission-mode' 'manual'\r");
    expect(posix.preview).toBe("'/Users/o'\\''brien/a b/claude' --permission-mode manual");
    const win = buildAgentCommand('claude', host({ globalMode: 'full' }), 'C:\\Users\\a\\claude.exe', 'powershell')!;
    expect(win.line).toBe("& 'C:\\Users\\a\\claude.exe' '--dangerously-skip-permissions'\r");
  });
  it('executável personalizado prevalece sobre o detectado; sem detecção usa o nome do catálogo', () => {
    const h = updateAgent(host(), 'claude', { executable: '/opt/claude-beta' });
    expect(buildAgentCommand('claude', h, '/usr/bin/claude', 'posix')!.executable).toBe('/opt/claude-beta');
    expect(buildAgentCommand('claude', host(), null, 'posix')!.executable).toBe('claude');
  });
  it('argumentos extras só passam se forem seguros; os inseguros são descartados com aviso', () => {
    expect(parseExtraArgs('--model sonnet --verbose')).toEqual({ args: ['--model', 'sonnet', '--verbose'], invalid: [] });
    const bad = parseExtraArgs('--ok ; rm -rf / $(whoami)');
    expect(bad.args).toEqual([]);
    expect(bad.invalid).toEqual([';', '$(whoami)']);
    const command = buildAgentCommand('claude', updateAgent(host(), 'claude', { extraArgs: '--model sonnet' }), '/bin/claude', 'posix')!;
    expect(command.args).toEqual(['--model', 'sonnet']);
  });
  it('caracteres de controle no executável são recusados', () => {
    expect(() => buildAgentCommand('claude', host(), '/bin/claude\nrm -rf /', 'posix')).toThrow(/controle/);
  });
  it('agente desconhecido não gera comando', () => {
    expect(buildAgentCommand('inexistente', host(), '/bin/x', 'posix')).toBeNull();
  });
});

describe('agente padrão', () => {
  it('só Claude Code e Codex oferecem chat', () => {
    expect(AGENT_CATALOG.filter((agent) => supportsChat(agent.id)).map((agent) => agent.id).sort()).toEqual(['claude', 'codex']);
  });
  it('Gemini saiu das opções', () => {
    expect(agentDefinition('gemini')).toBeFalsy();
  });
  const installed = new Set(['copilot', 'codex']);
  it('automático segue a prioridade e ignora ausentes/desabilitados', () => {
    expect(resolveDefaultAgent(host(), installed)).toBe('codex');
    expect(resolveDefaultAgent(updateAgent(host(), 'codex', { enabled: false }), installed)).toBe('copilot');
    expect(resolveDefaultAgent(host(), new Set())).toBeNull();
  });
  it('escolha explícita só vale se instalado e habilitado; nada é escolhido às escondidas', () => {
    expect(resolveDefaultAgent(host({ defaultAgent: 'copilot' }), installed)).toBe('copilot');
    expect(resolveDefaultAgent(host({ defaultAgent: 'claude' }), installed)).toBeNull();
    expect(resolveDefaultAgent(updateAgent(host({ defaultAgent: 'copilot' }), 'copilot', { enabled: false }), installed)).toBeNull();
  });
});

describe('persistência por host', () => {
  beforeEach(() => localStorage.clear());
  it('salva e relê; hosts são independentes', () => {
    let settings = readAgentSettings();
    settings = updateHost(settings, 'local', (h) => updateAgent({ ...h, globalMode: 'ask', defaultAgent: 'codex' }, 'claude', { mode: 'auto', enabled: false }));
    writeAgentSettings(settings);
    const loaded = readAgentSettings();
    expect(hostSettings(loaded, 'local')).toMatchObject({ globalMode: 'ask', defaultAgent: 'codex' });
    expect(isEnabled(hostSettings(loaded, 'local'), 'claude')).toBe(false);
    expect(hostSettings(loaded, 'ssh-1').globalMode).toBe('own');
    expect(isEnabled(hostSettings(loaded, 'ssh-1'), 'claude')).toBe(false);
  });
  it('configurações antigas ou corrompidas caem nos padrões e valores perigosos são descartados', () => {
    localStorage.setItem(AGENT_SETTINGS_KEY, 'lixo');
    expect(readAgentSettings().hosts).toEqual({});
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: { defaultAgent: 'inventado', globalMode: 'tudo', agents: { claude: { mode: 'xyz', extraArgs: '; rm -rf /', executable: 'a\nb' }, falso: { enabled: false } } } } }));
    const h = hostSettings(readAgentSettings(), 'local');
    expect(h).toMatchObject({ defaultAgent: 'auto', globalMode: 'own' });
    expect(h.agents.claude).toEqual({});
    expect(h.agents).not.toHaveProperty('falso');
  });
  it('acesso total nunca é o padrão de uma instalação nova', () => {
    expect(defaultHostSettings().globalMode).toBe('own');
    expect(isEnabled(defaultHostSettings(), 'claude')).toBe(false);
    expect(readAgentSettings().hosts).toEqual({});
  });

  it('argumentos de sessão (MCPs do Hub) entram por último e com aspas; segredos nunca fazem parte deles', () => {
    const host = hostSettings(readAgentSettings(), 'local');
    const plain = buildAgentCommand('claude', host, '/Users/a b/bin/claude', 'posix');
    const withMcp = buildAgentCommand('claude', host, '/Users/a b/bin/claude', 'posix', ['--mcp-config', '/Users/a b/Application Support/mcp-sessions/claude-1.json']);
    expect(withMcp?.args.slice(0, plain?.args.length)).toEqual(plain?.args);
    expect(withMcp?.args.slice(-2)).toEqual(['--mcp-config', '/Users/a b/Application Support/mcp-sessions/claude-1.json']);
    expect(withMcp?.line).toContain("'--mcp-config' '/Users/a b/Application Support/mcp-sessions/claude-1.json'\r");
    expect(buildAgentCommand('claude', host, '/bin/claude', 'posix', ['--mcp-config', "/tmp/x'; rm -rf /"])?.line).toContain("'/tmp/x'\\''; rm -rf /'");
  });
});
