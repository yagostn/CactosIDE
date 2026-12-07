import { describe, expect, it } from 'vitest';
import { resumeInTerminal } from './terminal-resume';

describe('continuar no terminal', () => {
  it('usa o id quando a CLI aceita e preserva as opções do agente', () => {
    expect(resumeInTerminal('claude', ['--x'], 'abc')).toEqual({ args: ['--x', '--resume', 'abc'], exact: true });
    expect(resumeInTerminal('codex', ['--x'], 'abc')).toEqual({ args: ['resume', '--x', 'abc'], exact: true });
    expect(resumeInTerminal('kiro-cli', ['chat'], 'abc')).toEqual({ args: ['chat', '--resume'], exact: false });
    expect(resumeInTerminal('grok', [], null)).toEqual({ args: ['--continue'], exact: false });
  });
});
