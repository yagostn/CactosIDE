import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, CircleAlert, Clock3, Columns3, File, FileText, FolderOpen, Image, ListTodo, Loader2, NotebookPen, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { Project, SharedContextRecord, Workspace } from '@cactos-ide/shared-types';
import { formatBytes } from '../lib/media';
import { listSharedContext, runtimeErrorMessage, saveSharedContext } from '../lib/runtime';
import { readJson, writeJson } from '../lib/safe-storage';
import { chooseAndImportTaskAttachments, deleteTaskAttachment, revealTaskAttachment, taskAttachmentPreview, type TaskAttachment } from '../lib/task-attachments';
import { askConfirm } from './shared/dialogs';
import { Button } from './ui/Button';
import { SearchInput } from './ui/Inputs';

type TaskHubPaneProps = { project: Project | null; workspace: Workspace | null };
type TaskHubView = 'list' | 'kanban' | 'notes';
type TaskStatus = 'open' | 'in_progress' | 'blocked' | 'done';
type TaskPriority = 'high' | 'medium' | 'low';
type StatusFilter = 'all' | 'pending' | 'overdue' | TaskStatus;
type PriorityFilter = 'all' | TaskPriority;
type HubTask = { id: string; title: string; description: string; status: TaskStatus; completed: boolean; priority: TaskPriority; dueAt: string; attachments: TaskAttachment[]; createdAt: string; updatedAt: string };
type TaskDraft = Pick<HubTask, 'title' | 'description' | 'status' | 'priority' | 'dueAt' | 'attachments'>;
type HubNote = { id: string; title: string; content: string; updatedAt: string };

const STATUS_COLUMNS: Array<{ id: TaskStatus; label: string }> = [
  { id: 'open', label: 'A fazer' },
  { id: 'in_progress', label: 'Em andamento' },
  { id: 'blocked', label: 'Bloqueadas' },
  { id: 'done', label: 'Concluídas' },
];
const emptyTaskDraft = (status: TaskStatus = 'open'): TaskDraft => ({ title: '', description: '', status, priority: 'medium', dueAt: '', attachments: [] });
const priorityLabel = (priority: TaskPriority) => priority === 'high' ? 'Alta' : priority === 'low' ? 'Baixa' : 'Média';
function isOverdue(task: HubTask): boolean {
  if (!task.dueAt || task.status === 'done') return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${task.dueAt}T00:00:00`).getTime() < today.getTime();
}

export function TaskHubPane({ project, workspace }: TaskHubPaneProps) {
  const [tasks, setTasks] = useState<HubTask[]>([]);
  const [tasksRecord, setTasksRecord] = useState<SharedContextRecord | null>(null);
  const [view, setView] = useState<TaskHubView>('list');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [error, setError] = useState('');
  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskDraft, setTaskDraft] = useState<TaskDraft>(() => emptyTaskDraft());
  const [draftTaskId, setDraftTaskId] = useState<string>(() => crypto.randomUUID());
  const [initialAttachmentPaths, setInitialAttachmentPaths] = useState<string[]>([]);
  const [sessionAttachments, setSessionAttachments] = useState<TaskAttachment[]>([]);
  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const [attaching, setAttaching] = useState(false);
  const [notes, setNotes] = useState<HubNote[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState('');

  const notesStorageKey = useMemo(() => `cactos-ide.task-hub.notes.v1:${workspace?.id ?? 'personal'}:${project?.id ?? 'no-project'}`, [project?.id, workspace?.id]);
  useEffect(() => {
    const stored = readJson<HubNote[]>(notesStorageKey, [], (value): value is HubNote[] => Array.isArray(value));
    setNotes(stored);
    setSelectedNoteId(stored[0]?.id ?? '');
  }, [notesStorageKey]);

  const refreshTasks = useCallback(async () => {
    if (!project) { setTasks([]); setTasksRecord(null); return; }
    setError('');
    try {
      const items = await listSharedContext(project.path, 'project');
      const record = items.find((item) => item.kind === 'artifact' && (item.title === 'Cactos IDE Tasks' || item.title === 'Workflow IDE Tasks'));
      if (!record) { setTasks([]); setTasksRecord(null); return; }
      const parsed = JSON.parse(record.content) as Array<Partial<HubTask>>;
      const normalized = Array.isArray(parsed) ? parsed.filter((item) => typeof item.id === 'string' && typeof item.title === 'string').map((item) => {
        const status: TaskStatus = item.status === 'in_progress' || item.status === 'blocked' || item.status === 'done' ? item.status : item.completed ? 'done' : 'open';
        return {
          id: item.id!, title: item.title!, description: item.description ?? '', status, completed: status === 'done',
          priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium', dueAt: item.dueAt ?? '',
          attachments: Array.isArray(item.attachments) ? item.attachments.filter((attachment): attachment is TaskAttachment => Boolean(
            attachment && typeof attachment.id === 'string' && typeof attachment.name === 'string' && typeof attachment.path === 'string',
          )).map((attachment) => ({
            ...attachment,
            size: typeof attachment.size === 'number' ? attachment.size : 0,
            mime: typeof attachment.mime === 'string' ? attachment.mime : 'application/octet-stream',
            isImage: attachment.isImage === true,
            createdAt: typeof attachment.createdAt === 'string' ? attachment.createdAt : new Date().toISOString(),
          })) : [],
          createdAt: item.createdAt ?? new Date().toISOString(), updatedAt: item.updatedAt ?? item.createdAt ?? new Date().toISOString(),
        } satisfies HubTask;
      }) : [];
      setTasks(normalized);
      setTasksRecord(record);
    } catch (caught: unknown) { setError(runtimeErrorMessage(caught, 'Não foi possível carregar as tarefas deste projeto.')); }
  }, [project]);
  useEffect(() => { void refreshTasks(); }, [refreshTasks]);

  const saveTasks = async (next: HubTask[]): Promise<boolean> => {
    if (!project) return false;
    const previous = tasks;
    setTasks(next);
    setError('');
    try {
      const saved = await saveSharedContext(project.path, {
        id: tasksRecord?.id, scopeType: 'project', scopeId: null, kind: 'artifact', title: 'Cactos IDE Tasks', content: JSON.stringify(next), sourceRefs: '[]',
      });
      setTasksRecord(saved);
      return true;
    } catch (caught: unknown) {
      setTasks(previous);
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar as tarefas.'));
      return false;
    }
  };

  const filteredTasks = useMemo(() => {
    const search = query.trim().toLowerCase();
    return tasks.filter((task) => !search || `${task.title} ${task.description}`.toLowerCase().includes(search))
      .filter((task) => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'pending') return task.status !== 'done';
        if (statusFilter === 'overdue') return isOverdue(task);
        return task.status === statusFilter;
      })
      .filter((task) => priorityFilter === 'all' || task.priority === priorityFilter)
      .sort((left, right) => {
        if (left.status === 'done' && right.status !== 'done') return 1;
        if (left.status !== 'done' && right.status === 'done') return -1;
        if (left.dueAt && right.dueAt) return left.dueAt.localeCompare(right.dueAt);
        if (left.dueAt) return -1;
        if (right.dueAt) return 1;
        return right.updatedAt.localeCompare(left.updatedAt);
      });
  }, [priorityFilter, query, statusFilter, tasks]);
  const counts = useMemo(() => ({
    pending: tasks.filter((task) => task.status !== 'done').length,
    progress: tasks.filter((task) => task.status === 'in_progress').length,
    overdue: tasks.filter(isOverdue).length,
    done: tasks.filter((task) => task.status === 'done').length,
  }), [tasks]);
  const completion = tasks.length === 0 ? 0 : Math.round((counts.done / tasks.length) * 100);

  const loadAttachmentPreviews = async (attachments: TaskAttachment[]) => {
    const images = attachments.filter((attachment) => attachment.isImage);
    const entries = await Promise.all(images.map(async (attachment) => [attachment.path, await taskAttachmentPreview(attachment.path)] as const));
    setAttachmentPreviews(Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => typeof entry[1] === 'string')));
  };
  const openNewTask = (status: TaskStatus = 'open') => {
    setEditingTaskId(null);
    setDraftTaskId(crypto.randomUUID());
    setInitialAttachmentPaths([]);
    setSessionAttachments([]);
    setAttachmentPreviews({});
    setTaskDraft(emptyTaskDraft(status));
    setTaskFormOpen(true);
  };
  const openEditTask = (task: HubTask) => {
    setEditingTaskId(task.id);
    setDraftTaskId(task.id);
    setInitialAttachmentPaths(task.attachments.map((attachment) => attachment.path));
    setSessionAttachments([]);
    setTaskDraft({ title: task.title, description: task.description, status: task.status, priority: task.priority, dueAt: task.dueAt, attachments: task.attachments });
    void loadAttachmentPreviews(task.attachments);
    setTaskFormOpen(true);
  };
  const addAttachments = async () => {
    if (!project) return;
    if (project.path.startsWith('ssh://')) {
      setError('Anexos ainda estão disponíveis apenas em projetos locais.');
      return;
    }
    setAttaching(true);
    setError('');
    try {
      const imported = await chooseAndImportTaskAttachments(project.id, draftTaskId);
      if (imported.length === 0) return;
      setTaskDraft((current) => ({ ...current, attachments: [...current.attachments, ...imported] }));
      setSessionAttachments((current) => [...current, ...imported]);
      const previews = await Promise.all(imported.filter((attachment) => attachment.isImage).map(async (attachment) => [attachment.path, await taskAttachmentPreview(attachment.path)] as const));
      setAttachmentPreviews((current) => ({ ...current, ...Object.fromEntries(previews.filter((entry): entry is readonly [string, string] => typeof entry[1] === 'string')) }));
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível adicionar o anexo.'));
    } finally {
      setAttaching(false);
    }
  };
  const cleanupAttachments = async (taskId: string, attachments: TaskAttachment[]) => {
    if (!project || attachments.length === 0) return;
    await Promise.allSettled(attachments.map((attachment) => deleteTaskAttachment(project.id, taskId, attachment.path)));
  };
  const closeTaskForm = async () => {
    await cleanupAttachments(draftTaskId, sessionAttachments);
    setTaskFormOpen(false);
    setEditingTaskId(null);
    setInitialAttachmentPaths([]);
    setSessionAttachments([]);
    setAttachmentPreviews({});
    setTaskDraft(emptyTaskDraft());
  };
  const showAttachment = async (attachment: TaskAttachment) => {
    try { await revealTaskAttachment(attachment.path); }
    catch (caught: unknown) { setError(runtimeErrorMessage(caught, 'Não foi possível localizar o anexo.')); }
  };
  const submitTask = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = taskDraft.title.trim();
    if (!title || !project) return;
    const now = new Date().toISOString();
    const next = editingTaskId ? tasks.map((task) => task.id === editingTaskId ? { ...task, ...taskDraft, title, description: taskDraft.description.trim(), completed: taskDraft.status === 'done', updatedAt: now } : task)
      : [{ id: draftTaskId, ...taskDraft, title, description: taskDraft.description.trim(), completed: taskDraft.status === 'done', createdAt: now, updatedAt: now }, ...tasks];
    if (!(await saveTasks(next))) return;
    const removedAttachments = initialAttachmentPaths.filter((path) => !taskDraft.attachments.some((attachment) => attachment.path === path))
      .map((path) => tasks.find((task) => task.id === editingTaskId)?.attachments.find((attachment) => attachment.path === path))
      .filter((attachment): attachment is TaskAttachment => Boolean(attachment));
    const discardedSessionAttachments = sessionAttachments.filter((attachment) => !taskDraft.attachments.some((item) => item.path === attachment.path));
    await cleanupAttachments(draftTaskId, [...removedAttachments, ...discardedSessionAttachments]);
    setTaskFormOpen(false); setEditingTaskId(null); setInitialAttachmentPaths([]); setSessionAttachments([]); setAttachmentPreviews({}); setTaskDraft(emptyTaskDraft());
  };
  const updateTaskStatus = async (id: string, status: TaskStatus) => {
    const now = new Date().toISOString();
    await saveTasks(tasks.map((task) => task.id === id ? { ...task, status, completed: status === 'done', updatedAt: now } : task));
  };
  const deleteTask = async (task: HubTask) => {
    if (!(await askConfirm({ title: `Excluir a tarefa “${task.title}”?` }))) return;
    if (!(await saveTasks(tasks.filter((item) => item.id !== task.id)))) return;
    await cleanupAttachments(task.id, task.attachments);
  };

  const saveNotes = (next: HubNote[]) => { setNotes(next); writeJson(notesStorageKey, next); };
  const createNote = () => {
    const note = { id: crypto.randomUUID(), title: 'Sem título', content: '', updatedAt: new Date().toISOString() };
    saveNotes([note, ...notes]); setSelectedNoteId(note.id);
  };
  const updateNote = (id: string, changes: Partial<Pick<HubNote, 'title' | 'content'>>) => saveNotes(notes.map((note) => note.id === id ? { ...note, ...changes, updatedAt: new Date().toISOString() } : note));
  const deleteNote = async (note: HubNote) => {
    if (!(await askConfirm({ title: `Excluir a nota “${note.title || 'Sem título'}”?` }))) return;
    const next = notes.filter((item) => item.id !== note.id); saveNotes(next); setSelectedNoteId(next[0]?.id ?? '');
  };
  const selectedNote = notes.find((note) => note.id === selectedNoteId) ?? null;

  const renderTask = (task: HubTask, compact = false) => (
    <article key={task.id} className="th-local-task" data-overdue={isOverdue(task) || undefined} draggable onDragStart={(event) => {
      event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-cactos-local-task', task.id);
    }}>
      <button type="button" className="th-task-check" data-complete={task.status === 'done' || undefined} onClick={() => void updateTaskStatus(task.id, task.status === 'done' ? 'open' : 'done')} title={task.status === 'done' ? 'Reabrir tarefa' : 'Concluir tarefa'}><CheckCircle2 className="size-4" /></button>
      <div className="th-local-task-main">
        <button type="button" className="th-local-task-title" onClick={() => openEditTask(task)}>{task.title}</button>
        {task.description && <p>{task.description}</p>}
        <div className="th-local-task-meta">
          <span data-priority={task.priority}>{priorityLabel(task.priority)}</span>
          {task.dueAt && <time dateTime={task.dueAt} data-overdue={isOverdue(task) || undefined}><CalendarDays className="size-3" />{new Date(`${task.dueAt}T12:00:00`).toLocaleDateString('pt-BR')}</time>}
          {task.attachments.length > 0 && <button type="button" className="th-task-attachment-count" onClick={() => openEditTask(task)} title="Ver anexos"><Paperclip className="size-3" />{task.attachments.length}</button>}
        </div>
      </div>
      {!compact && <select className="th-task-status" value={task.status} aria-label={`Status de ${task.title}`} onChange={(event) => void updateTaskStatus(task.id, event.target.value as TaskStatus)}>{STATUS_COLUMNS.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}</select>}
      <button type="button" className="th-task-icon-action" onClick={() => openEditTask(task)} title="Editar tarefa"><Pencil className="size-3.5" /></button>
      <button type="button" className="th-task-icon-action" onClick={() => void deleteTask(task)} title="Excluir tarefa"><Trash2 className="size-3.5" /></button>
    </article>
  );

  return <section className="th-root th-local-only">
    <header className="th-page-header">
      <span className="th-page-icon" aria-hidden="true"><CheckCircle2 className="size-5" /></span>
      <div className="th-page-title"><strong>Task Hub</strong><span>{project?.name ?? 'Selecione um projeto'} · gerenciador de trabalho da IDE</span></div>
      {view === 'notes' ? <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={createNote} disabled={!project}>Nova nota</Button>
        : <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => openNewTask()} disabled={!project}>Nova tarefa</Button>}
    </header>

    <nav className="th-view-tabs" aria-label="Visualização do Task Hub">{([
      ['list', 'Tarefas', ListTodo], ['kanban', 'Kanban', Columns3], ['notes', 'Notas', NotebookPen],
    ] as const).map(([id, label, Icon]) => <button key={id} type="button" data-active={view === id || undefined} onClick={() => setView(id)}><Icon className="size-3.5" />{label}</button>)}</nav>

    {view !== 'notes' && <>
      <div className="th-overview">
        <button type="button" data-active={statusFilter === 'pending' || undefined} onClick={() => setStatusFilter('pending')}><span><ListTodo className="size-4" /> Pendentes</span><strong>{counts.pending}</strong></button>
        <button type="button" data-active={statusFilter === 'in_progress' || undefined} onClick={() => setStatusFilter('in_progress')}><span><Clock3 className="size-4" /> Em andamento</span><strong>{counts.progress}</strong></button>
        <button type="button" data-active={statusFilter === 'overdue' || undefined} data-alert={counts.overdue > 0 || undefined} onClick={() => setStatusFilter('overdue')}><span><CircleAlert className="size-4" /> Atrasadas</span><strong>{counts.overdue}</strong></button>
        <button type="button" data-active={statusFilter === 'done' || undefined} onClick={() => setStatusFilter('done')}><span><CheckCircle2 className="size-4" /> Concluídas</span><strong>{counts.done}</strong></button>
      </div>
      <div className="th-progress-row"><span>Progresso do projeto</span><div><i style={{ width: `${completion}%` }} /></div><strong>{completion}%</strong></div>
      <div className="th-toolbar"><div className="th-search-row">
        <SearchInput className="min-w-0 flex-1" label="Buscar tarefas" value={query} onValueChange={setQuery} placeholder="Buscar tarefas…" />
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)} className="cx-select cx-select--inline" aria-label="Filtrar por status"><option value="all">Todos os status</option><option value="pending">Todas as pendentes</option><option value="overdue">Atrasadas</option>{STATUS_COLUMNS.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}</select>
        <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as PriorityFilter)} className="cx-select cx-select--inline" aria-label="Filtrar por prioridade"><option value="all">Todas as prioridades</option><option value="high">Alta prioridade</option><option value="medium">Média prioridade</option><option value="low">Baixa prioridade</option></select>
      </div></div>
    </>}

    {view !== 'notes' && taskFormOpen && <form className="th-task-form" onSubmit={(event) => void submitTask(event)}>
      <div className="th-task-form-head"><strong>{editingTaskId ? 'Editar tarefa' : 'Nova tarefa'}</strong><span>Salva automaticamente neste projeto</span></div>
      <input value={taskDraft.title} onChange={(event) => setTaskDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Nome da tarefa" aria-label="Nome da tarefa" autoFocus />
      <textarea value={taskDraft.description} onChange={(event) => setTaskDraft((current) => ({ ...current, description: event.target.value }))} placeholder="Descrição, contexto ou critério de conclusão" aria-label="Descrição da tarefa" />
      <section className="th-task-attachments" aria-label="Anexos da tarefa">
        <div className="th-task-attachments-head">
          <div><strong>Anexos</strong><span>Arquivos e imagens ficam salvos no armazenamento local da IDE.</span></div>
          <Button type="button" size="sm" icon={attaching ? <Loader2 className="size-3.5 spin" /> : <Paperclip className="size-3.5" />} onClick={() => void addAttachments()} disabled={attaching || project?.path.startsWith('ssh://')}>{attaching ? 'Adicionando…' : 'Adicionar arquivo ou imagem'}</Button>
        </div>
        {project?.path.startsWith('ssh://') && <p className="th-attachment-help">Anexos ainda não estão disponíveis em projetos SSH.</p>}
        {taskDraft.attachments.length > 0 && <div className="th-attachment-list">{taskDraft.attachments.map((attachment) => <div className="th-attachment-item" key={attachment.id}>
          <button type="button" className="th-attachment-open" onClick={() => void showAttachment(attachment)} title="Mostrar no gerenciador de arquivos">
            <span className="th-attachment-preview">{attachmentPreviews[attachment.path] ? <img src={attachmentPreviews[attachment.path]} alt="" /> : attachment.isImage ? <Image className="size-4" /> : <File className="size-4" />}</span>
            <span className="th-attachment-info"><strong>{attachment.name}</strong><small>{formatBytes(attachment.size)}</small></span>
            <FolderOpen className="size-3.5 th-attachment-reveal" />
          </button>
          <button type="button" className="th-attachment-remove" onClick={() => setTaskDraft((current) => ({ ...current, attachments: current.attachments.filter((item) => item.id !== attachment.id) }))} title={`Remover ${attachment.name}`} aria-label={`Remover ${attachment.name}`}><X className="size-3.5" /></button>
        </div>)}</div>}
      </section>
      <div className="th-task-form-fields">
        <label>Status<select value={taskDraft.status} onChange={(event) => setTaskDraft((current) => ({ ...current, status: event.target.value as TaskStatus }))}>{STATUS_COLUMNS.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}</select></label>
        <label>Prioridade<select value={taskDraft.priority} onChange={(event) => setTaskDraft((current) => ({ ...current, priority: event.target.value as TaskPriority }))}><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></select></label>
        <label>Prazo<input type="date" value={taskDraft.dueAt} onChange={(event) => setTaskDraft((current) => ({ ...current, dueAt: event.target.value }))} /></label>
      </div>
      <div className="th-task-form-actions"><Button type="button" size="sm" onClick={() => void closeTaskForm()}>Cancelar</Button><Button type="submit" variant="primary" size="sm" disabled={!taskDraft.title.trim() || attaching}>{editingTaskId ? 'Salvar alterações' : 'Criar tarefa'}</Button></div>
    </form>}

    {error && <div className="th-alert" role="status"><CircleAlert className="size-3.5 shrink-0" />{error}</div>}
    <div className="th-body">
      {!project && <div className="th-empty"><span className="th-empty-icon"><ListTodo className="size-5" /></span><strong>Selecione um projeto</strong><p>As tarefas e notas são organizadas por projeto.</p></div>}
      {project && view === 'list' && filteredTasks.length === 0 && <div className="th-empty"><span className="th-empty-icon"><ListTodo className="size-5" /></span><strong>{tasks.length === 0 ? 'Seu projeto está pronto para começar' : 'Nenhuma tarefa encontrada'}</strong><p>{tasks.length === 0 ? 'Crie a primeira tarefa e acompanhe o trabalho pela lista ou pelo Kanban.' : 'Ajuste a busca ou os filtros desta visualização.'}</p>{tasks.length === 0 && <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => openNewTask()}>Criar primeira tarefa</Button>}</div>}
      {project && view === 'list' && filteredTasks.length > 0 && <div className="th-task-list">{filteredTasks.map((task) => renderTask(task))}</div>}
      {project && view === 'kanban' && <div className="th-kanban th-kanban--local">{STATUS_COLUMNS.map((column) => {
        const columnTasks = filteredTasks.filter((task) => task.status === column.id);
        return <section key={column.id} className="th-column" data-status={column.id} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-cactos-local-task')) event.preventDefault(); }} onDrop={(event) => { const taskId = event.dataTransfer.getData('application/x-cactos-local-task'); if (taskId) void updateTaskStatus(taskId, column.id); }}>
          <div className="th-column-head"><span>{column.label}</span><strong>{columnTasks.length}</strong></div>
          <div className="th-column-body">{columnTasks.map((task) => renderTask(task, true))}<button type="button" className="th-column-add" onClick={() => openNewTask(column.id)}><Plus className="size-3.5" /> Nova tarefa</button></div>
        </section>;
      })}</div>}
      {project && view === 'notes' && <div className="th-notes">
        <aside className="th-notes-list"><div className="th-notes-list-head"><span>Notas do projeto</span><button type="button" onClick={createNote} title="Criar nota" aria-label="Criar nota"><Plus className="size-3.5" /></button></div>{notes.length === 0 && <p>Nenhuma nota ainda.</p>}{notes.map((note) => <button key={note.id} type="button" className="th-note-item" data-active={selectedNoteId === note.id || undefined} onClick={() => setSelectedNoteId(note.id)}><FileText className="size-3.5" /><span>{note.title.trim() || 'Sem título'}</span></button>)}</aside>
        <section className="th-note-editor">{selectedNote ? <><div className="th-note-editor-actions"><span>Salva automaticamente</span><button type="button" onClick={() => void deleteNote(selectedNote)} title="Excluir nota"><Trash2 className="size-3.5" /></button></div><input className="th-note-title" value={selectedNote.title} onChange={(event) => updateNote(selectedNote.id, { title: event.target.value })} placeholder="Sem título" aria-label="Título da nota" /><textarea className="th-note-content" value={selectedNote.content} onChange={(event) => updateNote(selectedNote.id, { content: event.target.value })} placeholder="Comece a escrever…" aria-label="Conteúdo da nota" autoFocus /></> : <div className="th-note-empty"><NotebookPen className="size-6" /><strong>Crie sua primeira nota</strong><p>Registre ideias, decisões e informações importantes do projeto.</p><Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={createNote}>Nova nota</Button></div>}</section>
      </div>}
    </div>
  </section>;
}
