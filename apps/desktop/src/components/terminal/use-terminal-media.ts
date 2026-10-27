import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { captureScreenshot, fileBytes, importMediaFile, pickImages, saveMediaBytes, validateImageFile } from '../../lib/media';
import { runtimeErrorMessage, writeTerminal } from '../../lib/runtime';
import { shortcutKeyCode, matchesShortcut } from '../../lib/shortcut';
import { quoteForShell, type ShellFlavor } from '../canvas/shell-command';
import { useMediaSettings } from '../chat/use-media-settings';
import { useVoiceMessage } from '../chat/use-voice-message';

type Options = {
  /** Sessão do PTY (ref: muda quando o terminal reconecta). */
  sessionRef: MutableRefObject<string | null>;
  projectPath: string | null;
  /** Terminais SSH não enxergam arquivos do computador local. */
  remote: boolean;
  flavor: ShellFlavor;
};

/** Texto da fala vai ao terminal como digitação: sem quebras de linha e sem controle, para nunca executar nada sozinho. */
export const sanitizeSpoken = (text: string): string =>
  [...text].map((character) => { const code = character.codePointAt(0) ?? 0; return code < 0x20 || code === 0x7f ? ' ' : character; }).join('').replace(/\s+/g, ' ').trim();

/** Caminho como o shell/agente o lê: puro quando seguro, entre aspas quando tem espaço ou símbolos. */
export const pathToken = (path: string, flavor: ShellFlavor): string => (/^[\w@%+=:,./\\-]+$/.test(path) && !path.includes('\\') ? path : quoteForShell(path, flavor));

/**
 * Voz e imagens no terminal (shell ou agente CLI): a fala é transcrita e DIGITADA no terminal (nunca com Enter: você
 * revisa e aperta Enter); imagens são salvas na pasta de mídia e o CAMINHO é digitado, que é como os agentes de terminal
 * as recebem. Nada é enviado sozinho.
 */
export function useTerminalMedia({ sessionRef, projectPath, remote, flavor }: Options) {
  const settings = useMediaSettings();
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const setError = useCallback((text: string) => setMessage(text ? { kind: 'error', text } : null), []);
  const voice = useVoiceMessage({ prompt: draft, setPrompt: setDraft, setError, projectPath });
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const type = useCallback((text: string): boolean => {
    const session = sessionRef.current;
    if (!session) { setError('O terminal não está ativo: reinicie a sessão para usar voz e imagens.'); return false; }
    void writeTerminal(session, text).catch((caught) => setError(runtimeErrorMessage(caught, 'Não foi possível escrever no terminal.')));
    return true;
  }, [sessionRef, setError]);

  // Fim da gravação/transcrição → o texto é digitado no terminal.
  const previous = useRef(voice.state);
  useEffect(() => {
    const was = previous.current;
    previous.current = voice.state;
    if (voice.state !== 'idle' || was === 'idle') return;
    const spoken = sanitizeSpoken(draftRef.current);
    setDraft('');
    if (spoken) type(`${spoken} `);
  }, [voice.state, type]);

  const typePaths = useCallback((paths: string[]) => {
    if (paths.length) type(`${paths.map((path) => pathToken(path, flavor)).join(' ')} `);
  }, [type, flavor]);

  const guard = useCallback(async (job: () => Promise<void>) => {
    if (remote) return setError('Imagens do computador local não chegam a um terminal SSH. Use o chat ou envie o arquivo ao servidor.');
    setBusy(true);
    setMessage(null);
    try { await job(); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível anexar a imagem.')); } finally { setBusy(false); }
  }, [remote, setError]);

  const target = { projectPath, settings };

  const addFiles = useCallback((files: File[]) => guard(async () => {
    const saved: string[] = [];
    for (const file of files.slice(0, 10)) {
      const check = await validateImageFile(file, settings);
      if (!check.ok) throw new Error(check.reason);
      saved.push((await saveMediaBytes(await fileBytes(file), file.name.replace(/\.[^.]+$/, '') || 'imagem', target)).path);
    }
    typePaths(saved);
    setMessage({ kind: 'info', text: `${saved.length} imagem(ns) salva(s): o caminho foi digitado no terminal.` });
  }), [guard, settings, projectPath, typePaths]);

  const pick = useCallback(() => guard(async () => {
    const paths = await pickImages();
    if (!paths.length) return;
    const saved: string[] = [];
    for (const path of paths.slice(0, 10)) saved.push((await importMediaFile(path, target)).path);
    typePaths(saved);
    setMessage({ kind: 'info', text: `${saved.length} imagem(ns) copiada(s): o caminho foi digitado no terminal.` });
  }), [guard, settings, projectPath, typePaths]);

  const capture = useCallback(() => guard(async () => {
    const result = await captureScreenshot(settings.screenshots.defaultMode, target);
    if (result.file) { typePaths([result.file.path]); setMessage({ kind: 'info', text: 'Captura salva: o caminho foi digitado no terminal.' }); }
    else if (result.clipboard) setMessage({ kind: 'info', text: 'A ferramenta de recorte do sistema foi aberta. Cole a imagem aqui (Cmd/Ctrl+V) depois de selecionar.' });
  }), [guard, settings, projectPath, typePaths]);

  /** Colar: se a área de transferência tiver imagem, salva e digita o caminho; devolve false para o texto seguir o fluxo normal. */
  const pasteImage = useCallback(async (): Promise<boolean> => {
    try {
      const items = await navigator.clipboard?.read?.();
      for (const item of items ?? []) {
        const mime = item.types.find((kind) => kind.startsWith('image/'));
        if (!mime) continue;
        const blob = await item.getType(mime);
        await addFiles([new File([blob], `colada.${mime.split('/')[1] ?? 'png'}`, { type: mime })]);
        return true;
      }
    } catch { /* sem permissão ou sem imagem: cai no colar de texto */ }
    return false;
  }, [addFiles]);

  const cancel = useCallback(() => { setDraft(''); voice.cancel(); }, [voice]);

  /** Atalho global do terminal (keydown e keyup). Devolve true quando consumiu o evento. */
  const onKey = useCallback((event: KeyboardEvent): boolean => {
    const { shortcut, enabled, pushToTalk } = { shortcut: settings.voice.shortcut, enabled: settings.voice.enabled, pushToTalk: settings.voice.pushToTalk };
    if (!enabled || !shortcut) return false;
    if (event.type === 'keyup') {
      if (!pushToTalk || event.code !== shortcutKeyCode(shortcut)) return false;
      voice.pressEnd();
      return true;
    }
    if (event.type !== 'keydown' || !matchesShortcut(event, shortcut)) return false;
    event.preventDefault();
    if (event.repeat) return true;
    if (pushToTalk) voice.pressStart(); else voice.toggle();
    return true;
  }, [settings.voice.shortcut, settings.voice.enabled, settings.voice.pushToTalk, voice]);

  return { voice, message, busy, dismiss: () => setMessage(null), pick, capture, addFiles, pasteImage, cancel, onKey, remote, voiceEnabled: settings.voice.enabled, shortcut: settings.voice.shortcut, pushToTalk: settings.voice.pushToTalk };
}

export type TerminalMedia = ReturnType<typeof useTerminalMedia>;
