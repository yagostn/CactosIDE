# Problemas conhecidos

- A restauração inicial de painéis persistidos ainda não está ligada ao carregamento do canvas.
- O fallback no navegador permite desenvolvimento visual, mas não executa comandos Tauri.
- A política CSP está temporariamente nula para a fundação; deve ser endurecida antes de distribuição.
- O empacotamento DMG depende de um dispositivo de imagem funcional no macOS; o build do `.app` continua disponível.
