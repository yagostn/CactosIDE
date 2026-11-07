import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ExternalLink,
  Github,
  ListFilter,
  RefreshCw,
  Send,
  Trello,
  FileText,
  AlertTriangle,
  CircleDot,
} from 'lucide-react';
import type { ExternalTask, Project, Workspace } from '@cactos-ide/shared-types';
import {
  disconnectTaskConnection,
  githubProjectTaskAction,
  githubTaskAction,
  isTauriRuntime,
  listExternalTasks,
  listTaskConnections,
  runtimeErrorMessage,
  syncGithubIssues,
  syncGithubProjects,
  upsertExternalTasks,
  type TaskConnection,
} from '../lib/runtime';
import { cactosAuthConfigured } from '../lib/auth-client';
import {
  connectTaskHubProvider,
  disconnectTaskHubConnection,
  listTaskHubConnections,
  listTaskHubProviders,
  listJiraTransitions,
  syncRemoteTaskHub,
  taskHubAction,
  waitForTaskHubFlow,
  type TaskHubConnection,
  type TaskHubContainer,
  type TaskHubProviderInfo,
} from '../lib/taskhub-client';
import { TasksPane } from './TasksPane';
import { Button } from './ui/Button';
import { askConfirm, askText } from './shared/dialogs';
import { SegmentedControl } from './ui/Controls';
import { SearchInput } from './ui/Inputs';
import { setExternalTaskDragPayload } from '../lib/taskhub-dnd';

type TaskHubPaneProps = { project: Project | null; workspace: Workspace | null };
type TaskHubView = 'list' | 'kanban' | 'mine';

const PROVIDERS = [
  {
    id: 'github',
    label: 'GitHub Issues / Projects',
    icon: Github,
    note: 'CLI local ou OAuth oficial; tokens não são lidos nem exibidos pela Cactos.',
  },
  {
    id: 'trello',
    label: 'Trello',
    icon: Trello,
    note: 'OAuth oficial pendente de configuração do app no backend.',
  },
  {
    id: 'notion',
    label: 'Notion',
    icon: FileText,
    note: 'Integração oficial pendente de configuração no backend.',
  },
  {
    id: 'linear',
    label: 'Linear (plano Free)',
    icon: CircleDot,
    note: 'API oficial disponível no Free; limite do plano: 250 issues e 2 times.',
  },
  {
    id: 'jira',
    label: 'Jira Cloud (leitura)',
    icon: CircleDot,
    note: 'API oficial de leitura; requer configuração do app OAuth compartilhado pela Cactos no backend.',
  },
] as const;

function statusLabel(status: ExternalTask['status']): string {
  return {
    open: 'Aberta',
    in_progress: 'Em andamento',
    blocked: 'Bloqueada',
    done: 'Concluída',
    closed: 'Fechada',
    unknown: 'Sem status',
  }[status];
}

export function TaskHubPane({ project, workspace }: TaskHubPaneProps) {
  const [tasks, setTasks] = useState<ExternalTask[]>([]);
  const [connections, setConnections] = useState<TaskConnection[]>([]);
  const [remoteConnections, setRemoteConnections] = useState<TaskHubConnection[]>([]);
  const [providerInfos, setProviderInfos] = useState<TaskHubProviderInfo[]>([]);
  const [remoteContainers, setRemoteContainers] = useState<TaskHubContainer[]>([]);
  const [selectedContainer, setSelectedContainer] = useState('');
  const [selectedContainerProvider, setSelectedContainerProvider] = useState<
    'github' | 'trello' | 'notion' | 'linear' | 'jira' | null
  >(null);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState<'all' | ExternalTask['provider']>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [view, setView] = useState<TaskHubView>('list');
  const [autoSync, setAutoSync] = useState(false);

  const refresh = useCallback(async () => {
    if (!project) {
      setTasks([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [items, linked, external, providers] = await Promise.all([
        listExternalTasks(project.id, workspace?.id),
        listTaskConnections(),
        cactosAuthConfigured ? listTaskHubConnections() : Promise.resolve([]),
        cactosAuthConfigured ? listTaskHubProviders() : Promise.resolve([]),
      ]);
      setTasks(items);
      setConnections(linked);
      setRemoteConnections(external);
      setProviderInfos(providers);
      setLastSync(items[0]?.syncedAt ?? null);
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar o cache do Task Hub.'));
    } finally {
      setLoading(false);
    }
  }, [project, workspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const identities = useMemo(
    () =>
      [
        ...connections.map((item) => item.account),
        ...remoteConnections.flatMap((item) => [item.externalAccountId, item.label]),
      ]
        .filter((value): value is string => Boolean(value))
        .map((value) => value.trim().toLowerCase()),
    [connections, remoteConnections],
  );
  const filtered = useMemo(
    () =>
      tasks.filter((task) => {
        const matchesQuery =
          !query.trim() ||
          `${task.title} ${task.description ?? ''} ${task.assignees.join(' ')}`
            .toLowerCase()
            .includes(query.toLowerCase());
        const matchesMine =
          view !== 'mine' ||
          task.assignees.some((assignee) => identities.includes(assignee.trim().toLowerCase()));
        return matchesQuery && matchesMine && (provider === 'all' || task.provider === provider);
      }),
    [identities, provider, query, tasks, view],
  );

  const renderTask = (task: ExternalTask) => {
    const remoteConnection = remoteConnections.find(
      (connection) =>
        connection.id === task.connectionId &&
        connection.provider === task.provider &&
        connection.status === 'connected',
    );
    const remoteWriteAllowed =
      remoteConnection &&
      (task.provider === 'notion' ||
        (task.provider === 'jira' && remoteConnection.scopes.includes('write:jira-work')) ||
        (task.provider === 'trello' && remoteConnection.scopes.includes('write:board:trello')) ||
        (task.provider === 'github' &&
          (task.capabilities.includes('projects')
            ? remoteConnection.scopes.includes('project')
            : remoteConnection.scopes.some((scope) => ['repo', 'public_repo'].includes(scope)))));
    return (
      <article
        key={task.id}
        draggable
        onDragStart={(event) => setExternalTaskDragPayload(event.dataTransfer, task)}
        title="Arraste para o Canvas"
        className="th-card"
        data-status={task.status}
      >
        <div className="th-card-head">
          <div className="th-card-main">
            <div className="th-card-title">{task.title}</div>
            <div className="th-card-meta">
              <span className="th-status" data-status={task.status}>{statusLabel(task.status)}</span>
              <span>{task.provider}</span>
              <span>#{task.externalId}</span>
              {task.listName && <span>{task.listName}</span>}
            </div>
            {task.labels.length > 0 && (
              <div className="th-labels" aria-label="Labels da tarefa">
                {task.labels.map((label) => (
                  <span key={label} className="th-label">
                    {label}
                  </span>
                ))}
              </div>
            )}
          </div>
          {task.externalUrl && (
            <a
              href={task.externalUrl}
              target="_blank"
              rel="noreferrer"
              className="icon-button"
              title="Abrir tarefa original"
              aria-label="Abrir tarefa original"
            >
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
        {task.description && (
          <p className="th-card-desc">
            {task.description}
          </p>
        )}
        {task.checklists.length > 0 && (
          <details className="th-card-details">
            <summary>
              Checklists · {task.checklists.reduce((total, checklist) => total + checklist.completedCount, 0)}/
              {task.checklists.reduce((total, checklist) => total + checklist.itemCount, 0)} concluídos
            </summary>
            <div className="mt-1 space-y-1 pl-2">
              {task.checklists.map((checklist) => (
                <div key={checklist.name}>
                  <span className="font-medium">{checklist.name}</span>
                  <span className="ml-1 text-faint">{checklist.completedCount}/{checklist.itemCount}</span>
                  {checklist.items.map((item, index) => (
                    <div key={`${checklist.name}:${index}`} className="truncate">
                      {item.complete ? '✓' : '○'} {item.name}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </details>
        )}
        {task.assignees.length > 0 && (
          <p className="th-card-assignees">Responsáveis: {task.assignees.join(', ')}</p>
        )}
        <div className="th-card-actions">
          <button
            type="button"
            className="th-btn"
            onClick={() => addToCanvas(task)}
          >
            Canvas
          </button>
          <button
            type="button"
            className="th-btn th-btn--primary"
            onClick={() => sendToAgent(task)}
          >
            <Send className="size-3" />
            Enviar ao agente
          </button>
          {task.provider === 'github' && task.capabilities.includes('write') && (
            <>
              <button
                type="button"
                className="th-btn"
                onClick={() => void writeGithub(task, 'comment')}
                disabled={loading}
              >
                Comentar
              </button>
              <button
                type="button"
                className="th-btn"
                onClick={() => void writeGithub(task, 'state')}
                disabled={loading}
              >
                {task.status === 'closed' ? 'Reabrir' : 'Fechar'}
              </button>
            </>
          )}
          {task.provider === 'github' &&
            task.capabilities.includes('projects') &&
            !task.capabilities.includes('write') &&
            project != null && (
              <button
                type="button"
                className="th-btn"
                onClick={() => void writeGithub(task, 'project-status')}
                disabled={loading}
              >
                Atualizar status do Project
              </button>
            )}
          {remoteWriteAllowed && task.externalUrl && (
            <>
              {task.provider !== 'jira' && (
                <button
                  type="button"
                  className="th-btn"
                  onClick={() => void writeRemoteTask(task, 'comment')}
                  disabled={loading}
                >
                  Comentar
                </button>
              )}
              {(task.provider !== 'notion' ||
                task.capabilities.includes('status') ||
                task.capabilities.includes('projects')) && (
                <button
                  type="button"
                  className="th-btn"
                  onClick={() => void writeRemoteTask(task, 'status')}
                  disabled={loading}
                >
                  {task.provider === 'jira'
                    ? 'Transicionar status'
                    : task.provider === 'notion' || task.capabilities.includes('projects')
                      ? 'Atualizar status'
                      : task.status === 'closed'
                        ? 'Reabrir'
                        : 'Fechar'}
                </button>
              )}
            </>
          )}
        </div>
      </article>
    );
  };

  const syncGithub = async () => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      const result = await syncGithubIssues(project.path, project.id, workspace?.id);
      setTasks(result);
      setConnections(await listTaskConnections());
      setLastSync(result[0]?.syncedAt ?? new Date().toISOString());
    } catch (caught: unknown) {
      setError(
        runtimeErrorMessage(
          caught,
          'Sincronização GitHub indisponível. Verifique o GitHub CLI e a autenticação local.',
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const syncGithubProjectsHub = async () => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      const result = await syncGithubProjects(project.path, project.id, workspace?.id);
      setTasks(result);
      setConnections(await listTaskConnections());
      setLastSync(result[0]?.syncedAt ?? new Date().toISOString());
    } catch (caught: unknown) {
      setError(
        runtimeErrorMessage(
          caught,
          'Projects v2 indisponível. A sessão do GitHub precisa do escopo read:project.',
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const connectExternal = async (
    provider: 'github' | 'trello' | 'notion' | 'linear' | 'jira',
    options: { writeAccess?: boolean; connectionId?: string } = {},
  ) => {
    setLoading(true);
    setError('');
    try {
      await connectTaskHubProvider(provider, options);
      setError('Autorização aberta no navegador. Conclua o consentimento e atualize o Task Hub.');
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível iniciar o OAuth deste provedor.'));
    } finally {
      setLoading(false);
    }
  };

  const reconnectGithub = async (connection: TaskHubConnection) => {
    setLoading(true);
    setError('');
    try {
      const started = await connectTaskHubProvider('github', { connectionId: connection.id });
      const result = await waitForTaskHubFlow(started.flowId);
      if (result.status !== 'connected') {
        setError(
          result.status === 'cancelled'
            ? 'A reconexão do GitHub foi cancelada.'
            : result.status === 'expired'
              ? 'A reconexão do GitHub expirou. Tente novamente.'
              : result.error === 'external_account_mismatch'
                ? 'A conta GitHub autorizada é diferente da conexão original; nada foi alterado.'
                : 'O GitHub não confirmou a reconexão. Nada foi alterado.',
        );
        return;
      }
      const refreshed = await listTaskHubConnections();
      const updated = refreshed.find((item) => item.id === connection.id);
      if (!updated || updated.externalAccountId !== connection.externalAccountId) {
        setError('A identidade externa não corresponde à conexão original; nada foi aceito.');
        return;
      }
      setRemoteConnections(refreshed);
      setError('Reconexão do GitHub concluída. A conexão existente foi preservada.');
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível reconectar o GitHub.'));
    } finally {
      setLoading(false);
    }
  };

  const syncExternal = async (
    provider: 'github' | 'trello' | 'notion' | 'linear' | 'jira',
    connectionId: string,
  ) => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      const chosenContainer = selectedContainerProvider === provider ? selectedContainer : '';
      const result = await syncRemoteTaskHub(provider, connectionId, chosenContainer || null);
      setRemoteContainers(result.containers);
      if (provider === 'jira' && result.selectionStep && result.selectionStep !== 'tasks') {
        setError(
          result.selectionStep === 'site'
            ? 'Selecione um site Atlassian e sincronize novamente para listar os projetos Jira disponíveis.'
            : 'Selecione um projeto Jira e sincronize novamente para carregar suas issues.',
        );
        return;
      }
      if (
        (provider === 'notion' ||
          provider === 'trello' ||
          provider === 'linear' ||
          provider === 'jira') &&
        !chosenContainer &&
        result.containers.length > 0
      ) {
        setError(
          provider === 'notion'
            ? 'Selecione uma base/data source compartilhada do Notion e sincronize novamente.'
            : provider === 'linear'
              ? 'Selecione um time ou projeto do Linear e sincronize novamente.'
              : provider === 'jira'
                ? 'Selecione primeiro um site Atlassian, sincronize para listar projetos e depois escolha um projeto Jira.'
                : 'Selecione um quadro do Trello e sincronize novamente. Nenhum quadro é vinculado automaticamente.',
        );
        return;
      }
      const saved = await upsertExternalTasks(result.tasks, project.id, workspace?.id);
      setTasks(saved);
      setLastSync(result.syncedAt);
      setConnections(await listTaskConnections());
      if (result.warnings?.length) {
        setError(result.warnings.map((warning) => warning.message).join(' '));
      }
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, `Não foi possível sincronizar ${provider}.`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!autoSync || !project || !selectedContainer || !selectedContainerProvider) return;
    const connection = remoteConnections.find(
      (item) => item.provider === selectedContainerProvider && item.status === 'connected',
    );
    if (!connection) return;
    const timer = window.setInterval(() => {
      void syncExternal(selectedContainerProvider, connection.id);
    }, 15 * 60_000);
    return () => window.clearInterval(timer);
  }, [autoSync, project?.id, remoteConnections, selectedContainer, selectedContainerProvider]);

  const disconnectExternal = async (connectionId: string) => {
    setLoading(true);
    setError('');
    try {
      await disconnectTaskHubConnection(connectionId);
      if (isTauriRuntime) await disconnectTaskConnection(connectionId).catch(() => undefined);
      setRemoteConnections(await listTaskHubConnections());
      setTasks(project ? await listExternalTasks(project.id, workspace?.id) : []);
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível desconectar o provedor.'));
    } finally {
      setLoading(false);
    }
  };

  const sendToAgent = (task: ExternalTask) => {
    window.dispatchEvent(
      new CustomEvent('cactos-ide:open-agent-chat', {
        detail: {
          provider: 'codex',
          prompt: `Tarefa externa ${task.provider} #${task.externalId}: ${task.title}\n\n${task.description ?? 'Sem descrição fornecida.'}\n\nNão publique alterações externas sem minha confirmação.`,
        },
      }),
    );
  };

  const writeGithub = async (
    task: ExternalTask,
    action: 'comment' | 'state' | 'project-status',
  ) => {
    if (!project || task.provider !== 'github') return;
    const value =
      action === 'comment'
        ? ((await askText({ title: 'Comentar na issue do GitHub', label: 'Comentário' }))?.trim() ?? '')
        : action === 'project-status'
          ? ((await askText({ title: 'Atualizar status no GitHub Project', label: 'Status exato', placeholder: 'In Progress' }))?.trim() ?? '')
          : task.status === 'closed'
            ? 'open'
            : 'closed';
    if (!value) return;
    if (
      !(await askConfirm({ title: action === 'comment'
          ? 'Publicar este comentário na issue do GitHub?'
          : action === 'project-status'
            ? 'Atualizar o campo Status deste item no GitHub Project?'
            : `Alterar o estado da issue para ${value}?` }))
    )
      return;
    setLoading(true);
    setError('');
    try {
      if (action === 'project-status') {
        if (!task.containerId) throw new Error('A tarefa não informa o Project de origem.');
        await githubProjectTaskAction(project.path, task.containerId, task.externalId, value);
      } else {
        await githubTaskAction(project.path, task.externalId, action, value);
      }
      setError('Alteração publicada no GitHub. Sincronize novamente para atualizar o cache local.');
    } catch (caught: unknown) {
      setError(
        runtimeErrorMessage(
          caught,
          'O GitHub recusou a alteração. Verifique a permissão da sessão gh.',
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const writeRemoteTask = async (task: ExternalTask, action: 'comment' | 'status') => {
    if (
      task.provider !== 'github' &&
      task.provider !== 'trello' &&
      task.provider !== 'notion' &&
      task.provider !== 'jira'
    )
      return;
    if (task.provider === 'jira' && action !== 'status') return;
    const connection = remoteConnections.find(
      (item) =>
        item.id === task.connectionId &&
        item.provider === task.provider &&
        item.status === 'connected',
    );
    if (!connection || !task.externalUrl) return;
    let transitionId: string | undefined;
    let transitionLabel = '';
    let value = '';
    if (task.provider === 'jira') {
      if (!task.containerId) {
        setError(
          'A issue Jira não contém o projeto de origem necessário para consultar transições.',
        );
        return;
      }
      setLoading(true);
      setError('');
      let transitions: Array<{ id: string; name: string; to: string | null }>;
      try {
        transitions = await listJiraTransitions({
          connectionId: connection.id,
          containerId: task.containerId,
          issueId: task.externalId,
        });
      } catch (caught: unknown) {
        setError(
          runtimeErrorMessage(caught, 'Não foi possível consultar transições disponíveis no Jira.'),
        );
        setLoading(false);
        return;
      }
      setLoading(false);
      if (transitions.length === 0) {
        setError('O Jira não informou transições permitidas para esta issue e seu estado atual.');
        return;
      }
      const menu = transitions
        .map(
          (transition, index) =>
            `${index + 1}. ${transition.name}${transition.to ? ` → ${transition.to}` : ''}`,
        )
        .join('\n');
      const choice = await askText({
        title: 'Transição do Jira',
        label: 'Número da transição',
        description: `Transições permitidas pelo Jira:\n${menu}`,
      });
      if (choice === null) return;
      const index = Number(choice.trim()) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= transitions.length) {
        setError('Seleção inválida. Consulte novamente as transições do Jira.');
        return;
      }
      const transition = transitions[index];
      transitionId = transition.id;
      transitionLabel = `${transition.name}${transition.to ? ` → ${transition.to}` : ''}`;
      value = transition.to ?? transition.name;
    } else {
      value =
        action === 'comment'
          ? ((await askText({ title: `Comentar em ${task.provider}`, label: 'Comentário' }))?.trim() ?? '')
          : task.provider === 'notion'
            ? ((await askText({ title: 'Status no Notion', label: 'Valor exato do status', placeholder: 'Done' }))?.trim() ?? '')
            : task.provider === 'github' && task.capabilities.includes('projects')
              ? ((await askText({ title: 'Status no GitHub Project', label: 'Status exato', placeholder: 'In Progress' }))?.trim() ?? '')
              : task.status === 'closed'
                ? 'open'
                : 'closed';
    }
    if (!value) return;
    const propertyName =
      task.provider === 'notion' && action === 'status'
        ? ((await askText({ title: 'Propriedade do Notion', label: 'Nome exato da propriedade Status/Select' }))?.trim() ?? '')
        : undefined;
    const propertyType =
      task.provider === 'notion' && action === 'status'
        ? (await askText({ title: 'Tipo da propriedade', label: 'status ou select', defaultValue: 'status' }))?.trim().toLowerCase() ===
          'select'
          ? 'select'
          : 'status'
        : undefined;
    if (task.provider === 'notion' && action === 'status' && !propertyName) return;
    if (
      !(await askConfirm({
        title:
          task.provider === 'jira'
            ? `Aplicar no Jira a transição disponível “${transitionLabel}”?`
            : action === 'comment'
              ? `Publicar este comentário em ${task.provider}?`
              : `Atualizar a tarefa externa em ${task.provider}?`,
      }))
    )
      return;
    setLoading(true);
    setError('');
    try {
      const result = await taskHubAction({
        provider: task.provider,
        connectionId: connection.id,
        externalId: task.externalId,
        externalUrl: task.externalUrl,
        containerId: task.containerId,
        action,
        value,
        ...(transitionId ? { transitionId } : {}),
        ...(propertyName ? { propertyName } : {}),
        ...(propertyType ? { propertyType } : {}),
      });
      setError(
        task.provider === 'jira' && result.status
          ? `Jira confirmou o status atual: ${result.status}. Sincronize novamente para atualizar o cache local.`
          : 'Alteração enviada ao provedor. Sincronize novamente para atualizar o cache local.',
      );
    } catch (caught: unknown) {
      setError(
        runtimeErrorMessage(
          caught,
          `O ${task.provider} recusou a alteração. Verifique os escopos e a permissão da integração.`,
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const addToCanvas = (task: ExternalTask) => {
    window.dispatchEvent(new CustomEvent('cactos-ide:add-external-task', { detail: task }));
  };

  return (
    <section className="th-root">
      <header className="th-header">
        <span className="th-header-icon"><ListFilter className="size-4" /></span>
        <div className="th-header-text">
          <strong>Task Hub</strong>
          <span>{tasks.length === 1 ? '1 tarefa externa' : `${tasks.length} tarefas externas`}</span>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={() => void refresh()}
          disabled={loading}
          title="Atualizar cache local"
          aria-label="Atualizar cache local"
        >
          <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>
      <div className="th-toolbar">
        <div className="th-search-row">
          <SearchInput
            className="min-w-0 flex-1"
            label="Buscar tarefas"
            value={query}
            onValueChange={setQuery}
            placeholder="Buscar tarefas reais…"
          />
          <select
            aria-label="Origem das tarefas"
            value={provider}
            onChange={(event) => setProvider(event.target.value as typeof provider)}
            className="cx-select cx-select--inline"
          >
            <option value="all">Todas as origens</option>
            <option value="github">GitHub</option>
            <option value="trello">Trello</option>
            <option value="notion">Notion</option>
            <option value="jira">Jira</option>
            <option value="linear">Linear</option>
          </select>
        </div>
        <SegmentedControl<'list' | 'kanban' | 'mine'>
          wide
          label="Visualização das tarefas"
          value={view}
          onChange={setView}
          options={[{ id: 'list', label: 'Lista' }, { id: 'kanban', label: 'Kanban' }, { id: 'mine', label: 'Minhas' }]}
        />
        {view === 'mine' && (
          <p className="th-hint">
            “Minhas” usa os identificadores da conta conectada e os responsáveis fornecidos pelo
            provedor. Sem correspondência, nenhuma tarefa é inventada.
          </p>
        )}
        {project && (
          <div className="th-sync-row">
            <span className="th-sync-label">Sincronizar do GitHub</span>
            <Button variant="primary" size="sm" icon={<Github className="size-3" />} onClick={() => void syncGithub()} disabled={loading}>
              Issues
            </Button>
            <Button size="sm" icon={<Github className="size-3" />} onClick={() => void syncGithubProjectsHub()} disabled={loading}>
              Projects v2
            </Button>
          </div>
        )}
        <label className="th-auto">
          <input
            type="checkbox"
            checked={autoSync}
            onChange={(event) => setAutoSync(event.target.checked)}
            disabled={
              !selectedContainer ||
              !selectedContainerProvider ||
              selectedContainerProvider === 'linear' ||
              selectedContainerProvider === 'jira'
            }
          />
          <span>
            {selectedContainerProvider === 'linear' || selectedContainerProvider === 'jira'
              ? `${selectedContainerProvider === 'jira' ? 'Jira' : 'Linear'}: sincronização manual para respeitar limites da API.`
              : 'Sincronizar automaticamente a cada 15 min'}
            <small>
              {lastSync
                ? `Última sincronização: ${new Date(lastSync).toLocaleString('pt-BR')}`
                : 'Nenhuma sincronização executada neste projeto.'}
            </small>
          </span>
        </label>
      </div>
      {error && (
        <div className="th-alert" role="status">
          <AlertTriangle className="size-3.5 shrink-0" />
          {error}
        </div>
      )}
      <div className="th-body">
        {filtered.length === 0 && (
          <div className="th-empty">
            <span className="th-empty-icon"><ListFilter className="size-5" /></span>
            <strong>Nenhuma tarefa por aqui ainda</strong>
            <p>
              Nenhuma tarefa externa no cache. Sincronize um repositório GitHub autenticado ou
              configure um conector.
            </p>
          </div>
        )}
        {filtered.length > 0 && (view === 'list' || view === 'mine') && filtered.map(renderTask)}
        {filtered.length > 0 && view === 'kanban' && (
          <div className="th-kanban">
            {(['open', 'in_progress', 'blocked', 'done', 'closed'] as const).map((column) => (
              <section
                key={column}
                className="th-column"
              >
                <div className="th-column-head">
                  {statusLabel(column)} · {filtered.filter((task) => task.status === column).length}
                </div>
                <div className="th-column-body">
                  {filtered.filter((task) => task.status === column).map(renderTask)}
                </div>
              </section>
            ))}
          </div>
        )}
        <div className="th-connectors">
          <div className="th-section-title">
            Conectores
          </div>
          {!cactosAuthConfigured && (
            <div className="th-alert th-alert--inline" role="note">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>
                Os botões “Conectar” e “OAuth” dependem do backend Cactos, que não está configurado neste
                app (<code>VITE_CACTOS_API_URL</code> vazio). Enquanto isso, o GitHub funciona pelo CLI
                local: use <b>Issues</b> e <b>Projects v2</b> acima (Projects v2 exige o escopo{' '}
                <code>read:project</code>: <code>gh auth refresh -s read:project</code>).
              </span>
            </div>
          )}
          {PROVIDERS.map(({ id, label, icon: Icon, note }) => {
            const localConnection = connections.find((item) => item.provider === id);
            const remoteConnection = remoteConnections.find((item) => item.provider === id);
            const jiraWriteAvailable =
              id === 'jira' &&
              providerInfos.find((item) => item.provider === 'jira')?.writeAuthorizationAvailable;
            const jiraHasWriteScope = remoteConnection?.scopes.includes('write:jira-work') ?? false;
            const connected =
              remoteConnection?.status === 'connected' || localConnection?.status === 'connected';
            const selectable =
              id === 'github' ||
              id === 'trello' ||
              id === 'notion' ||
              id === 'linear' ||
              id === 'jira';
            return (
              <div key={id} className="th-connector" data-connected={connected || undefined}>
                <div className="th-connector-row">
                  <span className="th-connector-icon"><Icon className="size-4" /></span>
                  <div className="th-connector-text">
                    <div className="th-connector-name">{label}{connected && <span className="th-dot" aria-label="conectado" />}</div>
                    <div className="th-connector-note">
                      {connected
                        ? `Conectado${id === 'jira' ? (jiraHasWriteScope ? ' · leitura e transições' : ' · somente leitura') : ''} · ${remoteConnection?.label ?? localConnection?.account ?? ''}`
                        : note}
                    </div>
                  </div>
                  {remoteConnection?.status === 'connected' ? (
                    <span className="th-connector-actions">
                      {id === 'github' && (
                        <button
                          type="button"
                          className="th-btn th-btn--sm"
                          onClick={() => void reconnectGithub(remoteConnection)}
                          disabled={loading || !cactosAuthConfigured}
                          title={
                            cactosAuthConfigured
                              ? 'Reautorizar a mesma conta GitHub sem criar outra conexão.'
                              : 'Requer o backend Cactos (VITE_CACTOS_API_URL).'
                          }
                        >
                          Reconectar
                        </button>
                      )}
                      <button
                        type="button"
                        className="th-btn th-btn--sm"
                        onClick={() => void syncExternal(id, remoteConnection.id)}
                        disabled={loading}
                      >
                        Sincronizar
                      </button>
                      <button
                        type="button"
                        className="th-btn th-btn--sm"
                        onClick={() => void disconnectExternal(remoteConnection.id)}
                        disabled={loading}
                      >
                        Desconectar
                      </button>
                      {id === 'jira' && jiraWriteAvailable && !jiraHasWriteScope && (
                        <button
                          type="button"
                          className="th-btn th-btn--sm"
                          onClick={() => void connectExternal('jira', { writeAccess: true })}
                          disabled={loading}
                          title="Solicitar write:jira-work. O escopo de leitura continua sendo o padrão."
                        >
                          Autorizar transições
                        </button>
                      )}
                    </span>
                  ) : id === 'github' ? (
                    <span className="th-connector-actions">
                      <span className="th-connector-note">
                        {connected ? 'CLI ativo' : 'CLI'}
                      </span>
                      <button
                        type="button"
                        className="th-btn th-btn--sm"
                        onClick={() => void connectExternal(id)}
                        disabled={loading || !cactosAuthConfigured}
                        title={cactosAuthConfigured ? undefined : 'Requer o backend Cactos (VITE_CACTOS_API_URL).'}
                      >
                        OAuth
                      </button>
                    </span>
                  ) : connected ? (
                    <span className="th-connector-note">Conectado</span>
                  ) : (
                    <button
                      type="button"
                      className="th-btn th-btn--sm"
                      onClick={() => void connectExternal(id)}
                      disabled={loading || !cactosAuthConfigured}
                        title={cactosAuthConfigured ? undefined : 'Requer o backend Cactos (VITE_CACTOS_API_URL).'}
                    >
                      Conectar
                    </button>
                  )}
                </div>
                {selectable && remoteConnection?.status === 'connected' && (
                  <select
                    value={selectedContainerProvider === id ? selectedContainer : ''}
                    onChange={(event) => {
                      setSelectedContainerProvider(
                        id as 'github' | 'trello' | 'notion' | 'linear' | 'jira',
                      );
                      setSelectedContainer(event.target.value);
                    }}
                    className="cx-select th-connector-select"
                  >
                    <option value="">
                      {id === 'github'
                        ? 'Escolha um repositório ou Project v2'
                        : id === 'notion'
                          ? 'Escolha uma base/data source compartilhada'
                          : id === 'linear'
                            ? 'Escolha um time ou projeto'
                            : id === 'jira'
                              ? 'Escolha um site ou projeto Jira'
                              : 'Escolha um quadro do Trello'}
                    </option>
                    {remoteContainers
                      .filter((container) => container.provider === id)
                      .map((container) => (
                        <option key={container.id} value={container.id}>
                          {container.title}
                        </option>
                      ))}
                  </select>
                )}
              </div>
            );
          })}
        </div>
        <details className="th-legacy">
          <summary>
            Tarefas locais legadas
          </summary>
          <div className="h-72 border-t border-border">
            <TasksPane project={project} />
          </div>
        </details>
      </div>
    </section>
  );
}
