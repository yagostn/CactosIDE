/**
 * Monta a linha que inicia uma CLI dentro do shell já aberto no PTY. Só o executável detectado é
 * usado (nenhum argumento é presumido: modelos, permissões e login são da própria CLI), e o caminho
 * é sempre entre aspas para nunca ser interpretado pelo shell.
 */
export type ShellFlavor = 'posix' | 'powershell';

export function quoteForShell(value: string, flavor: ShellFlavor): string {
  if ([...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  }))
    throw new Error('O caminho do executável contém caracteres de controle.');
  return flavor === 'powershell' ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", `'\\''`)}'`;
}

export function agentLaunchLine(executable: string, flavor: ShellFlavor, args: readonly string[] = []): string {
  const trimmed = executable.trim();
  if (!trimmed) throw new Error('Executável do agente não informado.');
  // Cada token vai entre aspas: o shell nunca interpreta nada além de separar o executável dos argumentos.
  return `${flavor === 'powershell' ? '& ' : ''}${[trimmed, ...args].map((token) => quoteForShell(token, flavor)).join(' ')}\r`;
}
