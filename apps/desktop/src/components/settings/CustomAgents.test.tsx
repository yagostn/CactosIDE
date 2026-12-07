import { beforeEach, describe, expect, it } from 'vitest';
import { buildAgentCommand } from '../../lib/agent-command';
import { AGENT_SETTINGS_KEY, addCustomAgent, defaultHostSettings, hostSettings, readAgentSettings, removeCustomAgent, resolveDefinition, updateAgent } from '../../lib/agent-settings';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';

const stored = () => hostSettings(readAgentSettings(), 'local');

// A tela de cadastro foi removida; cadastros já salvos continuam funcionando.
describe('modelo dos agentes personalizados', () => {
  const custom = { id: 'custom-abcd1234', name: 'Minha IA', executable: 'minha-ia', args: '--chat --model x', icon: { kind: 'preset' as const, value: 'bot' as const } };
  beforeEach(() => localStorage.clear());

  it('definição só com "Configurações próprias"; comando sem nenhum argumento de permissão presumido', () => {
    const host = updateAgent(addCustomAgent(defaultHostSettings(), custom), custom.id, { enabled: true });
    host.globalMode = 'full';
    const definition = resolveDefinition(host, custom.id)!;
    expect(definition.modes.own).not.toBeNull();
    expect([definition.modes.ask, definition.modes.auto, definition.modes.full]).toEqual([null, null, null]);
    const command = buildAgentCommand(custom.id, host, '/usr/local/bin/minha-ia', 'posix')!;
    expect(command.args).toEqual(['--chat', '--model', 'x']);
    expect(command.mode).toMatchObject({ chosen: 'full', applied: 'own', downgraded: true });
    expect(command.args.join(' ')).not.toMatch(/yolo|dangerously|force/);
    expect(command.line).toBe("'minha-ia' '--chat' '--model' 'x'\r");
    expect(command.warnings[0]).toMatch(/não oferece o modo/);
  });

  it('o caminho configurado vence o nome; nome e ícone resolvem em todo o app', () => {
    const host = addCustomAgent(defaultHostSettings(), { ...custom, path: '/opt/ia/minha-ia' });
    expect(buildAgentCommand(custom.id, host, null, 'posix')!.executable).toBe('/opt/ia/minha-ia');
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: host } }));
    expect(agentDisplayName(custom.id)).toBe('Minha IA');
    expect(agentLogo(custom.id)).toMatch(/^data:image\/svg\+xml/);
  });

  it('remover limpa o cadastro, as configurações dele e o padrão; nada mais', () => {
    let host = addCustomAgent(defaultHostSettings(), custom);
    host = updateAgent({ ...host, defaultAgent: custom.id }, custom.id, { enabled: false });
    host = updateAgent(host, 'claude', { enabled: false });
    const after = removeCustomAgent(host, custom.id);
    expect(after.custom).toEqual([]);
    expect(after.agents[custom.id]).toBeUndefined();
    expect(after.agents.claude?.enabled).toBe(false);
    expect(after.defaultAgent).toBe('auto');
  });

  it('configurações lidas descartam cadastros inválidos e mantêm os válidos (compatível com dados antigos)', () => {
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: { agents: { claude: { enabled: false } }, custom: [custom, { ...custom, id: 'custom-zzzz9999', name: '' }, { ...custom, id: 'invalido' }, { ...custom, id: 'custom-eeee5555', args: '; rm -rf /' }, { ...custom, id: 'custom-ffff6666', icon: { kind: 'image', value: 'javascript:alert(1)' } }] } } }));
    const host = stored();
    expect(host.custom.map((agent) => agent.id)).toEqual(['custom-abcd1234', 'custom-eeee5555', 'custom-ffff6666']);
    expect(host.custom[1].args).toBe('');
    expect(host.custom[2].icon).toEqual({ kind: 'preset', value: 'bot' });
    expect(host.agents.claude?.enabled).toBe(false);
    // configuração antiga (sem "custom") continua válida
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: { globalMode: 'ask' } } }));
    expect(stored()).toMatchObject({ globalMode: 'ask', custom: [] });
  });
});
