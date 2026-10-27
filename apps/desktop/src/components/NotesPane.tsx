import { useCallback, useEffect, useState } from 'react';
import { NotebookPen, Plus, RefreshCw, Trash2, Check, FileText } from 'lucide-react';
import type { Project, SharedContextRecord } from '@cactos-ide/shared-types';
import { deleteSharedContext, listSharedContext, saveSharedContext } from '../lib/runtime';
import { CanvasIcon } from './shared/CanvasIcon';

type NotesPaneProps = {
  project: Project | null;
  onAddNodeToCanvas?: (kind: 'note', title: string, description: string, meta: string) => void;
};

export function NotesPane({ project, onAddNodeToCanvas }: NotesPaneProps) {
  const [notes, setNotes] = useState<SharedContextRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [kind, setKind] = useState<'documentation' | 'decision' | 'architecture' | 'business-rule'>('documentation');
  const [selectedNote, setSelectedNote] = useState<SharedContextRecord | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const refreshNotes = useCallback(async () => {
    if (!project) {
      setNotes([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const items = await listSharedContext(project.path, 'project');
      const filtered = items.filter((item) =>
        item.kind === 'documentation' ||
        item.kind === 'decision' ||
        item.kind === 'architecture' ||
        item.kind === 'business-rule'
      );
      setNotes(filtered);
      if (selectedNote) {
        const updated = filtered.find((n) => n.id === selectedNote.id);
        setSelectedNote(updated ?? null);
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível carregar as notas.');
    } finally {
      setLoading(false);
    }
  }, [project, selectedNote]);

  useEffect(() => {
    void refreshNotes();
  }, [project?.id]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !title.trim() || !content.trim()) return;

    try {
      const saved = await saveSharedContext(project.path, {
        id: selectedNote?.id,
        scopeType: 'project',
        scopeId: null,
        kind,
        title: title.trim(),
        content: content.trim(),
        sourceRefs: '[]',
      });
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2000);
      setCreating(false);
      setSelectedNote(saved);
      await refreshNotes();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível salvar a nota.');
    }
  };

  const handleDelete = async (noteId: string) => {
    if (!project) return;
    try {
      await deleteSharedContext(project.path, noteId);
      if (selectedNote?.id === noteId) {
        setSelectedNote(null);
        setCreating(false);
      }
      await refreshNotes();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível excluir a nota.');
    }
  };

  const startNewNote = () => {
    setSelectedNote(null);
    setTitle('');
    setContent('');
    setKind('documentation');
    setCreating(true);
  };

  const editNote = (note: SharedContextRecord) => {
    setSelectedNote(note);
    setTitle(note.title);
    setContent(note.content);
    setKind(note.kind as 'documentation' | 'decision' | 'architecture' | 'business-rule');
    setCreating(true);
  };

  const addNoteToCanvas = (note: SharedContextRecord) => {
    onAddNodeToCanvas?.('note', note.title, note.content.slice(0, 120), note.kind);
  };

  return (
    <section className="notes-panel">
      <div className="notes-toolbar">
        <span className="muted-text">{notes.length} notas no projeto</span>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button className="icon-button" onClick={() => void refreshNotes()} disabled={loading} title="Atualizar notas" aria-label="Atualizar notas">
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
          <button className="primary-button" style={{ height: '27px', padding: '0 8px', fontSize: '10px' }} onClick={startNewNote}>
            <Plus size={13} /> Nova nota
          </button>
        </div>
      </div>

      {error && <p className="form-error" style={{ margin: '8px 10px 0' }}>{error}</p>}

      {creating ? (
        <form className="note-editor-form" onSubmit={handleSave}>
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
            <input
              type="text"
              placeholder="Título da nota"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              style={{ flex: 1, padding: '6px 8px', background: '#252525', border: '1px solid #3c3c3c', borderRadius: '4px', color: '#eee', fontSize: '11px' }}
            />
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
              style={{ background: '#252525', border: '1px solid #3c3c3c', borderRadius: '4px', color: '#eee', fontSize: '10px', padding: '0 6px' }}
            >
              <option value="documentation">Documentação</option>
              <option value="decision">Decisão Técnica</option>
              <option value="architecture">Arquitetura</option>
              <option value="business-rule">Regra de Negócio</option>
            </select>
          </div>
          <textarea
            rows={10}
            placeholder="Escreva anotações, especificações ou contexto do projeto..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
            style={{ width: '100%', padding: '8px', background: '#252525', border: '1px solid #3c3c3c', borderRadius: '4px', color: '#eee', fontSize: '11px', resize: 'vertical', fontFamily: 'monospace' }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
            <button type="button" className="secondary-button" onClick={() => setCreating(false)} style={{ fontSize: '10px', height: '26px' }}>
              Cancelar
            </button>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {savedFeedback && <span style={{ color: '#4ade80', fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}><Check size={12} /> Salvo</span>}
              <button type="submit" className="primary-button" style={{ fontSize: '10px', height: '26px' }}>
                Salvar Nota
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="notes-list" style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto' }}>
          {notes.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 10px', color: '#777' }}>
              <NotebookPen size={32} style={{ margin: '0 auto 8px', opacity: 0.4 }} />
              <p style={{ fontSize: '11px', margin: 0 }}>Nenhuma nota criada ainda.</p>
              <p style={{ fontSize: '9px', color: '#666', marginTop: '4px' }}>Crie notas para armazenar contexto técnico, decisões e documentação compartilhada.</p>
            </div>
          ) : (
            notes.map((note) => (
              <article key={note.id} className="note-card" style={{ background: '#222', border: '1px solid #383838', borderRadius: '6px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FileText size={13} color="#f59e0b" />
                    <strong style={{ fontSize: '11px', color: '#e5e5e5' }}>{note.title}</strong>
                  </div>
                  <span style={{ fontSize: '8px', padding: '2px 5px', borderRadius: '3px', background: '#333', color: '#999', textTransform: 'uppercase' }}>
                    {note.kind}
                  </span>
                </header>
                <p style={{ fontSize: '10px', color: '#aaa', margin: 0, whiteSpace: 'pre-line', maxHeight: '60px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {note.content}
                </p>
                <footer style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px', paddingTop: '4px', borderTop: '1px solid #2e2e2e' }}>
                  <span style={{ fontSize: '8px', color: '#666' }}>
                    {new Date(note.updatedAt).toLocaleDateString()}
                  </span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button className="secondary-button" onClick={() => addNoteToCanvas(note)} title="Adicionar este nó ao canvas espacial" style={{ height: '22px', padding: '0 6px', fontSize: '9px' }}>
                      <CanvasIcon size={11} /> Canvas
                    </button>
                    <button className="secondary-button" onClick={() => editNote(note)} style={{ height: '22px', padding: '0 6px', fontSize: '9px' }}>
                      Editar
                    </button>
                    <button className="icon-button" onClick={() => void handleDelete(note.id)} title="Excluir nota" style={{ width: '22px', height: '22px', color: '#ef4444' }}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </footer>
              </article>
            ))
          )}
        </div>
      )}
    </section>
  );
}
