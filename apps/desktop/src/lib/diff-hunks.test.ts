import { describe, expect, it } from 'vitest';
import { buildHunkPatch, parseFileDiff } from './diff-hunks';

const DIFF = `diff --git a/a b.txt b/a b.txt
index 111..222 100644
--- a/a b.txt
+++ b/a b.txt
@@ -1,3 +1,3 @@
 linha 1
-linha 2
+linha 2 alterada
 linha 3
@@ -27,3 +27,4 @@ função
 linha 27
-linha 28
+linha 28 alterada
+extra
 linha 29
`;

describe('trechos do diff', () => {
  it('separa cabeçalho e trechos com contagens', () => {
    const parsed = parseFileDiff(DIFF);
    expect(parsed.fileHeader).toContain('diff --git a/a b.txt b/a b.txt');
    expect(parsed.fileHeader.split('\n')).toHaveLength(4);
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hunks[0]).toMatchObject({ additions: 1, deletions: 1 });
    expect(parsed.hunks[1]).toMatchObject({ additions: 2, deletions: 1 });
    expect(parsed.hunks[1].header).toContain('função');
  });

  it('monta um patch com apenas o trecho escolhido e termina com quebra de linha', () => {
    const parsed = parseFileDiff(DIFF);
    const patch = buildHunkPatch(parsed, 1);
    expect(patch.startsWith('diff --git a/a b.txt b/a b.txt\n')).toBe(true);
    expect(patch).toContain('+extra');
    expect(patch).not.toContain('linha 2 alterada');
    expect(patch.endsWith('\n')).toBe(true);
    expect(() => buildHunkPatch(parsed, 5)).toThrow();
  });

  it('detecta binários e diffs sem trechos', () => {
    expect(parseFileDiff('diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n')).toMatchObject({ binary: true, hunks: [] });
    expect(parseFileDiff('').hunks).toEqual([]);
  });
});
