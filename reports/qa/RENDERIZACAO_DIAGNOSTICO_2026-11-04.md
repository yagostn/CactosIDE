# Diagnóstico de renderização em produção (terminal, Copilot CLI, Monaco) — 2026-11-04

Status da tarefa: **diagnóstico concluído, correção NÃO aplicada ao repositório, homologação PENDENTE.**
Motivo: o Codex editava os mesmos arquivos (terminal, fontes, editor, `tauri.conf.json`) durante a sessão; por decisão do usuário
trabalhei só com diagnóstico e testes, sem editar o repo. A correção foi comprovada em uma variante gerada por `--config`.

## Artefatos testados

| Item | Valor |
|---|---|
| App instalado `/Applications/Cactos IDE.app` | `dev.workflowide.desktop`, 0.2.0-alpha.1, binário 2026-11-04 13:31:36, sha `9e7b0e7e…` (idêntico ao bundle release do Codex; não foi substituído nem aberto) |
| HEAD | `9dffe2d` + mudanças não commitadas do Codex (80 arquivos) |
| Bundle de QA (quebrado) | `Cactos QA Render.app`, id `dev.cactoside.qa.render`, `tauri build --debug`, frontend de produção embutido (`tauri://localhost`), sha `46c2bcbf…` |
| Bundle de QA (corrigido) | `Cactos QA RenderFix.app`, id `dev.cactoside.qa.renderfix`, sha `28448cb1…`, mesma fonte do frontend; só muda `app.security.dangerousDisableAssetCspModification=["style-src"]` via `--config` |
| Ambiente | macOS, WKWebView, janela em monitor externo 2560×1080 (**dpr 1**); a tela Retina do usuário dá dpr 2 (não testado) |

Os bundles de QA foram lançados com `open -n` (ambiente do launchd, como o Finder). Dados isolados removidos ao final.

## Causa raiz (comprovada)

**A CSP de produção bloqueia estilos dinâmicos.** O Tauri injeta um *nonce* no `style-src` ao embutir o frontend; com nonce presente os
navegadores ignoram `'unsafe-inline'`. Em `tauri dev` (com `devUrl`) o Tauri não modifica a CSP, por isso funciona no desenvolvimento.

Prova no WKWebView de produção (`scripts/qa/probe-csp.js`):

| Teste | Build atual | Variante corrigida |
|---|---|---|
| `<style>` criado dinamicamente aplica? | **não** | sim |
| `setAttribute('style', …)` aplica? | **não** | sim |
| Violações de CSP | `style-src-elem`, `style-src-attr` | nenhuma |

Efeitos medidos:

- **Terminal (xterm, renderizador DOM)**: `.xterm-rows` fica com `font-family: Geist, ui-sans-serif…` e `16px` (herdado da página),
  enquanto o elemento de medição do xterm usa a pilha Meslo/Nerd. O xterm calcula a célula com uma fonte e desenha com outra
  (fonte proporcional): prompt p10k com quadrados (glifos PUA fora da fonte usada), bordas do Copilot desalinhadas, texto vazando das caixas.
  Após a correção: `font-family` = pilha Meslo, `12px`, spans com `letter-spacing` calculado pelo xterm.
- **Monaco**: todos os tokens têm a mesma cor (`mtk1`, `mtk16` → `oklch(0.97 0 0)`) e há **0 regras `.mtk*`**: syntax highlighting inexistente em produção.
  (Não revalidado na variante corrigida: PENDENTE.)
- Categoria A (dados): `Utf8Stream` já está no HEAD, usado nos caminhos local e SSH, com teste de caractere partido entre leituras. Não é a causa.
- Categoria B (fontes): Meslo e Symbols Nerd carregam (`document.fonts` → `loaded`) no app empacotado. Não é a causa do desalinhamento.
- Categoria C (geometria): `stty size` = `49 113` = `$COLUMNS` do xterm; `TERM=xterm-256color`, `LANG=en_US.UTF-8`. PTY e xterm sincronizados.
- Ícones do explorador: SVG inline (lucide), sem fonte nem CDN; renderizam no bundle.

## Correção proposta (por prioridade) — a aplicar pelo Codex

1. **`apps/desktop/src-tauri/tauri.conf.json`**: em `app.security` adicionar `"dangerousDisableAssetCspModification": ["style-src"]`
   (mantém `style-src 'self' 'unsafe-inline'`, que é a intenção declarada). Resolve terminal e, a verificar, Monaco.
   Alternativa mais restritiva: CSP com nonce próprio exigiria que xterm/Monaco o repassem (não suportado); não recomendada.
2. **Renderizador do xterm**: o `customGlyphs: true` é ignorado pelo renderizador DOM (documentado no typing do xterm). Resíduos visíveis
   mesmo com a CSP corrigida: linhas de box-drawing descontínuas (entrelinha 1.25) e largura de emoji/CJK divergente (Unicode v6).
   Adicionar `@xterm/addon-webgl` (fallback `@xterm/addon-canvas`) e `@xterm/addon-unicode11` (`terminal.unicode.activeVersion = '11'`,
   `allowProposedApi: true`). Requer instalar dependências (não feito: altera `package.json`/lockfile do Codex).
3. **Teste de regressão**: teste de build que falha se a CSP final de produção bloquear `<style>` dinâmico (ex.: ler `tauri.conf.json`
   e exigir `dangerousDisableAssetCspModification` ou `style-src` sem nonce).
4. **Monaco**: chamar `monaco.editor.remeasureFonts()` após `document.fonts.ready` (hoje não há chamada); validar highlighting após o item 1.
5. Remover o "truque" `fontFamily='monospace'` e o comentário sobre "canvas atlas" em `TerminalView.tsx` (o renderizador é DOM; o comentário está incorreto).

## Observações do ambiente

- O aplicativo auto-descobriu e listou `gasto_certo` num banco isolado; não foi escrito nada nele.
- O app abre sozinho uma sessão "Claude Code" ao detectar certos comandos digitados no terminal (`cli-agent-detection.ts`, código do Codex);
  isso interferiu em parte da automação e não foi investigado.

## Critérios de aceite

| Critério | Estado |
|---|---|
| Prompt zsh sem quadrados | **Comprovado na variante corrigida** (captura 3); app instalado: PENDENTE |
| Copilot CLI com bordas/menus alinhados | **Parcial**: quebrado reproduzido (captura 2); capturas da variante corrigida não concluídas por interferência da automação |
| Claude Code, Gemini, Codex em TUI | Claude Code renderizou correto na variante corrigida; Gemini (bloqueio de conta) e Codex: NÃO TESTADOS |
| Monaco com sintaxe e fonte | Falha reproduzida (captura 5); correção NÃO validada |
| Ícones de arquivos/pastas | Renderizam (SVG inline) |
| Redimensionar janela/painéis | NÃO TESTADO |
| dpr 2 (Retina) | NÃO TESTADO |
| Build instalado = comportamento do dev | PENDENTE: requer aplicar o patch e gerar novo build |
| RAM/CPU | NÃO MEDIDO nesta rodada |

Evidências: `reports/qa/assets/render/` (capturas) e `scripts/qa/probe-*.js`, `open-term.js`, `send.mjs`, `run.mjs` (sondas e roteiro de reprodução).
