# Segurança

Relate vulnerabilidades de forma privada aos mantenedores antes de abrir uma issue pública. Não envie segredos, tokens ou dados de projetos ao relatar um problema.

O backend Rust deve validar caminhos, escopos e permissões antes de executar operações privilegiadas. A ausência de uma verificação de permissão é um defeito de segurança, mesmo que a interface não exponha o caminho.
