import { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { DiffEditor, loader, type Monaco, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
// O build modular do Monaco não registra o serviço de TypeScript por padrão.
// O EditorPane configura o serviço ao montar qualquer arquivo, então a
// contribuição precisa estar no bundle antes do primeiro onMount.
import 'monaco-editor/language/typescript/monaco.contribution.js';
import { monacoThemeName, normalizeEditorTheme, registerEditorThemes, type EditorThemeChoice } from '../lib/editor-themes';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { Check, RefreshCw, Save, TriangleAlert } from 'lucide-react';
import { checkpointCreate } from '../lib/checkpoints';
import { Modal } from './shared/Modal';
import { askConfirm } from './shared/dialogs';
import { listen } from '@tauri-apps/api/event';
import type { Project } from '@cactos-ide/shared-types';
import { readStoredPreferences } from '../lib/preferences-storage';
import { FILE_CONFLICT_MESSAGE, isTauriRuntime, readProjectFile, readProjectImage, sendLanguageServerMessage, startLanguageServer, stopLanguageServer, type FileChangeEvent, type LanguageServerMessageEvent, watchProjectFiles, unwatchProjectFiles, writeProjectFile } from '../lib/runtime';

// The default @monaco-editor/loader URL points to jsDelivr, which is blocked by
// the desktop CSP and makes the editor remain on its loading screen offline.
// Bundle Monaco and its workers with the app so the editor works without a CDN.
const monacoEnvironment = globalThis as typeof globalThis & {
  MonacoEnvironment?: { getWorker: (_workerId: string, label: string) => Worker };
};
monacoEnvironment.MonacoEnvironment = {
  getWorker: (_workerId, label) => {
    if (label === 'json') return new JsonWorker();
    if (['css', 'scss', 'less'].includes(label)) return new CssWorker();
    if (['html', 'handlebars', 'razor'].includes(label)) return new HtmlWorker();
    if (['typescript', 'javascript'].includes(label)) return new TypeScriptWorker();
    return new EditorWorker();
  },
};
loader.config({
  monaco,
  'vs/nls': { availableLanguages: { '*': 'pt-br' } },
});

type EditorPaneProps = {
  project: Project | null;
  filePath: string | null;
  openFiles: string[];
  diffOriginal: string | null;
  revealLine?: number | null;
  showTabs?: boolean;
  onSelectFile: (filePath: string) => void;
  onCloseFile: (filePath: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onExitDiff: () => void;
};

type LspMessage = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
type LspSession = { sessionId: string; projectPath: string; version: number; nextRequestId: number; pending: Map<number, (message: LspMessage | null) => void>; providers: Array<{ dispose: () => void }> };
type LspPosition = { line?: number; character?: number };
type LspRange = { start?: LspPosition; end?: LspPosition };
const LSP_LANGUAGES = new Set(['javascript', 'typescript', 'jsx', 'python', 'rust', 'go', 'c', 'cpp', 'java', 'csharp', 'php', 'ruby', 'kotlin', 'swift', 'dart', 'bash', 'yaml', 'html', 'css', 'json']);

export function EditorPane({ project, filePath, openFiles, diffOriginal, revealLine = null, showTabs = true, onSelectFile, onCloseFile, onDirtyChange, onExitDiff }: EditorPaneProps) {
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [externalContent, setExternalContent] = useState<string | null>(null);
  /** A gravação foi bloqueada porque o arquivo mudou no disco (agente ou outro programa). */
  const [blockedSave, setBlockedSave] = useState(false);
  const [comparing, setComparing] = useState(false);
  const contentRef = useRef('');
  const savedContentRef = useRef('');
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const lspRef = useRef<LspSession | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const [lspStatus, setLspStatus] = useState<'idle' | 'starting' | 'active' | 'unavailable'>('idle');
  const dirty = content !== savedContent;
  const preferences = readEditorPreferences();
  const ideTheme = document.documentElement.dataset.theme;
  const ideIsLight = ideTheme === 'daylight' || ideTheme === 'paper' || ideTheme === 'github-light';
  const editorTheme = monacoThemeName(preferences.theme, ideIsLight, ideTheme);
  // Reage à troca de tema/fonte feita nas Configurações sem precisar reabrir o arquivo.
  const [preferenceTick, setPreferenceTick] = useState(0);
  useEffect(() => {
    const refresh = () => setPreferenceTick((value) => value + 1);
    window.addEventListener('cactos-ide:preferences', refresh);
    return () => window.removeEventListener('cactos-ide:preferences', refresh);
  }, []);

  useEffect(() => {
    let autoSave = false;
    try { autoSave = (JSON.parse(readStoredPreferences() ?? '{}') as { autoSave?: boolean }).autoSave === true; } catch { /* preferência desligada */ }
    if (!autoSave || !dirty || loading || diffOriginal !== null || isImageFile(filePath ?? '')) return;
    const timer = window.setTimeout(() => { void saveRef.current(); }, 900);
    return () => window.clearTimeout(timer);
  }, [content, dirty, diffOriginal, filePath, loading, preferenceTick]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!editorReady || !editorRef.current || !revealLine || revealLine < 1) return;
    const line = Math.min(Math.floor(revealLine), editorRef.current.getModel()?.getLineCount() ?? revealLine);
    editorRef.current.revealLineInCenter(line);
    editorRef.current.setPosition({ lineNumber: line, column: 1 });
    editorRef.current.focus();
  }, [editorReady, filePath, revealLine]);

  useEffect(() => {
    if (!project || !filePath) {
      setContent('');
      setSavedContent('');
      contentRef.current = '';
      savedContentRef.current = '';
      setExternalContent(null);
      setImagePreview(null);
      setError('');
      return;
    }
    let disposed = false;
    setLoading(true);
    setError('');
    setImagePreview(null);
    setExternalContent(null);
    if (isImageFile(filePath)) {
      setContent('');
      setSavedContent('');
      contentRef.current = '';
      savedContentRef.current = '';
      void readProjectImage(project.path, filePath).then((preview) => {
        if (disposed) return;
        if (!preview) {
          setError('Não foi possível pré-visualizar esta imagem. O formato pode não ser compatível ou o arquivo excede 4 MiB.');
          return;
        }
        setImagePreview(preview);
      }).catch((caught: unknown) => {
        if (!disposed) setError(caught instanceof Error ? caught.message : 'Não foi possível abrir a imagem.');
      }).finally(() => { if (!disposed) setLoading(false); });
      return () => { disposed = true; };
    }
    void readProjectFile(project.path, filePath).then(async (file) => {
      if (disposed) return;
      const formatted = await formatSourceForEditor(file.content, filePath, preferences.tabSize);
      if (disposed) return;
      setContent(formatted);
      setSavedContent(file.content);
      contentRef.current = formatted;
      savedContentRef.current = file.content;
      setExternalContent(null);
    }).catch((caught: unknown) => { if (!disposed) setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o arquivo.'); }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [filePath, project]);

  useEffect(() => {
    if (!isTauriRuntime || !project?.path || !filePath || isImageFile(filePath)) return;
    const path = project.path;
    let disposed = false;
    let watching = false;
    void watchProjectFiles(path).then(() => {
      if (disposed) void unwatchProjectFiles(path).catch(() => undefined);
      else watching = true;
    }).catch((caught: unknown) => {
      if (!disposed) setError(caught instanceof Error ? caught.message : 'Não foi possível monitorar alterações externas.');
    });
    return () => {
      disposed = true;
      if (watching) void unwatchProjectFiles(path).catch(() => undefined);
    };
  }, [project?.path, Boolean(filePath && !isImageFile(filePath))]);

  useEffect(() => {
    if (!isTauriRuntime || !project || !filePath || isImageFile(filePath)) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<FileChangeEvent>('file-change', (event) => {
      if (event.payload.projectPath !== project.path || !event.payload.paths.includes(filePath)) return;
      void readProjectFile(project.path, filePath).then((file) => {
        if (contentRef.current === savedContentRef.current) {
          setContent(file.content);
          setSavedContent(file.content);
          contentRef.current = file.content;
          savedContentRef.current = file.content;
        } else {
          setExternalContent(file.content);
        }
      }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Não foi possível reler o arquivo alterado.'));
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; });
    return () => { disposed = true; unlisten?.(); };
  }, [filePath, project]);

  const language = useMemo(() => languageFromPath(filePath), [filePath]);

  const onEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setEditorReady(true);
    // Monaco roda fora do tsconfig do projeto. Habilitar JSX explicitamente
    // evita que arquivos .tsx apareçam cobertos por diagnósticos falsos.
    const typescript = monaco.languages?.typescript;
    if (typescript?.typescriptDefaults) {
      typescript.typescriptDefaults.setCompilerOptions({
        ...typescript.typescriptDefaults.getCompilerOptions(),
        allowNonTsExtensions: true,
        jsx: typescript.JsxEmit.Preserve,
      });
    }
    if (typeof editor.addCommand === 'function' && monaco?.KeyMod && monaco?.KeyCode) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        void saveRef.current();
      });
    }
    editor.onDidChangeModelContent(() => {
      const session = lspRef.current;
      if (!session || !filePath || !project) return;
      session.version += 1;
      void sendLanguageServerMessage(session.sessionId, session.projectPath, { jsonrpc: '2.0', method: 'textDocument/didChange', params: { textDocument: { uri: fileUri(project.path, filePath), version: session.version }, contentChanges: [{ text: editor.getValue() }] } }).catch(() => undefined);
    });
  };

  useEffect(() => {
    if (!editorReady || !isTauriRuntime || !project || !filePath || isImageFile(filePath) || diffOriginal !== null || !LSP_LANGUAGES.has(language)) return;
    let disposed = false;
    let unlistenMessage: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    const sessionPath = project.path;
    setLspStatus('starting');
    void (async () => {
      try {
        const [messageCleanup, exitCleanup] = await Promise.all([
          listen<LanguageServerMessageEvent>('language-server-message', (event) => {
            const session = lspRef.current;
            const message = event.payload.message as LspMessage;
            if (!session || event.payload.sessionId !== session.sessionId) return;
            if (typeof message.id === 'number') { const resolve = session.pending.get(message.id); session.pending.delete(message.id); resolve?.(message); }
            if (message.method === 'textDocument/publishDiagnostics') applyLspDiagnostics(message.params, editorRef.current, monacoRef.current, fileUri(sessionPath, filePath));
          }),
          listen<{ sessionId: string; code: number | null }>('language-server-exit', (event) => {
            if (event.payload.sessionId === lspRef.current?.sessionId) { lspRef.current = null; setLspStatus('unavailable'); }
          }),
        ]);
        unlistenMessage = messageCleanup;
        unlistenExit = exitCleanup;
        if (disposed) return;
        const info = await startLanguageServer(language, sessionPath);
        if (disposed) { void stopLanguageServer(info.sessionId, sessionPath).catch(() => undefined); return; }
        const session: LspSession = { sessionId: info.sessionId, projectPath: sessionPath, version: 1, nextRequestId: 1, pending: new Map(), providers: [] };
        lspRef.current = session;
        setLspStatus('active');
        const initialized = await lspRequest(session, 'initialize', { processId: null, rootUri: fileUri(sessionPath), workspaceFolders: [{ uri: fileUri(sessionPath), name: project.name }], capabilities: { textDocument: { publishDiagnostics: { relatedInformation: true }, completion: { completionItem: { snippetSupport: true } }, hover: { contentFormat: ['markdown', 'plaintext'] }, definition: { linkSupport: true }, rename: { prepareSupport: true, honorsChangeAnnotations: true } }, workspace: { workspaceFolders: true, workspaceEdit: { documentChanges: true } } } });
        if (disposed) return;
        await sendLanguageServerMessage(session.sessionId, session.projectPath, { jsonrpc: '2.0', method: 'initialized', params: {} });
        await sendLanguageServerMessage(session.sessionId, session.projectPath, { jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: fileUri(sessionPath, filePath), languageId: language, version: session.version, text: editorRef.current?.getValue() ?? content } } });
        if (initialized?.result && monacoRef.current && editorRef.current) {
          const monaco = monacoRef.current;
          session.providers.push(monaco.languages.registerCompletionItemProvider(language, { triggerCharacters: ['.', ':', '/', '"', "'"] , provideCompletionItems: async (_model: unknown, position: { lineNumber: number; column: number }) => {
            const response = await lspRequest(session, 'textDocument/completion', { textDocument: { uri: fileUri(sessionPath, filePath) }, position: { line: position.lineNumber - 1, character: position.column - 1 } });
            const raw = response?.result;
            const items = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown[] }).items) ? (raw as { items: unknown[] }).items : []);
            return { suggestions: items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')).map((item) => ({ label: String(item.label ?? ''), kind: monaco.languages.CompletionItemKind.Text, insertText: String(item.insertText ?? item.label ?? ''), detail: typeof item.detail === 'string' ? item.detail : undefined })) };
          } }));
          session.providers.push(monaco.languages.registerHoverProvider(language, {
            provideHover: async (_model: unknown, position: { lineNumber: number; column: number }) => {
              const response = await lspRequest(session, 'textDocument/hover', { textDocument: { uri: fileUri(sessionPath, filePath) }, position: toLspPosition(position) });
              const raw = response?.result;
              if (!raw || typeof raw !== 'object') return null;
              const value = raw as { contents?: unknown; range?: unknown };
              const contents = normalizeHoverContents(value.contents);
              if (contents.length === 0) return null;
              return { contents, range: toMonacoRange(monaco, value.range) ?? undefined };
            },
          }));
          session.providers.push(monaco.languages.registerDefinitionProvider(language, {
            provideDefinition: async (_model: unknown, position: { lineNumber: number; column: number }) => {
              const response = await lspRequest(session, 'textDocument/definition', { textDocument: { uri: fileUri(sessionPath, filePath) }, position: toLspPosition(position) });
              return normalizeDefinitions(monaco, response?.result);
            },
          }));
          session.providers.push(monaco.languages.registerRenameProvider(language, {
            provideRenameEdits: async (_model: unknown, position: { lineNumber: number; column: number }, newName: string) => {
              const response = await lspRequest(session, 'textDocument/rename', { textDocument: { uri: fileUri(sessionPath, filePath) }, position: toLspPosition(position), newName });
              if (response?.error) return { edits: [], rejectReason: response.error.message ?? 'O servidor LSP recusou a renomeação.' };
              return normalizeWorkspaceEdit(monaco, response?.result, fileUri(sessionPath));
            },
          }));
        }
      } catch {
        if (!disposed) setLspStatus('unavailable');
      }
    })();
    return () => {
      disposed = true;
      unlistenMessage?.();
      unlistenExit?.();
      const session = lspRef.current;
      if (session?.projectPath === sessionPath) {
        session.providers.forEach((provider) => provider.dispose());
        void sendLanguageServerMessage(session.sessionId, session.projectPath, { jsonrpc: '2.0', method: 'textDocument/didClose', params: { textDocument: { uri: fileUri(sessionPath, filePath) } } }).catch(() => undefined).finally(() => { void stopLanguageServer(session.sessionId, session.projectPath).catch(() => undefined); });
        lspRef.current = null;
      }
      setLspStatus('idle');
    };
  }, [diffOriginal, editorReady, filePath, language, project]);
  const save = async (force = false) => {
    if (!project || !filePath) return;
    setError('');
    try {
      if (force) {
        const ok = await askConfirm({
          title: 'Sobrescrever a versão do disco?',
          description: `O arquivo ${filePath} foi alterado fora da IDE (por um agente ou outro programa). A Cactos tenta criar um checkpoint antes, mas se o projeto não usa Git a versão atual do disco será perdida.`,
          confirmLabel: 'Sobrescrever',
          destructive: true,
        });
        if (!ok) return;
        await checkpointCreate(project.path, `Antes de sobrescrever ${filePath}`, 'arquivo alterado fora da IDE', { auto: true }).catch(() => undefined);
        await writeProjectFile(project.path, filePath, content);
      } else {
        await writeProjectFile(project.path, filePath, content, savedContentRef.current);
      }
      setSavedContent(content);
      savedContentRef.current = content;
      setExternalContent(null);
      setBlockedSave(false);
      setComparing(false);
    } catch (caught: unknown) {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (message.includes(FILE_CONFLICT_MESSAGE)) {
        // Mostra o que está no disco agora para o usuário decidir; nada foi sobrescrito.
        const disk = await readProjectFile(project.path, filePath).then((file) => file.content).catch(() => '');
        setExternalContent(disk);
        setBlockedSave(true);
        return;
      }
      setError(message || 'Não foi possível salvar o arquivo.');
    }
  };

  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!project || !filePath) return <div className="empty-panel"><TriangleAlert size={16} />Selecione um arquivo no Explorer.</div>;

  const reloadExternal = () => {
    if (externalContent === null) return;
    setContent(externalContent);
    setSavedContent(externalContent);
    contentRef.current = externalContent;
    savedContentRef.current = externalContent;
    setExternalContent(null);
    setBlockedSave(false);
    setComparing(false);
    setError('');
  };

  return <section className="editor-panel">
    {showTabs && <div className="editor-tabs">{openFiles.map((openFile) => <button className={`editor-tab ${openFile === filePath ? 'active' : ''}`} key={openFile} onClick={() => onSelectFile(openFile)}><span>{openFile.split('/').pop()}</span><span className="editor-tab-close" onClick={(event) => { event.stopPropagation(); onCloseFile(openFile); }}>×</span></button>)}</div>}
    <div className="sr-only">
      {diffOriginal !== null && <button className="secondary-button editor-exit-diff" onClick={onExitDiff}>Editor</button>}
      {diffOriginal === null && !isImageFile(filePath) && LSP_LANGUAGES.has(language) && <span className="editor-lsp-status" title={lspStatus === 'active' ? 'Servidor LSP conectado' : lspStatus === 'starting' ? 'Iniciando servidor LSP' : lspStatus === 'unavailable' ? 'Servidor LSP indisponível; syntax highlighting continua disponível' : 'Servidor LSP não iniciado'}>{lspStatus === 'active' ? 'LSP' : lspStatus === 'starting' ? 'LSP…' : lspStatus === 'unavailable' ? 'Syntax' : 'LSP'}</span>}
      <span className="editor-dirty">{dirty ? 'Alterado' : <><Check size={12} />Salvo</>}</span>
      {!isImageFile(filePath) && <button className="icon-button" onClick={() => void save()} disabled={!dirty || loading} title="Salvar arquivo"><Save size={14} /></button>}
    </div>
    {error && <p className="form-error editor-error">{error}</p>}
    {externalContent !== null && (
      <div className="editor-conflict" role={blockedSave ? 'alert' : 'status'}>
        <span>{blockedSave ? 'A gravação foi bloqueada: o arquivo mudou no disco depois que você o abriu (um agente ou outro programa).' : 'O arquivo mudou fora da IDE.'}</span>
        <button className="secondary-button" onClick={reloadExternal}><RefreshCw size={13} />Recarregar (descarta minhas edições)</button>
        {blockedSave && <button className="secondary-button" onClick={() => setComparing(true)}>Comparar</button>}
        {blockedSave && <button className="secondary-button" onClick={() => void save(true)}>Sobrescrever mesmo assim</button>}
        <button className="secondary-button" onClick={() => { setExternalContent(null); setBlockedSave(false); }}>Manter edição</button>
      </div>
    )}
    <Modal open={comparing && externalContent !== null} onOpenChange={(next) => !next && setComparing(false)} title={`Comparar ${filePath}`} description="Esquerda: o que está no disco agora. Direita: o que você está editando." width={980}>
      <div className="editor-conflict-diff"><DiffEditor theme={editorTheme} beforeMount={registerEditorThemes} language={language} original={externalContent ?? ''} modified={content} options={{ readOnly: true, renderSideBySide: true, minimap: { enabled: false }, automaticLayout: true, scrollBeyondLastLine: false }} height="60vh" loading="Carregando diff…" /></div>
    </Modal>
    <div className="monaco-frame">
      {isImageFile(filePath) ? (
        loading ? <div className="editor-image-state">Carregando imagem…</div> : imagePreview ? <div className="editor-image-preview"><img src={imagePreview} alt={`Pré-visualização de ${filePath.split('/').pop() ?? 'imagem'}`} /><span>Pré-visualização · {filePath.split('/').pop()}</span></div> : null
      ) : diffOriginal !== null ? (
        <DiffEditor
          theme={editorTheme}
          beforeMount={registerEditorThemes}
          language={language}
          original={diffOriginal}
          modified={content}
          onMount={(diffEditor) => {
            diffEditor.getModifiedEditor().onDidChangeModelContent(() => {
              const next = diffEditor.getModifiedEditor().getValue();
              contentRef.current = next;
              setContent(next);
            });
          }}
          loading="Carregando diff…"
          options={{
            minimap: { enabled: preferences.minimap },
            fontSize: preferences.fontSize,
            fontFamily: preferences.fontFamily,
            lineHeight: preferences.lineHeight,
            fontLigatures: preferences.ligatures,
            lineNumbers: 'on',
            padding: { top: 10 },
            wordWrap: preferences.wordWrap ? 'on' : 'off',
            automaticLayout: true,
            scrollBeyondLastLine: false,
            renderSideBySide: true,
          }}
        />
      ) : (
        <Editor
          path={fileUri(project.path, filePath)}
          theme={editorTheme}
          beforeMount={registerEditorThemes}
          language={language}
          value={content}
          onChange={(value) => {
            const next = value ?? '';
            contentRef.current = next;
            setContent(next);
          }}
          loading="Carregando arquivo…"
          options={{
            minimap: { enabled: preferences.minimap },
            fontSize: preferences.fontSize,
            fontFamily: preferences.fontFamily,
            lineHeight: preferences.lineHeight,
            tabSize: preferences.tabSize,
            insertSpaces: true,
            detectIndentation: false,
            autoIndent: 'full',
            formatOnPaste: true,
            formatOnType: true,
            fontLigatures: preferences.ligatures,
            lineNumbers: 'on',
            padding: { top: 10 },
            wordWrap: preferences.wordWrap ? 'on' : 'off',
            automaticLayout: true,
            scrollBeyondLastLine: false,
            guides: { indentation: true, bracketPairs: true, highlightActiveIndentation: true },
            bracketPairColorization: { enabled: true },
          }}
          onMount={onEditorMount}
        />
      )}
    </div>
  </section>;
}

function lspRequest(session: LspSession, method: string, params: Record<string, unknown>): Promise<LspMessage | null> {
  const id = session.nextRequestId++;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => { session.pending.delete(id); resolve(null); }, 8_000);
    session.pending.set(id, (message) => { window.clearTimeout(timer); resolve(message); });
    void sendLanguageServerMessage(session.sessionId, session.projectPath, { jsonrpc: '2.0', id, method, params }).catch(() => { window.clearTimeout(timer); session.pending.delete(id); resolve(null); });
  });
}

function toLspPosition(position: { lineNumber: number; column: number }): { line: number; character: number } {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

function toMonacoRange(monaco: Monaco, value: unknown): InstanceType<Monaco['Range']> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const range = value as LspRange;
  if (!range.start || !range.end) return undefined;
  return new monaco.Range(
    (range.start.line ?? 0) + 1,
    (range.start.character ?? 0) + 1,
    (range.end.line ?? range.start.line ?? 0) + 1,
    (range.end.character ?? (range.start.character ?? 0) + 1) + 1,
  );
}

function normalizeHoverContents(value: unknown): Array<{ value: string }> {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((item) => {
    if (typeof item === 'string') return [{ value: item }];
    if (!item || typeof item !== 'object') return [];
    const entry = item as { language?: unknown; value?: unknown; kind?: unknown; text?: unknown };
    const text = typeof entry.value === 'string' ? entry.value : typeof entry.text === 'string' ? entry.text : '';
    if (!text) return [];
    if (typeof entry.language === 'string') return [{ value: `\`\`\`${entry.language}\n${text}\n\`\`\`` }];
    if (entry.kind === 'markdown' || entry.kind === 'plaintext') return [{ value: text }];
    return [{ value: text }];
  });
}

function normalizeDefinitions(monaco: Monaco, value: unknown): Array<{ uri: ReturnType<Monaco['Uri']['parse']>; range: InstanceType<Monaco['Range']> }> {
  const locations = Array.isArray(value) ? value : value ? [value] : [];
  return locations.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const location = item as { uri?: unknown; targetUri?: unknown; range?: unknown; targetRange?: unknown };
    const uri = typeof location.uri === 'string' ? location.uri : typeof location.targetUri === 'string' ? location.targetUri : null;
    const range = toMonacoRange(monaco, location.range ?? location.targetRange);
    if (!uri || !range) return [];
    return [{ uri: monaco.Uri.parse(uri), range }];
  });
}

function normalizeWorkspaceEdit(monaco: Monaco, value: unknown, workspaceUri: string): { edits: Array<{ resource: ReturnType<Monaco['Uri']['parse']>; textEdit: { range: InstanceType<Monaco['Range']>; text: string }; versionId: number | undefined }> } {
  if (!value || typeof value !== 'object') return { edits: [] };
  const edit = value as { changes?: unknown; documentChanges?: unknown };
  const entries: Array<{ uri: string; edits: unknown[] }> = [];
  if (edit.changes && typeof edit.changes === 'object') {
    Object.entries(edit.changes as Record<string, unknown>).forEach(([uri, edits]) => {
      if (Array.isArray(edits)) entries.push({ uri, edits });
    });
  }
  if (Array.isArray(edit.documentChanges)) {
    edit.documentChanges.forEach((change) => {
      if (!change || typeof change !== 'object') return;
      const item = change as { textDocument?: { uri?: unknown }; edits?: unknown };
      const uri = item.textDocument?.uri;
      if (typeof uri === 'string' && Array.isArray(item.edits)) entries.push({ uri, edits: item.edits });
    });
  }
  const workspacePrefix = workspaceUri.replace(/\/$/, '');
  return { edits: entries.flatMap(({ uri, edits }) => {
    if (!uri.startsWith('file://') || !(uri === workspacePrefix || uri.startsWith(`${workspacePrefix}/`))) return [];
    return edits.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const textEdit = item as { range?: unknown; newText?: unknown; text?: unknown };
    const range = toMonacoRange(monaco, textEdit.range);
    const text = typeof textEdit.newText === 'string' ? textEdit.newText : typeof textEdit.text === 'string' ? textEdit.text : null;
    if (!range || text === null) return [];
    return [{ resource: monaco.Uri.parse(uri), textEdit: { range, text }, versionId: undefined }];
    });
  }) };
}

function fileUri(projectPath: string, relativePath = ''): string {
  const basePath = projectPath.startsWith('ssh://')
    ? (() => {
      const rest = projectPath.slice('ssh://'.length);
      const separator = rest.indexOf('/');
      return separator >= 0 ? rest.slice(separator) : '/';
    })()
    : projectPath;
  const normalizedBase = basePath.replaceAll('\\', '/').replace(/\/$/, '') || '/';
  const normalizedRelative = relativePath.replaceAll('\\', '/').replace(/^\/+/, '');
  const normalized = normalizedRelative
    ? `${normalizedBase === '/' ? '' : normalizedBase}/${normalizedRelative}`
    : normalizedBase;
  const absolutePath = normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized) ? normalized : `/${normalized}`;
  const uriPath = absolutePath.startsWith('/') ? absolutePath : `/${absolutePath}`;
  const segments = uriPath.split('/');
  return `file://${segments.map((segment, index) => index === 0 ? '' : encodeURIComponent(segment).replaceAll('%3A', ':')).join('/')}`;
}

function applyLspDiagnostics(params: Record<string, unknown> | undefined, editor: Parameters<OnMount>[0] | null, monaco: Monaco | null, expectedUri: string): void {
  const model = editor?.getModel();
  if (!model || !monaco || !Array.isArray(params?.diagnostics)) return;
  if (typeof params.uri === 'string' && params.uri !== expectedUri) return;
  const diagnostics = params.diagnostics.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  monaco.editor.setModelMarkers(model, 'cactos-lsp', diagnostics.map((diagnostic) => {
    const range = diagnostic.range && typeof diagnostic.range === 'object' ? diagnostic.range as { start?: { line?: number; character?: number }; end?: { line?: number; character?: number } } : {};
    return {
      startLineNumber: (range.start?.line ?? 0) + 1,
      startColumn: (range.start?.character ?? 0) + 1,
      endLineNumber: (range.end?.line ?? range.start?.line ?? 0) + 1,
      endColumn: (range.end?.character ?? (range.start?.character ?? 0) + 1) + 1,
      message: String(diagnostic.message ?? 'Diagnóstico LSP'),
      severity: diagnostic.severity === 1 ? monaco.MarkerSeverity.Error : diagnostic.severity === 2 ? monaco.MarkerSeverity.Warning : diagnostic.severity === 3 ? monaco.MarkerSeverity.Info : monaco.MarkerSeverity.Hint,
    };
  }));
}

function readEditorPreferences(): { fontFamily: string; fontSize: number; lineHeight: number; tabSize: number; wordWrap: boolean; ligatures: boolean; minimap: boolean; theme: EditorThemeChoice } {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Record<string, unknown>;
    const font = typeof preferences.editorFont === 'string' ? preferences.editorFont : 'Geist Mono';
    return {
      fontFamily: font === 'SF Mono' ? 'SFMono-Regular, Menlo, monospace' : font === 'JetBrains Mono' ? 'JetBrains Mono, monospace' : font === 'Menlo' ? 'Menlo, monospace' : 'Geist Mono, monospace',
      fontSize: typeof preferences.editorFontSize === 'number' ? preferences.editorFontSize : 13,
      lineHeight: editorLineHeightPx(typeof preferences.editorFontSize === 'number' ? preferences.editorFontSize : 13, preferences.editorLineHeight),
      tabSize: typeof preferences.tabSize === 'number' ? preferences.tabSize : 2,
      wordWrap: typeof preferences.wordWrap === 'boolean' ? preferences.wordWrap : true,
      ligatures: typeof preferences.ligatures === 'boolean' ? preferences.ligatures : true,
      minimap: typeof preferences.minimap === 'boolean' ? preferences.minimap : true,
      theme: normalizeEditorTheme(preferences.editorTheme),
    };
  } catch {
    return { fontFamily: 'Geist Mono, monospace', fontSize: 13, lineHeight: 20, tabSize: 2, wordWrap: true, ligatures: true, minimap: true, theme: 'auto' };
  }
}

/** Monaco recebe pixels. O valor persistido é um multiplicador entre 1 e 2. */
export function editorLineHeightPx(fontSize: number, ratio: unknown): number {
  const safe = typeof ratio === 'number' && Number.isFinite(ratio) ? Math.min(2, Math.max(1, ratio)) : 1.5;
  return Math.round(fontSize * safe);
}

function isImageFile(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(filePath);
}

function languageFromPath(filePath: string | null): string {
  const baseName = filePath?.split('/').pop()?.toLowerCase() ?? '';
  const extension = baseName.split('.').pop();
  const languages: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', jsonc: 'json', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
    md: 'markdown', markdown: 'markdown', py: 'python', pyi: 'python', rs: 'rust', sql: 'sql',
    yaml: 'yaml', yml: 'yaml', java: 'java', cs: 'csharp', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp',
    cxx: 'cpp', hpp: 'cpp', go: 'go', php: 'php', rb: 'ruby', rake: 'ruby', kt: 'kotlin', kts: 'kotlin',
    swift: 'swift', dart: 'dart', sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell',
    xml: 'xml', graphql: 'graphql', gql: 'graphql', vue: 'vue', svelte: 'svelte', lua: 'lua',
  };
  if (baseName === 'dockerfile' || baseName.startsWith('dockerfile.')) return 'dockerfile';
  return languages[extension ?? ''] ?? 'plaintext';
}

/** Formata o buffer automaticamente ao abrir código. Se um formato não for suportado ou o arquivo tiver sintaxe incompleta, mantém o conteúdo original. */
async function formatSourceForEditor(source: string, path: string, tabSize: number): Promise<string> {
  const language = languageFromPath(path);
  const configurations: Record<string, { parser: string; plugins: Array<() => Promise<import('prettier').Plugin>> }> = {
    typescript: { parser: 'typescript', plugins: [async () => (await import('prettier/plugins/typescript')) as unknown as import('prettier').Plugin] },
    javascript: { parser: 'babel', plugins: [async () => (await import('prettier/plugins/babel')) as unknown as import('prettier').Plugin, async () => (await import('prettier/plugins/estree')) as unknown as import('prettier').Plugin] },
    json: { parser: 'jsonc', plugins: [async () => (await import('prettier/plugins/babel')) as unknown as import('prettier').Plugin, async () => (await import('prettier/plugins/estree')) as unknown as import('prettier').Plugin] },
    html: { parser: 'html', plugins: [async () => (await import('prettier/plugins/html')) as unknown as import('prettier').Plugin] },
    css: { parser: 'css', plugins: [async () => (await import('prettier/plugins/postcss')) as unknown as import('prettier').Plugin] },
    scss: { parser: 'scss', plugins: [async () => (await import('prettier/plugins/postcss')) as unknown as import('prettier').Plugin] },
    less: { parser: 'less', plugins: [async () => (await import('prettier/plugins/postcss')) as unknown as import('prettier').Plugin] },
    markdown: { parser: 'markdown', plugins: [async () => (await import('prettier/plugins/markdown')) as unknown as import('prettier').Plugin] },
    yaml: { parser: 'yaml', plugins: [async () => (await import('prettier/plugins/yaml')) as unknown as import('prettier').Plugin] },
  };
  const config = configurations[language];
  if (!config || !source.trim()) return source;
  try {
    const [{ format }, ...plugins] = await Promise.all([import('prettier/standalone'), ...config.plugins.map((load) => load())]);
    return await format(source, { parser: config.parser, plugins, tabWidth: tabSize, useTabs: false, semi: true, singleQuote: true, trailingComma: 'all' });
  } catch {
    return source;
  }
}
