import {
  Bell, Bot, Cloud, Code2, GitBranch, Info, Keyboard, MessageSquare, Palette,
  Mic, Plug, RefreshCw, Settings2, ShieldCheck, SquareTerminal, Users, FolderGit2,
  type LucideIcon,
} from 'lucide-react';
import { CanvasIcon } from '../shared/CanvasIcon';

export type SettingsScope = 'global' | 'host' | 'project';
export type SettingsCategoryId =
  | 'general' | 'appearance' | 'editor' | 'terminal' | 'shortcuts' | 'projects' | 'agents' | 'accounts' | 'mcp' | 'media'
  | 'canvas' | 'chat' | 'remote' | 'git' | 'notifications' | 'privacy' | 'updates' | 'about';

export type SettingsCategory = {
  id: SettingsCategoryId;
  label: string;
  title: string;
  description: string;
  group: 'Aplicativo' | 'Capacidades de IA' | 'Fluxos de trabalho' | 'Sistema';
  icon: LucideIcon | typeof CanvasIcon;
  scope: SettingsScope;
};

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  { id: 'general', label: 'Geral', title: 'Geral', description: 'Comportamento de abas, terminais e manutenção do aplicativo.', group: 'Aplicativo', icon: Settings2, scope: 'global' },
  { id: 'appearance', label: 'Aparência', title: 'Aparência', description: 'Tema, densidade e animações.', group: 'Aplicativo', icon: Palette, scope: 'global' },
  { id: 'editor', label: 'Editor', title: 'Editor', description: 'Tema do código, fonte, indentação e quebra de linha do editor.', group: 'Aplicativo', icon: Code2, scope: 'global' },
  { id: 'terminal', label: 'Terminal', title: 'Terminal', description: 'Tema, fonte e comportamento do terminal. Valem para todos os hosts.', group: 'Aplicativo', icon: SquareTerminal, scope: 'global' },
  { id: 'shortcuts', label: 'Atalhos', title: 'Atalhos de teclado', description: 'Atalhos atuais, agrupados e ajustados ao seu sistema operacional.', group: 'Aplicativo', icon: Keyboard, scope: 'global' },
  { id: 'projects', label: 'Projetos e worktrees', title: 'Projetos e worktrees', description: 'Como projetos e worktrees aparecem na sidebar.', group: 'Fluxos de trabalho', icon: FolderGit2, scope: 'global' },
  { id: 'agents', label: 'Agentes', title: 'Agentes de IA', description: 'Gerencie seus agentes, conexões, comandos e permissões.', group: 'Capacidades de IA', icon: Bot, scope: 'host' },
  { id: 'accounts', label: 'Contas de provedores', title: 'Contas de provedores', description: 'Conta Cactos e autenticação dos provedores usados pela IDE.', group: 'Capacidades de IA', icon: Users, scope: 'global' },
  { id: 'mcp', label: 'MCP Hub', title: 'MCP Hub', description: 'Servidores MCP centralizados, autorizados por agente e sincronizados com Claude e Codex.', group: 'Capacidades de IA', icon: Plug, scope: 'host' },
  { id: 'media', label: 'Voz e Mídia', title: 'Voz e Mídia', description: 'Microfone, transcrição, anexos de imagem e capturas de tela.', group: 'Capacidades de IA', icon: Mic, scope: 'global' },
  { id: 'canvas', label: 'Orquestração / Canvas', title: 'Orquestração e Canvas', description: 'Preferências do canvas multiagente.', group: 'Capacidades de IA', icon: CanvasIcon, scope: 'global' },
  { id: 'chat', label: 'Chat', title: 'Chat', description: 'Como conversas com agentes são abertas e mantidas.', group: 'Capacidades de IA', icon: MessageSquare, scope: 'project' },
  { id: 'remote', label: 'Remote SSH e hosts', title: 'Remote SSH e hosts', description: 'Conexões SSH usadas por projetos, terminais e clonagem.', group: 'Fluxos de trabalho', icon: Cloud, scope: 'global' },
  { id: 'git', label: 'Git e GitHub', title: 'Git e GitHub', description: 'Autenticação do GitHub CLI e avatares de repositórios.', group: 'Fluxos de trabalho', icon: GitBranch, scope: 'host' },
  { id: 'notifications', label: 'Notificações', title: 'Notificações', description: 'Avisos do aplicativo.', group: 'Sistema', icon: Bell, scope: 'global' },
  { id: 'privacy', label: 'Privacidade e segurança', title: 'Privacidade e segurança', description: 'Telemetria, dados locais e requisições externas opcionais.', group: 'Sistema', icon: ShieldCheck, scope: 'global' },
  { id: 'updates', label: 'Atualizações', title: 'Atualizações', description: 'Canal, verificação e instalação de novas versões.', group: 'Sistema', icon: RefreshCw, scope: 'global' },
  { id: 'about', label: 'Sobre', title: 'Sobre', description: 'Conheça o Cactos IDE.', group: 'Sistema', icon: Info, scope: 'global' },
];

export const SCOPE_LABEL: Record<SettingsScope, string> = { global: 'Global', host: 'Por host', project: 'Por projeto' };

export type SettingsEntry = { id: string; category: SettingsCategoryId; title: string; keywords: string };

/** Índice de busca: cada item corresponde a uma configuração/bloco real renderizado na categoria. */
export const SETTINGS_ENTRIES: SettingsEntry[] = [
  { id: 'confirm-close-terminal', category: 'general', title: 'Confirmar antes de fechar terminais em execução', keywords: 'terminal fechar confirmar processo sessão' },
  { id: 'confirm-delete-workspace', category: 'general', title: 'Confirmar antes de excluir um canvas', keywords: 'workspace canvas apagar excluir confirmação' },
  { id: 'tab-order', category: 'general', title: 'Ordem das abas', keywords: 'recentes alfabética manual organizar tabs' },
  { id: 'preview-tabs', category: 'general', title: 'Abas de prévia', keywords: 'preview arquivo reutilizar aba fixar' },
  { id: 'auto-save', category: 'general', title: 'Salvamento automático', keywords: 'autosave salvar editor arquivo' },
  { id: 'review-onboarding', category: 'general', title: 'Rever introdução e personalização', keywords: 'onboarding boas-vindas assistente primeira execução personalizar' },
  { id: 'reset-preferences', category: 'general', title: 'Restaurar preferências padrão', keywords: 'resetar redefinir padrão' },
  { id: 'mcp-hub', category: 'mcp', title: 'MCP Hub: servidores MCP', keywords: 'mcp servidor model context protocol ferramentas stdio http streamable catálogo' },
  { id: 'mcp-import', category: 'mcp', title: 'Importar MCPs do Claude Code e do Codex', keywords: 'importar mcp claude codex config sincronizar backup restaurar' },
  { id: 'media-mic', category: 'media', title: 'Microfone e dispositivo de entrada', keywords: 'voz microfone áudio gravar dispositivo entrada permissão push-to-talk' },
  { id: 'media-stt', category: 'media', title: 'Transcrição de voz', keywords: 'transcrição voz whisper idioma ditado falar texto' },
  { id: 'media-attach', category: 'media', title: 'Anexos de imagem e capturas de tela', keywords: 'imagem anexo foto colar arrastar screenshot captura tela região png jpeg formatos tamanho' },
  { id: 'theme', category: 'appearance', title: 'Tema', keywords: 'cores dark escuro claro preto total obsidian daylight' },
  { id: 'language', category: 'appearance', title: 'Idioma', keywords: 'idioma língua português inglês' },
  { id: 'density', category: 'appearance', title: 'Densidade', keywords: 'compacta confortável espaçamento' },
  { id: 'motion', category: 'appearance', title: 'Animações', keywords: 'movimento reduzir motion' },
  { id: 'editor-theme', category: 'editor', title: 'Tema do código', keywords: 'tema cores syntax código dracula one dark github tokyo nord monokai solarized catppuccin gruvbox ayu palenight night owl rose pine' },
  { id: 'editor-font', category: 'editor', title: 'Fonte do editor', keywords: 'fonte font monaco' },
  { id: 'editor-size', category: 'editor', title: 'Tamanho da fonte do editor', keywords: 'tamanho font size' },
  { id: 'tab-size', category: 'editor', title: 'Tamanho da tabulação', keywords: 'tab indentação espaços' },
  { id: 'word-wrap', category: 'editor', title: 'Quebra de linha', keywords: 'word wrap' },
  { id: 'ligatures', category: 'editor', title: 'Ligaduras', keywords: 'ligatures fonte' },
  { id: 'terminal-theme', category: 'terminal', title: 'Tema do terminal', keywords: 'preto branco cinza personalizado cores ansi cursor seleção fundo' },
  { id: 'terminal-font', category: 'terminal', title: 'Fonte do terminal', keywords: 'font monoespaçada família' },
  { id: 'terminal-size', category: 'terminal', title: 'Tamanho da fonte do terminal', keywords: 'tamanho font size' },
  { id: 'terminal-line-height', category: 'terminal', title: 'Altura da linha do terminal', keywords: 'line height espaçamento' },
  { id: 'terminal-cursor', category: 'terminal', title: 'Cursor piscante', keywords: 'cursor blink' },
  { id: 'terminal-scrollback', category: 'terminal', title: 'Scrollback do terminal', keywords: 'histórico linhas buffer' },
  { id: 'terminal-global-cwd', category: 'terminal', title: 'Diretório inicial do terminal global', keywords: 'pasta home cwd flutuante' },
  { id: 'terminal-shell', category: 'terminal', title: 'Shell padrão', keywords: 'zsh bash powershell' },
  { id: 'shortcuts-list', category: 'shortcuts', title: 'Lista de atalhos', keywords: 'teclado keybindings comandos' },
  { id: 'sidebar-layout', category: 'projects', title: 'Layout dos cartões da sidebar', keywords: 'worktree cartão compacto detalhado agrupar filtros' },
  { id: 'project-order', category: 'projects', title: 'Ordenar worktrees', keywords: 'projetos recentes atividade nome' },
  { id: 'hide-default-branch', category: 'projects', title: 'Ocultar branch principal', keywords: 'worktree branch principal esconder' },
  { id: 'hide-detached-head', category: 'projects', title: 'Ocultar worktrees sem branch', keywords: 'detached head desanexado' },
  { id: 'agent-sandbox', category: 'agents', title: 'Permissão padrão das novas conversas', keywords: 'somente leitura escrita sandbox acesso segurança' },
  { id: 'agents-detected', category: 'agents', title: 'Agentes detectados', keywords: 'codex claude gemini cli instalado' },
  { id: 'account', category: 'accounts', title: 'Conta Cactos', keywords: 'login perfil avatar usuário' },
  { id: 'canvas-snap', category: 'canvas', title: 'Encaixar à grade', keywords: 'snap grid canvas' },
  { id: 'canvas-minimap', category: 'canvas', title: 'Minimapa', keywords: 'minimap canvas' },
  { id: 'chat-enter', category: 'chat', title: 'Enter envia a mensagem', keywords: 'enter shift teclado enviar composer' },
  { id: 'chat-info', category: 'chat', title: 'Conversas e agentes', keywords: 'chat histórico streaming' },
  { id: 'ssh', category: 'remote', title: 'Conexões SSH', keywords: 'ssh host vps remoto chave' },
  { id: 'github-auth', category: 'git', title: 'GitHub CLI', keywords: 'gh autenticação github login' },
  { id: 'github-avatars', category: 'git', title: 'Avatares de repositórios GitHub', keywords: 'avatar owner organização foto privacidade' },
  { id: 'notifications-info', category: 'notifications', title: 'Notificações do aplicativo', keywords: 'avisos alertas' },
  { id: 'telemetry', category: 'privacy', title: 'Telemetria mínima e opcional', keywords: 'dados uso privacidade' },
  { id: 'vscode-import', category: 'privacy', title: 'Importar configurações do VS Code', keywords: 'vscode importar settings' },
  { id: 'updater', category: 'updates', title: 'Atualizações do aplicativo', keywords: 'versão canal beta estável instalar' },
];

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function searchSettings(query: string): SettingsEntry[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return SETTINGS_ENTRIES.filter((entry) => {
    const haystack = normalize(`${entry.title} ${entry.keywords} ${SETTINGS_CATEGORIES.find((category) => category.id === entry.category)?.label ?? ''}`);
    return terms.every((term) => haystack.includes(term));
  });
}
