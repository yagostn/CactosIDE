import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), tauri: { value: true } }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('./runtime', () => ({ get isTauriRuntime() { return mocks.tauri.value; } }));

import { CHECKPOINT_SETTINGS_KEY, autoCheckpoint, autoCheckpointNotice, checkpointCreate, checkpointRestore, readCheckpointSettings, writeCheckpointSettings, type Checkpoint } from './checkpoints';

const cp = (label = 'Antes de Claude Code'): Checkpoint => ({ id: '20261027T100000-abc123', label, reason: 'r', createdAt: '2026-10-27T10:00:00Z', agentId: 'claude', taskId: null, commit: 'deadbeef', baseCommit: null, excluded: [], auto: true });

describe('checkpoints no front-end', () => {
  beforeEach(() => { localStorage.clear(); mocks.invoke.mockReset(); mocks.tauri.value = true; });
  afterEach(() => vi.useRealTimers());

  it('configuração: padrão ligado com 30 a manter; valores inválidos voltam ao padrão e limites são respeitados', () => {
    expect(readCheckpointSettings()).toEqual({ auto: true, keep: 30 });
    localStorage.setItem(CHECKPOINT_SETTINGS_KEY, JSON.stringify({ auto: 'sim', keep: 'muitos' }));
    expect(readCheckpointSettings()).toEqual({ auto: true, keep: 30 });
    localStorage.setItem(CHECKPOINT_SETTINGS_KEY, '{quebrado');
    expect(readCheckpointSettings()).toEqual({ auto: true, keep: 30 });
    writeCheckpointSettings({ auto: false, keep: 99999 });
    expect(readCheckpointSettings()).toEqual({ auto: false, keep: 500 });
    writeCheckpointSettings({ auto: true, keep: 0 });
    expect(readCheckpointSettings().keep).toBe(1);
  });

  it('chama o backend com os nomes certos dos parâmetros', async () => {
    mocks.invoke.mockResolvedValue({ checkpoint: cp(), deduplicated: false });
    await checkpointCreate('/work/app', 'Meu ponto', 'teste', { agentId: 'codex', taskId: 't-1', auto: true });
    expect(mocks.invoke).toHaveBeenLastCalledWith('checkpoint_create', { projectPath: '/work/app', label: 'Meu ponto', reason: 'teste', agentId: 'codex', taskId: 't-1', auto: true });
    await checkpointCreate('/work/app', 'x', 'y');
    expect(mocks.invoke).toHaveBeenLastCalledWith('checkpoint_create', { projectPath: '/work/app', label: 'x', reason: 'y', agentId: null, taskId: null, auto: false });
    await checkpointRestore('/work/app', 'id', ['a.txt'], true);
    expect(mocks.invoke).toHaveBeenLastCalledWith('checkpoint_restore', { projectPath: '/work/app', id: 'id', paths: ['a.txt'], removeNew: true });
  });

  it('automático cria o checkpoint com o nome do agente e poda o excedente em segundo plano', async () => {
    mocks.invoke.mockImplementation(async (command: string) => (command === 'checkpoint_create' ? { checkpoint: cp(), deduplicated: false } : 3));
    const result = await autoCheckpoint('/work/app', 'Claude Code', 'claude');
    expect(result).toEqual({ created: true, checkpoint: cp(), warning: null });
    expect(mocks.invoke).toHaveBeenCalledWith('checkpoint_create', expect.objectContaining({ label: 'Antes de Claude Code', agentId: 'claude', auto: true }));
    expect(mocks.invoke).toHaveBeenCalledWith('checkpoint_prune', { projectPath: '/work/app', keep: 30 });
    expect(autoCheckpointNotice(result)).toContain('Checkpoint criado antes da sessão: “Antes de Claude Code”');
  });

  it('nada mudou desde o último: não diz que criou', async () => {
    mocks.invoke.mockImplementation(async (command: string) => (command === 'checkpoint_create' ? { checkpoint: cp(), deduplicated: true } : 0));
    const result = await autoCheckpoint('/work/app', 'Codex', 'codex');
    expect(result.created).toBe(false);
    expect(autoCheckpointNotice(result)).toBeNull();
  });

  it('desligado, sem projeto, projeto SSH ou fora do desktop: não faz nada e não avisa', async () => {
    const none = { created: false, checkpoint: null, warning: null };
    writeCheckpointSettings({ auto: false, keep: 30 });
    expect(await autoCheckpoint('/work/app', 'X', 'x')).toEqual(none);
    writeCheckpointSettings({ auto: true, keep: 30 });
    expect(await autoCheckpoint(null, 'X', 'x')).toEqual(none);
    expect(await autoCheckpoint('ssh://vps/app', 'X', 'x')).toEqual(none);
    mocks.tauri.value = false;
    expect(await autoCheckpoint('/work/app', 'X', 'x')).toEqual(none);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('projeto sem Git é normal (silencioso); outros erros viram aviso — nunca lançam', async () => {
    mocks.invoke.mockRejectedValueOnce('erro de Git: checkpoints exigem um repositório Git: rode `git init` neste projeto');
    expect(await autoCheckpoint('/work/app', 'X', 'x')).toEqual({ created: false, checkpoint: null, warning: null });
    mocks.invoke.mockRejectedValueOnce(new Error('disco cheio'));
    const failed = await autoCheckpoint('/work/app', 'X', 'x');
    expect(failed.warning).toBe('Não foi possível criar o checkpoint automático: disco cheio');
    expect(autoCheckpointNotice(failed)).toBe(failed.warning);
  });

  it('não espera para sempre: passados 10 s o agente segue com um aviso', async () => {
    vi.useFakeTimers();
    mocks.invoke.mockReturnValue(new Promise(() => undefined));
    const pending = autoCheckpoint('/work/app', 'X', 'x');
    await vi.advanceTimersByTimeAsync(10_500);
    expect((await pending).warning).toContain('tempo esgotado');
  });

  it('fora do desktop os comandos recusam com mensagem clara', async () => {
    mocks.tauri.value = false;
    await expect(checkpointCreate('/p', 'a', 'b')).rejects.toThrow(/janela desktop/);
  });
});
