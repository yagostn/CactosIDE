import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

let runtime: typeof import('./runtime');

describe('contrato de detecção do ambiente Rust → frontend', () => {
  beforeAll(async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    runtime = await import('./runtime');
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normaliza capabilitiesJson do DTO SQLx para capabilities tipadas em ferramentas e stacks', async () => {
    const item = {
      id: 'git',
      environmentKey: 'local:/tmp/cactos-qa/project',
      projectPath: '/tmp/cactos-qa/project',
      category: 'tooling',
      name: 'Git',
      executable: 'git',
      path: '/usr/bin/git',
      version: 'git version 2.50.0',
      source: 'PATH',
      status: 'detected',
      compatibility: 'supported',
      capabilitiesJson: '["version","source-control"]',
      metadataJson: '{}',
      detectedAt: '2026-10-26T00:00:00Z',
      updatedAt: '2026-10-26T00:00:00Z',
    };
    const stack = {
      ...item,
      id: 'react',
      category: 'framework',
      name: 'React',
      capabilitiesJson: '["manifest-detected"]',
    };
    mocks.invoke.mockResolvedValue({
      environmentKey: item.environmentKey,
      projectPath: item.projectPath,
      os: 'macos',
      architecture: 'aarch64',
      shell: '/bin/zsh',
      shells: ['/bin/zsh'],
      items: [item],
      stacks: [stack],
      tasks: [],
      languages: [],
      detectedAt: '2026-10-26T00:00:00Z',
    });

    const snapshot = await runtime.detectEnvironment(item.projectPath);

    expect(snapshot.items[0].capabilities).toEqual(['version', 'source-control']);
    expect(snapshot.stacks[0].capabilities).toEqual(['manifest-detected']);
    expect(mocks.invoke).toHaveBeenCalledWith('detect_environment', {
      projectPath: item.projectPath,
    });
  });

  it('mantém erros serializados pelo comando Tauri legíveis no painel', () => {
    expect(runtime.runtimeErrorMessage('environment_scan_failed', 'erro genérico')).toBe(
      'environment_scan_failed',
    );
  });
});
