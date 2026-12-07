import { WebglAddon } from '@xterm/addon-webgl';
import type { Terminal } from '@xterm/xterm';

/**
 * O renderizador padrão (DOM) ignora `customGlyphs`: blocos e linhas das CLIs saem com frestas quando o
 * espaçamento entre linhas é maior que 1. O WebGL desenha esses caracteres ocupando a célula inteira.
 * Sem WebGL, ou se o contexto for perdido, o terminal segue no DOM.
 */
export function enableGpuRenderer(terminal: Terminal): void {
  try {
    const addon = new WebglAddon();
    addon.onContextLoss(() => addon.dispose());
    terminal.loadAddon(addon);
  } catch {
    /* WebGL indisponível */
  }
}
