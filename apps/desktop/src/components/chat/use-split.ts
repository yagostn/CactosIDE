import { useCallback, useRef, useState } from 'react';
import { askConfirm } from '../shared/dialogs';

/** Estado do painel dividido. Todo caminho de fechamento (X, barra e ⌘D) passa pela mesma confirmação. */
export function useSplit() {
  const [split, setSplit] = useState(false);
  const dirty = useRef(false);
  const setDirty = useCallback((value: boolean) => { dirty.current = value; }, []);
  const toggle = useCallback(async () => {
    if (dirty.current && !(await askConfirm({ title: 'Fechar sem salvar?', description: 'O arquivo aberto no painel ao lado tem alterações não salvas.', confirmLabel: 'Descartar', destructive: true }))) return;
    dirty.current = false;
    setSplit((value) => !value);
  }, []);
  return { split, toggle, setDirty };
}
