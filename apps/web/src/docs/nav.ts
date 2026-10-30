/** Ordem e títulos da documentação. Cada `slug` corresponde a ./pages/<slug>.md. */
export type DocPage = { slug: string; title: string; description: string };
export type DocSection = { title: string; pages: DocPage[] };

export const DOC_SECTIONS: DocSection[] = [
  {
    title: 'Primeiros passos',
    pages: [
      { slug: 'introducao', title: 'Introdução', description: 'O que é a Cactos IDE e como ela organiza o trabalho com agentes de código.' },
      { slug: 'instalacao', title: 'Instalação', description: 'Baixe o instalador certo para o seu sistema e escolha entre os canais Stable e Alpha.' },
      { slug: 'primeiro-projeto', title: 'Primeiro projeto', description: 'Abra uma pasta, peça uma tarefa a um agente e revise o resultado.' },
    ],
  },
  {
    title: 'Usando a Cactos',
    pages: [
      { slug: 'canvas', title: 'Canvas', description: 'Monte o fluxo de trabalho com agentes, terminais, notas e outros painéis.' },
      { slug: 'chat', title: 'Chat', description: 'Converse com um agente instalado, anexe arquivos e retome conversas.' },
      { slug: 'terminal', title: 'Terminal', description: 'Use o shell do sistema em abas, no computador ou num servidor.' },
      { slug: 'git', title: 'Git e revisão', description: 'Revise alterações, faça commits e abra pull requests sem sair do app.' },
      { slug: 'tarefas', title: 'Tarefas', description: 'Traga issues e cartões do GitHub, Trello, Notion e outros para o projeto.' },
      { slug: 'atalhos', title: 'Atalhos de teclado', description: 'Os atalhos que aceleram o trabalho na Cactos.' },
    ],
  },
  {
    title: 'Agentes',
    pages: [
      { slug: 'agentes', title: 'Agentes compatíveis', description: 'Quais CLIs de IA a Cactos executa, quais apenas detecta e o que cada um exige.' },
      { slug: 'conectar-agentes', title: 'Conectar seus agentes', description: 'Instale, faça login e habilite os agentes que você quer usar.' },
      { slug: 'mcp', title: 'MCP Hub', description: 'Compartilhe servidores MCP entre os agentes do projeto.' },
    ],
  },
  {
    title: 'Ambientes',
    pages: [
      { slug: 'ssh', title: 'Servidores via SSH', description: 'Abra projetos e rode agentes e terminais num servidor remoto.' },
      { slug: 'ambiente', title: 'Ambiente e ferramentas', description: 'O que a Cactos detecta no seu computador e como usar essas informações.' },
      { slug: 'configuracoes', title: 'Configurações', description: 'Aparência, editor, terminal, agentes e demais ajustes do app.' },
    ],
  },
  {
    title: 'Conta e privacidade',
    pages: [
      { slug: 'conta', title: 'Conta Cactos', description: 'O que funciona sem conta e o que exige entrar.' },
      { slug: 'privacidade', title: 'Privacidade e dados', description: 'Onde ficam seus dados e o que a telemetria coleta.' },
    ],
  },
  {
    title: 'Ajuda',
    pages: [
      { slug: 'atualizacoes', title: 'Atualizações', description: 'Como a Cactos se atualiza e como mudar de canal.' },
      { slug: 'problemas-conhecidos', title: 'Problemas conhecidos', description: 'Limitações atuais e como contorná-las.' },
      { slug: 'perguntas', title: 'Perguntas frequentes', description: 'Respostas curtas para as dúvidas mais comuns.' },
    ],
  },
];
