import { useStartupStore } from '../startup-store';

export const VSCODE_IMPORT_LABEL = 'Importação do VS Code';

/** Pendências locais que podem ser retomadas na tela inicial. */
export function usePendingSetup(): string[] {
  const vscodeImport = useStartupStore((state) => state.onboarding.choices.vscodeImport);
  return vscodeImport ? [VSCODE_IMPORT_LABEL] : [];
}
