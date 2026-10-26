/** Divide o diff unificado de UM arquivo em trechos (hunks) que podem ser aplicados ao índice isoladamente. */

export type DiffHunk = {
  index: number;
  /** Linha "@@ -a,b +c,d @@ contexto". */
  header: string;
  lines: string[];
  additions: number;
  deletions: number;
};

export type ParsedFileDiff = { fileHeader: string; hunks: DiffHunk[]; binary: boolean };

export function parseFileDiff(diff: string): ParsedFileDiff {
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const firstHunk = lines.findIndex((line) => line.startsWith('@@ '));
  const binary = diff.includes('GIT binary patch') || /^Binary files /m.test(diff);
  if (firstHunk === -1) return { fileHeader: lines.join('\n'), hunks: [], binary };
  const fileHeader = lines.slice(0, firstHunk).join('\n');
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  for (const line of lines.slice(firstHunk)) {
    if (line.startsWith('@@ ')) {
      current = { index: hunks.length, header: line, lines: [], additions: 0, deletions: 0 };
      hunks.push(current);
    } else if (current) {
      current.lines.push(line);
      if (line.startsWith('+')) current.additions += 1;
      else if (line.startsWith('-')) current.deletions += 1;
    }
  }
  return { fileHeader, hunks, binary };
}

/** Patch aplicável com `git apply --cached --recount` contendo somente o trecho escolhido. */
export function buildHunkPatch(parsed: ParsedFileDiff, hunkIndex: number): string {
  const hunk = parsed.hunks[hunkIndex];
  if (!hunk) throw new Error('Trecho inexistente.');
  return `${parsed.fileHeader}\n${[hunk.header, ...hunk.lines].join('\n')}\n`;
}
