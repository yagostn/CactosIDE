# Próximos passos

1. Repetir pela janela Tauri a escrita Claude após o limite semanal reiniciar (reset em 25 de outubro às 02h); o host de mediação de permissões já está implementado e validado por testes de integração e compilação de release.
2. Configurar autenticação no Gemini CLI (`GEMINI_API_KEY` ou `~/.gemini/settings.json`) para validação de prompt real; o executável 0.65.0 já está instalado em `~/.local/bin/gemini` e seu adaptador está integrado ao backend Rust e à UI.
3. Configurar clientes OAuth oficiais e contas de teste para validar E2E GitHub Projects/Trello/Notion, incluindo expiração, revogação, paginação e rate limits.
4. Validar criação de pull request em um repositório GitHub de teste.
5. Validar o LSP local/remoto já integrado com servidores reais instalados nos ambientes.
6. Validar o DAP local/remoto com `debugpy`/`netcoredbg` instalados; Delve TCP e CodeLLDB continuam condicionados a transportes comprovados.
7. Executar os workflows de distribuição nos runners macOS arm64/Intel, Windows x64 e Linux x64; configurar assinatura/notarização/updater somente no ambiente seguro do mantenedor.
8. Usar o console administrativo para revisar rascunhos de release; a publicação, assinatura e distribuição continuam sendo executadas externamente pelo mantenedor autorizado.
9. No ambiente seguro do mantenedor, gerar a chave Tauri, configurar `CACTOS_UPDATER_PUBLIC_KEY` e `CACTOS_UPDATER_ENDPOINT` como variables públicas e `TAURI_SIGNING_PRIVATE_KEY` e sua senha como secrets; executar o workflow manual e revisar os artefatos antes da aprovação.
10. Servir o `updater.json` validado em HTTPS, testar uma versão anterior assinada em cada target disponível e confirmar download, assinatura, preservação do SQLite e reinício. Não habilitar Beta nem download automático enquanto não houver endpoint/canal e política cross-platform reais.
