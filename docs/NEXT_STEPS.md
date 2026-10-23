# Próximos passos

1. Repetir pela janela Tauri a escrita Claude após o limite semanal reiniciar (reset em 25 de outubro às 02h); o host de mediação de permissões já está implementado e validado por testes de integração e compilação de release.
2. Configurar autenticação no Gemini CLI (`GEMINI_API_KEY` ou `~/.gemini/settings.json`) para validação de prompt real; o executável 0.65.0 já está instalado em `~/.local/bin/gemini` e seu adaptador está integrado ao backend Rust e à UI.
3. Validar criação de pull request em um repositório GitHub de teste.
4. Adicionar LSP por adaptadores e diagnósticos reais no Monaco.
