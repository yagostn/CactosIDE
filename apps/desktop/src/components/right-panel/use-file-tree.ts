import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { Project } from '@cactos-ide/shared-types';
import { isTauriRuntime, listDirectory, runtimeErrorMessage, type FileChangeEvent } from '../../lib/runtime';
import { gitCheckIgnored } from '../../lib/workspace-tools';
import { readJson, writeJson } from '../../lib/safe-storage';
import type { DirState } from '../../lib/file-tree';
import { parentOf } from '../../lib/file-tree';

const expandedKey = (projectId: string) => `cactos-ide.tree-expanded.v1:${projectId}`;
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/**
 * Estado da árvore: diretórios carregados sob demanda, pastas expandidas (persistidas por projeto),
 * itens ignorados pelo Git e atualização reativa por eventos do file watcher.
 */
export function useFileTree(project: Project | null) {
  const [dirs, setDirs] = useState<Map<string, DirState>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const generation = useRef(0);
  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;
  const projectPath = project?.path ?? null;
  const projectId = project?.id ?? null;

  const loadDirectory = useCallback(
    async (directory: string, silent = false) => {
      if (!projectPath) return;
      const current = generation.current;
      if (!silent)
        setDirs((previous) => new Map(previous).set(directory, { entries: previous.get(directory)?.entries ?? null, loading: true, error: null }));
      try {
        const entries = await listDirectory(projectPath, directory);
        if (current !== generation.current) return;
        setDirs((previous) => new Map(previous).set(directory, { entries, loading: false, error: null }));
        if (entries.length > 0) {
          const hidden = await gitCheckIgnored(projectPath, entries.map((entry) => entry.relativePath)).catch(() => []);
          if (current === generation.current && hidden.length > 0) setIgnored((previous) => new Set([...previous, ...hidden]));
        }
      } catch (caught) {
        if (current !== generation.current) return;
        setDirs((previous) => new Map(previous).set(directory, { entries: previous.get(directory)?.entries ?? null, loading: false, error: runtimeErrorMessage(caught, 'Não foi possível ler a pasta.') }));
      }
    },
    [projectPath],
  );

  // Troca de projeto: zera o estado, restaura pastas expandidas e carrega a raiz + ramos abertos.
  useEffect(() => {
    generation.current += 1;
    setDirs(new Map());
    setIgnored(new Set());
    if (!projectId || !projectPath) {
      setExpanded(new Set());
      return;
    }
    const saved = new Set(readJson<string[]>(expandedKey(projectId), [], isStringArray));
    setExpanded(saved);
    void loadDirectory('');
    for (const path of saved) void loadDirectory(path);
  }, [projectId, projectPath, loadDirectory]);

  useEffect(() => {
    if (projectId) writeJson(expandedKey(projectId), [...expanded]);
  }, [expanded, projectId]);

  const toggle = useCallback(
    (path: string) => {
      setExpanded((previous) => {
        const next = new Set(previous);
        if (next.has(path)) next.delete(path);
        else {
          next.add(path);
          if (!dirsRef.current.get(path)?.entries) void loadDirectory(path);
        }
        return next;
      });
    },
    [loadDirectory],
  );

  const expand = useCallback(
    (path: string) => {
      setExpanded((previous) => (previous.has(path) ? previous : new Set(previous).add(path)));
      if (!dirsRef.current.get(path)?.entries) void loadDirectory(path);
    },
    [loadDirectory],
  );

  const collapseAll = useCallback(() => setExpanded(new Set()), []);

  const refresh = useCallback(
    (directory?: string) => {
      if (directory !== undefined) return void loadDirectory(directory, true);
      for (const loaded of dirsRef.current.keys()) void loadDirectory(loaded, true);
    },
    [loadDirectory],
  );

  // Watcher: recarrega só os diretórios carregados que foram afetados (com debounce).
  useEffect(() => {
    if (!isTauriRuntime || !projectPath) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    const pending = new Set<string>();
    void listen<FileChangeEvent>('file-change', (event) => {
      if (event.payload.projectPath !== projectPath) return;
      for (const path of event.payload.paths) {
        const directory = dirsRef.current.has(path) ? path : parentOf(path);
        if (dirsRef.current.has(directory)) pending.add(directory);
        if (dirsRef.current.has(parentOf(directory))) pending.add(parentOf(directory));
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        for (const directory of pending) void loadDirectory(directory, true);
        pending.clear();
      }, 300);
    }).then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unlisten?.();
    };
  }, [projectPath, loadDirectory]);

  return { dirs, expanded, ignored, toggle, expand, collapseAll, refresh, loadDirectory };
}
