import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { runtimeErrorMessage } from '../../lib/runtime';
import { agentDisplayName } from '../../lib/agent-meta';
import type { MemoryEntry, OrchAgent } from '../../lib/orchestrator';
import { useTenancyStore } from '../../stores/tenancy-store';
import { Button } from '../ui/Button';
import { Checkbox, Switch } from '../ui/Controls';
import { Input, Textarea } from '../ui/Inputs';

type Profile = {
  allowedAgents: string[];
  maxConcurrency: number | null;
  requireApprovalForSensitive: boolean;
  restrictedDirs: string[];
};
const ROLE_RANK: Record<string, number> = { VIEWER: 0, DEVELOPER: 1, ADMIN: 2, OWNER: 3 };

/** Perfil de orquestração e contexto compartilhado do Workspace ativo (dados reais; o backend recusa papel insuficiente). */
export function WorkspaceSettings({ agents }: { agents: OrchAgent[] }) {
  const tenant = useTenancyStore((s) => s.active);
  const revision = useTenancyStore((s) => s.revision);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [dirs, setDirs] = useState('');
  const [memory, setMemory] = useState<MemoryEntry[]>([]);
  const [draft, setDraft] = useState({ title: '', content: '' });
  const [message, setMessage] = useState('');
  const canEdit = tenant
    ? (ROLE_RANK[tenant.role] ?? 0) >= (tenant.kind === 'organization' ? 2 : 1)
    : false;

  const load = useCallback(async () => {
    if (!tenant) return;
    try {
      const [p, m] = await Promise.all([
        invoke<Profile>('profile_get', { tenantId: tenant.id }),
        invoke<MemoryEntry[]>('workspace_memory_list', { tenantId: tenant.id }),
      ]);
      setProfile(p);
      setDirs(p.restrictedDirs.join('\n'));
      setMemory(m);
      setMessage('');
    } catch (caught) {
      setMessage(runtimeErrorMessage(caught, 'Não foi possível carregar o Workspace.'));
    }
  }, [tenant]);
  useEffect(() => {
    void load();
  }, [load, revision]);
  if (!tenant || !profile)
    return message ? (
      <p role="alert" className="cx-form-error">
        {message}
      </p>
    ) : null;

  const act = async (job: () => Promise<unknown>, ok: string) => {
    try {
      await job();
      setMessage(ok);
      await load();
    } catch (caught) {
      setMessage(runtimeErrorMessage(caught, 'A operação falhou.'));
    }
  };
  const saveProfile = (next: Profile) =>
    act(() => invoke('profile_set', { tenantId: tenant.id, profile: next }), 'Perfil salvo.');
  const usable = agents.filter((a) => a.installed && a.orchestrable);
  const toggleAgent = (id: string, on: boolean) => {
    const base = profile.allowedAgents.length ? profile.allowedAgents : usable.map((a) => a.id);
    const next = on ? [...new Set([...base, id])] : base.filter((x) => x !== id);
    void saveProfile({ ...profile, allowedAgents: next.length === usable.length ? [] : next });
  };

  return (
    <>
      <fieldset
        className="orch-section"
        aria-label={`Perfil de orquestração do Workspace ${tenant.name}`}
      >
        <legend>Perfil de orquestração — {tenant.name}</legend>
        <p className="ag-muted">
          Em organizações, a política da organização é um piso: este perfil só pode restringir mais.{' '}
          {canEdit ? '' : `Seu papel (${tenant.role}) só permite leitura.`}
        </p>
        <strong>Agentes permitidos</strong>
        {usable.map((a) => (
          <Checkbox
            key={a.id}
            disabled={!canEdit}
            checked={profile.allowedAgents.length === 0 || profile.allowedAgents.includes(a.id)}
            onChange={(on) => toggleAgent(a.id, on)}
          >
            {agentDisplayName(a.id)}
          </Checkbox>
        ))}
        <label>
          Concorrência máxima
          <Input
            type="number"
            min={1}
            max={16}
            aria-label="Concorrência máxima do Workspace"
            disabled={!canEdit}
            value={profile.maxConcurrency ?? ''}
            placeholder="sem teto"
            onChange={(e) =>
              setProfile({
                ...profile,
                maxConcurrency: e.target.value ? Number(e.target.value) : null,
              })
            }
            onBlur={() => void saveProfile(profile)}
          />
        </label>
        <label className="ck-switch">
          <Switch
            checked={profile.requireApprovalForSensitive}
            disabled={!canEdit}
            onChange={(on) => void saveProfile({ ...profile, requireApprovalForSensitive: on })}
            label="Aprovação para ações sensíveis"
          />{' '}
          <span>Exigir aprovação para ações sensíveis (deploy, exclusão, escrita)</span>
        </label>
        <label>
          Diretórios restritos (um por linha)
          <Textarea
            aria-label="Diretórios restritos"
            rows={3}
            disabled={!canEdit}
            value={dirs}
            onChange={(e) => setDirs(e.target.value)}
            onBlur={() =>
              void saveProfile({
                ...profile,
                restrictedDirs: dirs
                  .split('\n')
                  .map((d) => d.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
      </fieldset>
      <fieldset
        className="orch-section"
        aria-label={`Contexto compartilhado do Workspace ${tenant.name}`}
      >
        <legend>Contexto do Workspace — {tenant.name}</legend>
        <p className="ag-muted">
          Convenções e decisões enviadas aos agentes de todos os projetos deste Workspace. Só este
          Workspace as enxerga.
        </p>
        <ul className="fb-list">
          {memory.length === 0 && <li className="ag-muted">Nenhuma entrada.</li>}
          {memory.map((m) => (
            <li key={m.id}>
              <div>
                <strong>{m.title}</strong>{' '}
                <span className="ag-muted">
                  v{m.version} · {m.author} · {new Date(m.createdAt).toLocaleString('pt-BR')}
                </span>
                <div>{m.content}</div>
              </div>
              {canEdit && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void act(
                      () => invoke('workspace_memory_archive', { tenantId: tenant.id, key: m.key }),
                      'Entrada arquivada.',
                    )
                  }
                >
                  Arquivar
                </Button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="fb-import">
            <Input
              aria-label="Título do contexto"
              placeholder="Título"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
            <Textarea
              aria-label="Conteúdo do contexto"
              rows={3}
              placeholder="Convenção ou decisão"
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
            />
            <Button
              disabled={!draft.title.trim() || !draft.content.trim()}
              onClick={() =>
                void act(
                  () =>
                    invoke('workspace_memory_save', {
                      tenantId: tenant.id,
                      input: {
                        kind: 'convention',
                        title: draft.title,
                        content: draft.content,
                        tags: [],
                      },
                    }),
                  'Contexto salvo.',
                ).then(() => setDraft({ title: '', content: '' }))
              }
            >
              Salvar contexto
            </Button>
          </div>
        )}
      </fieldset>
      {message && (
        <p className="ag-muted" role="status">
          {message}
        </p>
      )}
    </>
  );
}
