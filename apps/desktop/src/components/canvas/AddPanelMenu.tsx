import { useMemo, useState, type ReactNode } from 'react';
import { Bot, Brain, Camera, Globe2, History, GitBranch, ListChecks, ListTodo, NotebookPen, Paperclip, PenLine, Plus, SquareTerminal, Type, Workflow } from 'lucide-react';
import { Menu } from '../shared/Menu';
import { SearchInput } from '../ui/Inputs';

export type AddItemId = 'agent' | 'terminal' | 'notes' | 'git' | 'browser' | 'tasks' | 'text' | 'drawing' | 'attachment' | 'screenshot' | 'checkpoints' | 'orchestrator' | 'orch-tasks' | 'orch-memory';

export type AddItem = { id: AddItemId; label: string; description: string; icon: ReactNode; keywords: string };

export const ADD_ITEMS: AddItem[] = [
  { id: 'agent', label: 'Agente CLI', description: 'CLI interativa (Claude Code, Codex, Gemini…) num terminal real', icon: <Bot size={16} />, keywords: 'agente claude codex gemini cli ia' },
  { id: 'terminal', label: 'Terminal', description: 'Shell real no diretório do projeto', icon: <SquareTerminal size={16} />, keywords: 'terminal shell pty console' },
  { id: 'notes', label: 'Bloco de notas', description: 'Documento com salvamento automático', icon: <NotebookPen size={16} />, keywords: 'nota notas editor texto documento' },
  { id: 'git', label: 'Git', description: 'Estado, alterações e commit do repositório', icon: <GitBranch size={16} />, keywords: 'git branch commit diff' },
  { id: 'browser', label: 'Navegador', description: 'WebView real com perfil de cookies à sua escolha', icon: <Globe2 size={16} />, keywords: 'navegador browser web site url' },
  { id: 'tasks', label: 'Tarefas', description: 'Task Hub: GitHub, Trello, Notion, Jira', icon: <ListTodo size={16} />, keywords: 'tarefas tasks issues trello notion jira' },
  { id: 'text', label: 'Texto', description: 'Anotação solta em qualquer ponto do quadro', icon: <Type size={16} />, keywords: 'texto anotação label' },
  { id: 'drawing', label: 'Desenho', description: 'Lápis livre, cores e borracha', icon: <PenLine size={16} />, keywords: 'desenho lápis caneta rabisco' },
  { id: 'attachment', label: 'Anexo', description: 'Referência a um arquivo ou imagem local', icon: <Paperclip size={16} />, keywords: 'anexo arquivo imagem clipe' },
  { id: 'checkpoints', label: 'Checkpoints', description: 'Pontos de restauração do projeto, comparação e restauração segura', icon: <History size={16} />, keywords: 'checkpoint ponto restauração histórico desfazer comparar restaurar snapshot' },
  { id: 'orchestrator', label: 'Supervisor', description: 'Objetivo → plano revisável, agentes, equipes, limites e relatório', icon: <Workflow size={16} />, keywords: 'supervisor orquestração plano equipe multiagente objetivo agentes paralelo' },
  { id: 'orch-tasks', label: 'Gerenciador de tarefas', description: 'Tarefas dos agentes: lista, Kanban, dependências, critérios e histórico', icon: <ListChecks size={16} />, keywords: 'tarefas kanban dependências critérios revisão orquestração agentes' },
  { id: 'orch-memory', label: 'Memória do projeto', description: 'Decisões, convenções e resultados compartilhados entre agentes', icon: <Brain size={16} />, keywords: 'memória contexto decisões convenções compartilhada agentes' },
  { id: 'screenshot', label: 'Captura de tela', description: 'Captura a tela e coloca a imagem no quadro', icon: <Camera size={16} />, keywords: 'captura tela screenshot print imagem região' },
];

type Props = {
  onChoose: (id: AddItemId) => void;
  /** Itens indisponíveis agora, com o motivo mostrado ao usuário. */
  unavailable?: Partial<Record<AddItemId, string>>;
};

/** Menu "Adicionar painel": ícone, nome e descrição, busca e navegação por teclado; indisponíveis explicam o motivo. */
export function AddPanelMenu({ onChoose, unavailable = {} }: Props) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? ADD_ITEMS.filter((item) => `${item.label} ${item.description} ${item.keywords}`.toLowerCase().includes(term)) : ADD_ITEMS;
  }, [query]);
  return (
    <Menu
      label="Adicionar painel"
      placement="top"
      width={340}
      anchorSelector=".cv-toolbar"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="cv-tool cv-tool--add" aria-label="Adicionar painel" title="Adicionar painel" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><Plus size={16} aria-hidden /></button>
      )}
    >
      {(close) => (
        <div className="cv-add-menu">
          <SearchInput label="Buscar painel" value={query} onValueChange={setQuery} placeholder="Buscar painel" />
          {shown.map((item) => {
            const reason = unavailable[item.id];
            return (
              <button key={item.id} type="button" role="menuitem" className="cv-add-item" disabled={Boolean(reason)} title={reason} onClick={() => { close(); onChoose(item.id); }}>
                <span className="cv-add-icon" aria-hidden>{item.icon}</span>
                <span className="cv-add-copy"><strong>{item.label}</strong><small>{reason ?? item.description}</small></span>
              </button>
            );
          })}
          {shown.length === 0 && <p className="cx-menu-empty">Nenhum painel encontrado.</p>}
        </div>
      )}
    </Menu>
  );
}
