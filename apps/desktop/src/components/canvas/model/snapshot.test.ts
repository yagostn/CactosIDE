import { describe, expect, it } from 'vitest';
import type { WorkspacePanel } from '@cactos-ide/shared-types';
import { diffSnapshots, isEmptyDiff, nodeToSnapshot, panelToNode, sanitizeData, snapshotOf } from './snapshot';

const panel = (over: Partial<WorkspacePanel> = {}): WorkspacePanel => ({ id: 'p1', workspaceId: 'w', kind: 'note', title: 'Notas', x: 10, y: 20, width: 460, height: 360, data: { texto: 'oi' }, ...over });

describe('conversão painel ↔ nó', () => {
  it('ida e volta preserva posição, tamanho, título e conteúdo', () => {
    const node = panelToNode(panel());
    expect(node).toMatchObject({ id: 'p1', type: 'canvas', position: { x: 10, y: 20 }, width: 460, height: 360 });
    expect(nodeToSnapshot(node)).toEqual({ id: 'p1', kind: 'note', title: 'Notas', x: 10, y: 20, width: 460, height: 360, data: { texto: 'oi' } });
  });

  it('migra dados inválidos: tipo desconhecido vira nota, tamanho abaixo do mínimo sobe, NaN vira padrão', () => {
    const node = panelToNode(panel({ kind: 'legado' as never, width: 5, height: Number.NaN, x: Number.NaN }));
    expect(node.data.kind).toBe('note');
    expect(node.width).toBe(280);
    expect(node.height).toBe(360);
    expect(node.position.x).toBe(0);
  });

  it('nunca persiste funções nem estado de execução (PTY, PID, webview, segredos de runtime)', () => {
    const data = sanitizeData({ onDelete: () => undefined, sessionId: 's', pid: 1, running: true, webviewLabel: 'w', cwd: '/p', nome: 'x' });
    expect(data).toEqual({ cwd: '/p', nome: 'x' });
  });

  it('guarda a ordem de empilhamento em data.z e a restaura como zIndex', () => {
    const node = panelToNode(panel({ data: { z: 7 } }));
    expect(node.zIndex).toBe(7);
    expect(nodeToSnapshot(node).data).toEqual({ z: 7 });
  });
});

describe('migração de agentes antigos', () => {
  it('troca o provedor legado pelo id do adapter e preserva o resto', () => {
    expect(panelToNode(panel({ kind: 'agent', data: { provider: 'anthropic' } })).data.provider).toBe('claude');
    expect(panelToNode(panel({ kind: 'agent', data: { provider: 'google' } })).data.provider).toBe('gemini');
    expect(panelToNode(panel({ kind: 'agent', data: { provider: 'codex' } })).data.provider).toBe('codex');
    expect(panelToNode(panel({ kind: 'note', data: { provider: 'anthropic' } })).data.provider).toBe('anthropic');
  });
});

describe('diferença entre instantâneos', () => {
  const nodeA = panelToNode(panel());
  const nodeB = panelToNode(panel({ id: 'p2', title: 'B' }));

  it('detecta criação, remoção, movimento e conexões', () => {
    const before = snapshotOf([nodeA], []);
    const moved = { ...nodeA, position: { x: 99, y: 20 } };
    const after = snapshotOf([moved, nodeB], [{ id: 'e1', source: 'p1', target: 'p2', label: 'liga' } as never]);
    const diff = diffSnapshots(before, after);
    expect(diff.upsertPanels.map((item) => item.id).sort()).toEqual(['p1', 'p2']);
    expect(diff.upsertEdges).toHaveLength(1);
    expect(diff.removePanelIds).toEqual([]);
    const undo = diffSnapshots(after, before);
    expect(undo.removePanelIds).toEqual(['p2']);
    expect(undo.removeEdgeIds).toEqual(['e1']);
    expect(undo.upsertPanels.map((item) => item.id)).toEqual(['p1']);
  });

  it('estados iguais não geram escrita', () => {
    const snapshot = snapshotOf([nodeA, nodeB], []);
    expect(isEmptyDiff(diffSnapshots(snapshot, snapshotOf([nodeB, nodeA], [])))).toBe(true);
  });
});
