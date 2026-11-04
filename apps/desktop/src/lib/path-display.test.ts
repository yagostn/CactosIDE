import { describe, expect, it } from 'vitest';
import { abbreviatePath, sshLabel } from './path-display';

describe('abbreviatePath', () => {
  it('troca a pasta do usuário por ~ em macOS, Linux e Windows', () => {
    expect(abbreviatePath('/Users/ana/Projetos/api')).toBe('~/Projetos/api');
    expect(abbreviatePath('/home/ana/work')).toBe('~/work');
    expect(abbreviatePath('C:\\Users\\ana\\code\\api')).toBe('~\\code\\api');
    expect(abbreviatePath('/Users/ana')).toBe('~');
  });
  it('mantém caminhos curtos e encurta só o meio dos longos', () => {
    expect(abbreviatePath('/opt/app')).toBe('/opt/app');
    const long = '/private/tmp/claude-501/-Users-yagostn-Developer-Meus-Projetos-IDE-N8N/ba33bbbc/scratchpad/cactos-qa-frontend';
    const short = abbreviatePath(long);
    expect(short.length).toBeLessThanOrEqual(56);
    expect(short.startsWith('/private/…/')).toBe(true);
    expect(short.endsWith('scratchpad/cactos-qa-frontend')).toBe(true);
  });
  it('não quebra com poucos segmentos nem com texto vazio', () => {
    expect(abbreviatePath('')).toBe('');
    expect(abbreviatePath(`/${'a'.repeat(80)}`).length).toBeLessThanOrEqual(56);
  });
  it('mostra o destino SSH sem o esquema', () => {
    expect(sshLabel('ssh://vps/srv/infra')).toBe('vps/srv/infra');
  });
});
