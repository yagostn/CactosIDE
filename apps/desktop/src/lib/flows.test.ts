import { describe, expect, it } from 'vitest';
import { newNodeId, validateFlow, type FlowDef, type FlowNode } from './flows';

const n = (id: string, kind: FlowNode['kind'], extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  kind,
  title: `Nó ${id}`,
  prompt: ['planner', 'agent', 'validation'].includes(kind) ? 'faça' : '',
  x: 0,
  y: 0,
  ...extra,
});

describe('validateFlow', () => {
  it('aceita um fluxo simples e recusa vazio', () => {
    expect(
      validateFlow({ nodes: [n('a', 'agent'), n('r', 'result')], edges: [{ from: 'a', to: 'r' }] }),
    ).toBeNull();
    expect(validateFlow({ nodes: [], edges: [] })).toMatch(/ao menos um nó/);
  });
  it('recusa ciclo, ramo ausente, prompt/comando vazios e entrada ausente', () => {
    expect(
      validateFlow({
        nodes: [n('a', 'agent'), n('b', 'agent')],
        edges: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      }),
    ).toMatch(/ciclo/);
    expect(
      validateFlow({
        nodes: [n('a', 'agent'), n('c', 'condition'), n('r', 'result')],
        edges: [
          { from: 'a', to: 'c' },
          { from: 'c', to: 'r' },
        ],
      }),
    ).toMatch(/ramo/);
    expect(validateFlow({ nodes: [n('a', 'agent', { prompt: ' ' })], edges: [] })).toMatch(
      /prompt/,
    );
    expect(validateFlow({ nodes: [n('v', 'validation', { command: '' })], edges: [] })).toMatch(
      /comando/,
    );
    expect(validateFlow({ nodes: [n('r', 'result')], edges: [] })).toMatch(/entrada/);
  });
  it('integração exige aprovação em algum ancestral', () => {
    const base: FlowDef = {
      nodes: [n('a', 'agent'), n('m', 'integration')],
      edges: [{ from: 'a', to: 'm' }],
    };
    expect(validateFlow(base)).toMatch(/aprovação/);
    expect(
      validateFlow({
        nodes: [n('a', 'agent'), n('p', 'approval'), n('m', 'integration')],
        edges: [
          { from: 'a', to: 'p' },
          { from: 'p', to: 'm' },
        ],
      }),
    ).toBeNull();
  });
  it('gera ids únicos para novos nós', () => {
    const def: FlowDef = { nodes: [n('agent-2', 'agent')], edges: [] };
    expect(newNodeId(def, 'agent')).toBe('agent-3');
  });
});
