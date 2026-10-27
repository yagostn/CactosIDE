import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/platform', () => ({ isMac: true, modKey: '⌘', desktopOs: 'macos' }));
import { ChatComposer, type ComposerMedia, type ComposerVoice } from './ChatComposer';
import { TooltipProvider } from '../shared/Tooltip';

const voice = (extra: Partial<ComposerVoice> = {}): ComposerVoice => ({ state: 'idle', level: 0, seconds: 0, pushToTalk: false, onToggle: vi.fn(), onPressStart: vi.fn(), onPressEnd: vi.fn(), onCancel: vi.fn(), ...extra });
const media: ComposerMedia = { items: [], busy: false, notice: null, onRemove: vi.fn(), onOpen: vi.fn(), onDismissNotice: vi.fn(), onPasteFiles: vi.fn(), onDropPaths: vi.fn(), onUnsupported: vi.fn(), onPickImages: vi.fn(), onCapture: vi.fn() };
const setup = (v: ComposerVoice) => render(<TooltipProvider><ChatComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onAttach={vi.fn()} voice={v} media={media} running={false} canSend={false} disabledReason={null} enterSends attachments={[]} onRemoveAttachment={vi.fn()} agentPicker={null} modelPicker={null} /></TooltipProvider>);
const press = (box: HTMLElement, type: 'keyDown' | 'keyUp', init: Record<string, unknown>) => fireEvent[type](box, { code: 'KeyM', key: 'M', ...init });

describe('atalho para falar no chat', () => {
  beforeEach(() => localStorage.clear());

  it('o atalho padrão (⌘⇧M) alterna a gravação com o foco na caixa de mensagem; o botão mostra o atalho', () => {
    const v = voice();
    setup(v);
    expect(screen.getByRole('button', { name: /^Gravar mensagem de voz \(⌘ ⇧ M\)$/ })).toBeInTheDocument();
    const box = screen.getByLabelText('Mensagem');
    press(box, 'keyDown', { metaKey: true, shiftKey: true });
    expect(v.onToggle).toHaveBeenCalledTimes(1);
    press(box, 'keyDown', { metaKey: true });
    press(box, 'keyDown', { key: 'Enter', code: 'Enter' });
    expect(v.onToggle).toHaveBeenCalledTimes(1);
  });

  it('com "segurar para falar": ⌘⇧M pressionado começa e soltar a tecla transcreve', () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { pushToTalk: true } }));
    const v = voice({ pushToTalk: true });
    setup(v);
    const box = screen.getByLabelText('Mensagem');
    press(box, 'keyDown', { metaKey: true, shiftKey: true });
    press(box, 'keyDown', { metaKey: true, shiftKey: true, repeat: true });
    expect(v.onPressStart).toHaveBeenCalledTimes(1);
    press(box, 'keyUp', {});
    expect(v.onPressEnd).toHaveBeenCalledTimes(1);
  });

  it('atalho personalizado vale e o antigo deixa de valer; sem atalho o botão não anuncia nenhum', () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { shortcut: 'Alt+Space' } }));
    const v = voice();
    const { unmount } = setup(v);
    const box = screen.getByLabelText('Mensagem');
    press(box, 'keyDown', { metaKey: true, shiftKey: true });
    expect(v.onToggle).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { code: 'Space', key: ' ', altKey: true });
    expect(v.onToggle).toHaveBeenCalledTimes(1);
    unmount();
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { shortcut: '' } }));
    setup(voice());
    expect(screen.getByRole('button', { name: 'Gravar mensagem de voz' })).toBeInTheDocument();
  });

  it('microfone desligado em Configurações: o atalho não faz nada', () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { enabled: false } }));
    const v = voice();
    setup(v);
    press(screen.getByLabelText('Mensagem'), 'keyDown', { metaKey: true, shiftKey: true });
    expect(v.onToggle).not.toHaveBeenCalled();
  });
});
