import type { PanelKind } from '@cactos-ide/shared-types';
import type { TemplatePreset } from '../../HomeView';
import { PANEL_META, organizePanels } from './canvas-model';

export type TemplateNode = { id: string; kind: PanelKind; title: string; x: number; y: number; width: number; height: number; data: Record<string, unknown> };
export type Template = { nodes: TemplateNode[]; edges: Array<{ source: string; target: string }> };

const KINDS: Record<TemplatePreset, PanelKind[]> = {
  empty: [],
  fullstack: ['note', 'agent', 'terminal', 'git'],
  review: ['note', 'agent', 'git'],
  bugfix: ['note', 'agent', 'terminal'],
  tests: ['note', 'agent', 'terminal'],
  deploy: ['note', 'terminal', 'git'],
  multiagent: ['note', 'agent', 'agent', 'terminal'],
  workspace_complete: ['note', 'agent', 'terminal', 'git', 'browser', 'tasks'],
};

/**
 * Modelos de canvas. Criam só a ESTRUTURA: agentes sem CLI escolhida e terminais parados — nada é iniciado,
 * nenhum agente é inventado como instalado e conexões entre painéis são apenas visuais.
 */
export function buildTemplate(preset: TemplatePreset, projectName: string, projectPath: string, makeId: () => string = () => `panel-${crypto.randomUUID()}`): Template {
  const kinds = KINDS[preset];
  const base = kinds.map((kind, index) => ({ id: makeId(), kind, index }));
  const rects = base.map(({ id, kind }) => ({ id, x: 0, y: 0, width: PANEL_META[kind].width, height: PANEL_META[kind].height }));
  const positions = organizePanels(rects, 1400);
  const nodes = base.map(({ id, kind, index }): TemplateNode => ({
    id,
    kind,
    title: kind === 'note' && index === 0 ? projectName : PANEL_META[kind].label,
    x: positions.get(id)?.x ?? 0,
    y: positions.get(id)?.y ?? 0,
    width: PANEL_META[kind].width,
    height: PANEL_META[kind].height,
    data: kind === 'note' && index === 0 ? { text: `Projeto: ${projectName}\n${projectPath}\n` } : {},
  }));
  return { nodes, edges: nodes.slice(1).map((node, index) => ({ source: nodes[index].id, target: node.id })) };
}
