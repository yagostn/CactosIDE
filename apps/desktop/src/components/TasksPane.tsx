import { useCallback, useEffect, useState } from 'react';
import { CheckSquare, Square, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import type { Project, SharedContextRecord } from '@cactos-ide/shared-types';
import { listSharedContext, saveSharedContext } from '../lib/runtime';
import { CanvasIcon } from './shared/CanvasIcon';

type Task = {
  id: string;
  title: string;
  completed: boolean;
  priority: 'high' | 'medium' | 'low';
  createdAt: string;
};

type TasksPaneProps = {
  project: Project | null;
  onAddNodeToCanvas?: (kind: 'tasks', title: string, description: string, meta: string) => void;
};

export function TasksPane({ project, onAddNodeToCanvas }: TasksPaneProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksRecord, setTasksRecord] = useState<SharedContextRecord | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [filter, setFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [error, setError] = useState('');

  const refreshTasks = useCallback(async () => {
    if (!project) {
      setTasks([]);
      setTasksRecord(null);
      return;
    }
    try {
      const items = await listSharedContext(project.path, 'project');
      const record = items.find(
        (item) => item.kind === 'artifact' && (item.title === 'Cactos IDE Tasks' || item.title === 'Workflow IDE Tasks'),
      );
      if (record) {
        setTasksRecord(record);
        try {
          const parsed = JSON.parse(record.content) as Task[];
          setTasks(Array.isArray(parsed) ? parsed : []);
        } catch {
          setTasks([]);
        }
      } else {
        setTasksRecord(null);
        setTasks([]);
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Falha ao carregar tarefas.');
    }
  }, [project]);

  useEffect(() => {
    void refreshTasks();
  }, [project?.id]);

  const saveTasksState = async (updated: Task[]) => {
    if (!project) return;
    setTasks(updated);
    try {
      const saved = await saveSharedContext(project.path, {
        id: tasksRecord?.id,
        scopeType: 'project',
        scopeId: null,
        kind: 'artifact',
        title: 'Cactos IDE Tasks',
        content: JSON.stringify(updated),
        sourceRefs: '[]',
      });
      setTasksRecord(saved);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Falha ao salvar tarefas.');
    }
  };

  const handleAddTask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newTitle.trim()) return;
    const newTask: Task = {
      id: crypto.randomUUID(),
      title: newTitle.trim(),
      completed: false,
      priority,
      createdAt: new Date().toISOString(),
    };
    await saveTasksState([newTask, ...tasks]);
    setNewTitle('');
  };

  const toggleTask = async (id: string) => {
    const updated = tasks.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t));
    await saveTasksState(updated);
  };

  const deleteTask = async (id: string) => {
    const updated = tasks.filter((t) => t.id !== id);
    await saveTasksState(updated);
  };

  const filteredTasks = tasks.filter((t) => {
    if (filter === 'pending') return !t.completed;
    if (filter === 'completed') return t.completed;
    return true;
  });

  const completedCount = tasks.filter((t) => t.completed).length;

  const addTasksToCanvas = () => {
    const pendingList = tasks.filter((t) => !t.completed).slice(0, 3).map((t) => `• ${t.title}`).join('\n');
    const desc = tasks.length === 0
      ? 'Nenhuma tarefa pendente.'
      : `${completedCount}/${tasks.length} concluídas.\n${pendingList}`;
    onAddNodeToCanvas?.('tasks', 'Tarefas do Projeto', desc, `${tasks.length} tarefas`);
  };

  return (
    <section className="tasks-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="tasks-toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', background: '#202020', borderBottom: '1px solid #363636' }}>
        <span className="muted-text" style={{ fontSize: '10px' }}>
          {completedCount} de {tasks.length} tarefas concluídas
        </span>
        <button className="secondary-button" onClick={addTasksToCanvas} style={{ height: '24px', padding: '0 7px', fontSize: '9px' }}>
          <CanvasIcon size={12} /> Canvas
        </button>
      </div>

      {error && <p className="form-error" style={{ margin: '8px 10px 0' }}>{error}</p>}

      <form onSubmit={handleAddTask} style={{ display: 'flex', gap: '6px', padding: '10px', borderBottom: '1px solid #303030' }}>
        <input
          type="text"
          placeholder="Nova tarefa de desenvolvimento..."
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          style={{ flex: 1, padding: '6px 8px', background: '#252525', border: '1px solid #3d3d3d', borderRadius: '4px', color: '#eee', fontSize: '11px' }}
        />
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as typeof priority)}
          style={{ background: '#252525', border: '1px solid #3d3d3d', borderRadius: '4px', color: '#ccc', fontSize: '10px', padding: '0 6px' }}
        >
          <option value="high">Alta</option>
          <option value="medium">Média</option>
          <option value="low">Baixa</option>
        </select>
        <button type="submit" className="primary-button" style={{ height: '28px', padding: '0 9px', fontSize: '11px' }}>
          <Plus size={13} />
        </button>
      </form>

      <div style={{ display: 'flex', gap: '4px', padding: '6px 10px', background: '#1c1c1c', borderBottom: '1px solid #2e2e2e' }}>
        <button
          className={`secondary-button ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
          style={{ height: '22px', fontSize: '9px', padding: '0 8px', background: filter === 'all' ? '#333' : 'transparent' }}
        >
          Todas ({tasks.length})
        </button>
        <button
          className={`secondary-button ${filter === 'pending' ? 'active' : ''}`}
          onClick={() => setFilter('pending')}
          style={{ height: '22px', fontSize: '9px', padding: '0 8px', background: filter === 'pending' ? '#333' : 'transparent' }}
        >
          Pendentes ({tasks.length - completedCount})
        </button>
        <button
          className={`secondary-button ${filter === 'completed' ? 'active' : ''}`}
          onClick={() => setFilter('completed')}
          style={{ height: '22px', fontSize: '9px', padding: '0 8px', background: filter === 'completed' ? '#333' : 'transparent' }}
        >
          Concluídas ({completedCount})
        </button>
      </div>

      <div className="tasks-list" style={{ flex: 1, overflowY: 'auto', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
        {filteredTasks.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '30px 10px', color: '#666' }}>
            <CheckCircle2 size={28} style={{ margin: '0 auto 6px', opacity: 0.3 }} />
            <p style={{ fontSize: '11px', margin: 0 }}>Nenhuma tarefa nesta categoria.</p>
          </div>
        ) : (
          filteredTasks.map((task) => (
            <div
              key={task.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 9px',
                background: '#232323',
                border: '1px solid #383838',
                borderRadius: '5px',
              }}
            >
              <button
                type="button"
                onClick={() => void toggleTask(task.id)}
                style={{ background: 'transparent', border: 0, padding: 0, cursor: 'pointer', color: task.completed ? '#4ade80' : '#888', display: 'flex', alignItems: 'center' }}
              >
                {task.completed ? <CheckSquare size={15} /> : <Square size={15} />}
              </button>
              <span
                style={{
                  flex: 1,
                  fontSize: '11px',
                  color: task.completed ? '#777' : '#e0e0e0',
                  textDecoration: task.completed ? 'line-through' : 'none',
                }}
              >
                {task.title}
              </span>
              <span
                style={{
                  fontSize: '8px',
                  padding: '2px 5px',
                  borderRadius: '3px',
                  background: task.priority === 'high' ? '#7f1d1d' : task.priority === 'medium' ? '#78350f' : '#14532d',
                  color: task.priority === 'high' ? '#fca5a5' : task.priority === 'medium' ? '#fcd34d' : '#86efac',
                }}
              >
                {task.priority === 'high' ? 'alta' : task.priority === 'medium' ? 'média' : 'baixa'}
              </span>
              <button
                type="button"
                className="icon-button"
                onClick={() => void deleteTask(task.id)}
                style={{ width: '22px', height: '22px', color: '#ef4444' }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
