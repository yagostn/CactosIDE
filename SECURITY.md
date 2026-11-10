# Política de segurança

## Versões suportadas

| Versão | Suporte |
| --- | --- |
| `0.2.x-beta` | Correções de segurança durante o ciclo Beta |
| `0.1.x` e anteriores | Sem manutenção ativa |

## Como relatar

Não abra uma issue pública para uma vulnerabilidade ainda não corrigida. Use **Security → Report a vulnerability** no repositório, quando essa opção estiver disponível, ou contate o proprietário do repositório pelo GitHub de forma privada.

Inclua, sem dados reais de usuários:

- componente e versão afetados;
- impacto observado;
- passos mínimos para reprodução;
- pré-condições necessárias;
- sugestão de correção, se houver.

Não envie tokens, chaves, bancos locais, `.env`, arquivos de projeto ou dados pessoais. Use valores fictícios e remova metadados sensíveis de capturas e logs.

## Escopo

Relatos sobre o desktop Tauri, API, autenticação, updater, instaladores, landing page e workflows de release fazem parte do escopo. O código Rust deve validar caminhos, escopos e permissões antes de executar operações privilegiadas; a ausência dessa validação é tratada como defeito de segurança mesmo quando a interface não expõe o caminho.

Serviços de terceiros e os próprios CLIs de agentes seguem as políticas de segurança de seus fornecedores. Um problema de integração que exponha dados por comportamento da Cactos continua dentro do escopo.
