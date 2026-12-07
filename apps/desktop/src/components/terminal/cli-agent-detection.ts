/** Reconhece banners de CLIs iniciadas manualmente em um shell comum. */
export function detectCliAgent(screen: string): string | null {
  if (/^\s*Claude Code\s+v?\d+(?:\.\d+)+\b/m.test(screen)) return 'claude';
  if (/^\s*OpenAI Codex\s+\(?v?\d+(?:\.\d+)+(?:\)|\b)/m.test(screen)) return 'codex';
  if (/^\s*Gemini CLI\s+v?\d+(?:\.\d+)+\b/m.test(screen)) return 'gemini';
  return null;
}

/** Reconhece somente prompts de confirmação no fim da tela, não menções antigas no histórico. */
export function detectCliAttention(screen: string): boolean {
  const tail = screen.split('\n').map((line) => line.trim()).filter(Boolean).slice(-8).join('\n');
  return /(?:do you want to (?:proceed|allow|approve|run)|would you like to (?:proceed|allow|approve|run)|allow (?:this|once|always)|approve (?:this|once)|(?:permitir|autorizar|aprovar) (?:esta|este|isso|uma|o)|(?:permission|permissão) (?:required|needed|necessária|pendente))/i.test(tail);
}

/** Codex, Claude Code e Gemini mostram como interromper somente enquanto estão respondendo. */
export function detectCliBusy(screen: string): boolean {
  const tail = screen.split('\n').map((line) => line.trim()).filter(Boolean).slice(-12).join('\n');
  return /(?:esc|ctrl\s*\+\s*c) to (?:interrupt|cancel|stop)/i.test(tail);
}
