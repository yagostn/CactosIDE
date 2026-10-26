import { describe, expect, it } from 'vitest';
import { agentLaunchLine, quoteForShell } from './shell-command';

describe('linha de início da CLI no PTY', () => {
  it('cita o caminho e escapa aspas simples (POSIX)', () => {
    expect(quoteForShell("/Users/o'brien/bin/claude", 'posix')).toBe(`'/Users/o'\\''brien/bin/claude'`);
    expect(agentLaunchLine('/opt/homebrew/bin/codex', 'posix')).toBe("'/opt/homebrew/bin/codex'\r");
  });
  it('PowerShell usa operador de chamada e aspas duplicadas', () => {
    expect(agentLaunchLine("C:\\Users\\a b\\gemini's.exe", 'powershell')).toBe("& 'C:\\Users\\a b\\gemini''s.exe'\r");
  });
  it('recusa vazio e caracteres de controle (injeção de comandos)', () => {
    expect(() => agentLaunchLine('   ', 'posix')).toThrow();
    expect(() => quoteForShell('claude\n; rm -rf ~', 'posix')).toThrow();
  });
  it('um caminho com $ e ; permanece literal', () => {
    expect(quoteForShell('/x/$HOME;ls', 'posix')).toBe("'/x/$HOME;ls'");
  });
});
