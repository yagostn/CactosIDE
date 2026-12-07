# Avisos de licenças de terceiros — Cactos IDE

Este documento acompanha a proposta de distribuição Open Source da Cactos IDE. Ele identifica dependências e ativos de terceiros conhecidos e aponta as obrigações de aviso e redistribuição. Cada componente mantém sua licença original; a licença do código Cactos não substitui nem relicencia esses componentes.

> **Estado da licença do código Cactos:** o repositório contém o texto GNU GPL versão 3. `GPL-3.0-only` foi registrado nos manifests como proposta SPDX, condicionada à confirmação documentada de que o titular detém os direitos e aprova essa escolha. Até essa confirmação e a resolução das pendências marcadas neste documento, não se declara conformidade jurídica integral.

## Fontes de inventário

Os inventários completos das versões resolvidas pelos lockfiles estão em [`LICENSES/npm-dependency-inventory.json`](LICENSES/npm-dependency-inventory.json) e [`LICENSES/cargo-dependency-inventory.json`](LICENSES/cargo-dependency-inventory.json). Cada registro contém nome, versão, licença declarada, autor quando publicado pelo upstream, origem e referência direta quando identificável. Foram gerados a partir de `pnpm-lock.yaml`, manifests workspace e `Cargo.lock`/`cargo metadata`; incluem dependências transitivas. Pacotes usados diretamente são diferenciados de transitivos e, no Cargo, da categoria runtime/build/dev informada pelos metadados.

O inventário npm atual contém 454 versões travadas (53 linhas correspondem a pacotes diretamente referenciados), consultadas no registry npm, sem falha de metadados. A maioria declara MIT, Apache-2.0, ISC ou BSD; exceções relevantes incluem GSAP (licença Standard restrita), MPL-2.0, CC-BY-4.0 e expressões de licença dupla. O inventário Cargo contém 658 crates de terceiros (29 dependências diretas); predominam MIT, Apache-2.0, BSD e Zlib, com MPL-2.0, Unicode-3.0 e CDLA Permissive 2.0 entre as demais licenças. Os lockfiles são a fonte para a versão efetivamente resolvida; dependências só de desenvolvimento/teste não são necessariamente embarcadas no produto.

## Dependências por distribuição

| Área | Componentes e uso | Observações de distribuição |
|---|---|---|
| Desktop — runtime web | React, Monaco Editor, xterm, Radix, TanStack Query, Tauri JS plugins, React Hook Form, Zod, Zustand, Lucide, React Icons, XYFlow e addons | Versões e licenças de todas as dependências diretas e transitivas em `npm-dependency-inventory.json`. O frontend compilado é incorporado à aplicação Tauri. |
| Landing page — runtime web | React, Framer Motion, GSAP, Lucide, React Icons, Marked, Tailwind e componentes Radix/Paper | Versões e licenças no inventário npm. GSAP está em uso no código e é potencialmente incompatível com a proposta GPL sem revisão/alternativa. |
| API — runtime | `pg` | Backend Node.js; MIT conforme metadados do pacote. Serviços de terceiros acessados pela API não são dependências redistribuídas do Cactos. |
| JavaScript — desenvolvimento/teste | Vite, TypeScript, Tauri CLI, ESLint, Vitest, Testing Library, PGlite e plugins de build | Mantidos no lockfile para reprodutibilidade; não presumir inclusão no instalador. |
| Desktop — Rust/Tauri | Tauri e plugins, Tokio, SQLx, portable-pty, serde, notify, tracing e crates indiretas | Versão, autor, licença e origem de cada crate em `cargo-dependency-inventory.json`. Crates de build, testes e alvos não suportados podem não compor todos os instaladores. |
| Ativos | Logos de provedores, Geist, Meslo Nerd Font e Symbols Nerd Font | Inventário e status detalhados abaixo. Marcas continuam sendo propriedade de seus titulares. |
| Serviços externos | OAuth/GitHub e APIs de integrações; Google Fonts e Fontshare | Não são redistribuídos como bibliotecas pelo aplicativo; termos de serviço, privacidade e termos próprios de cada fonte ainda se aplicam. |

## Componentes que exigem tratamento específico

### GSAP — licença restrita, pendência de compatibilidade

A landing declara `gsap@3.15.1`; `cactos-modes.tsx` importa GSAP, Flip e ScrollTrigger e `gsap-card-flip.tsx` importa GSAP e Flip. A licença Standard atual permite determinados usos em websites e aplicações digitais, mas contém restrições de escopo e não é uma licença open source aprovada pela OSI. A aplicação web envia o bundle aos navegadores, logo o componente é distribuído nesse artefato.

Plano de migração por componente, sujeito a aprovação e comparação visual:

1. `apps/web/src/components/ui/gsap-card-flip.tsx`: usar `layout`/`AnimatePresence` da dependência `framer-motion` já presente (MIT conforme o inventário npm) para transições de posição e entrada/saída; aplicar CSS ou Web Animations API à opacidade e ao fade da legenda. Validar duração/easing, largura do palco, rotação/reordenação, comportamento móvel e `prefers-reduced-motion`.
2. `apps/web/src/components/ui/cactos-modes.tsx`: mapear chamadas `Flip` para animação de layout do Motion ou Web Animations API; mapear os gatilhos `ScrollTrigger` para `IntersectionObserver` com limiares equivalentes e classes CSS/WAAPI. Preservar cada seção, sincronização de scroll, responsividade e desligamento de observers/listeners no teardown.
3. Interações simples de opacidade/transformação podem usar CSS transitions/keyframes; os SVGs com `<animateMotion>` são animação SMIL nativa e não dependem do GSAP. Manter os elementos, duração e respeito a movimento reduzido.

Antes de migrar, inventariar seletores, timelines, callbacks, pins e estados de layout usados nos dois componentes e registrar capturas de referência nos breakpoints suportados. A troca deve ser testada por componente e comparada visualmente; **nenhuma substituição foi feita nesta tarefa**. Alternativamente, obter parecer/licença escrita que cubra a distribuição pretendida e a relação com GPL.

### Fontes locais do desktop

| Arquivo | Versão/hash local | Licença/origem | Situação |
|---|---|---|---|
| `geist-latin.woff2`, `geist-latin-ext.woff2`, `geist-mono-latin.woff2`, `geist-mono-latin-ext.woff2` | Builds incluídos sem metadado de versão; SHA-256 respectivamente `1b5ebfb3a01a97343ac96873e6d59a8cb285c66012b6a1ac509cb2765e995ba8`, `f7604a53a00250f66db4b47dd44327ce2a43f6edec850d5217bb80238819efdd`, `b7ac144b394cbd81052d6397ec0c33397977b1d7e9bc095e744e652a378c6fb3`, `7d5609538a79545ec945e019771ed562e2c65a6c1c3c4ccc4ea34372e277c396` | Geist, SIL Open Font License 1.1; texto em `LICENSES/SIL-OFL-1.1.txt` | Incluído no bundle desktop; preserve OFL e avisos. Os nomes reservados e regras de modificação da OFL aplicam-se. |
| `MesloLGMNerdFontMono-Regular.ttf` | Versão font table `79298`; SHA-256 `35c4453cc6d0861e505b62fc7039b3fb8db9966ed75fd13dda2115e2ca94c7f7` | Meslo LG upstream v1.21, base sob Apache-2.0; Nerd Fonts identifica a variante patched por `opeik` e descreve Meslo LG como customização de Menlo | O upstream identifica os conjuntos e versões usados no Meslo Nerd Font, incluindo Font Logos 1.3.0 como sem licença, além de glyphs CC BY 4.0, MIT, Apache-2.0 e OFL 1.1. O arquivo local não tem tag/release ou receita de patch verificável; não é possível provar que seu conteúdo é idêntico a um release nem determinar o subconjunto de glifos. Não há prova binário → release/tag → conjunto exato de glyphs. Pendência bloqueadora para redistribuição até validar hash e cadeia de licenças ou substituir por fontes/símbolos verificáveis.
| `SymbolsNerdFontMono-Regular.ttf` | Versão font table `65536`; SHA-256 `f0f624d9b474bea1662cf7e862d44aebe1ae1f6c7f9cb7a0ca5d0e5ac9561c60` | Binário local acompanhado de `SymbolsNerdFont-LICENSE.txt` (MIT, atribuído a Ryan L. McIntyre); Nerd Fonts documenta os conjuntos atuais | Não foi possível vincular o hash a uma versão/tag. O README upstream de Symbols Only lista conjuntos sob CC-BY-4.0, MIT, Apache-2.0 e OFL 1.1, e Font Logos 1.3.0 como “unlicensed”. A licença MIT incluída não cobre automaticamente todos os glyphs incorporados. Pendência bloqueadora até relacionar os conjuntos ao binário local.

O `fc-query` confirmou os intervalos de charset do arquivo Symbols: `23fb–23fe`, `2630`, `2665`, `26a1`, `276c–2771`, `2b58`, `e000–e00a`, `e0a0–e0a3`, `e0b0–e0c8`, `e0ca`, `e0cc–e0d2`, `e0d4`, `e0d6–e0d7`, `e200–e2a9`, `e300–e3e3`, `e5fa–e6b8`, `e700–e8ef`, `ea60–ea88`, `ea8a–ea8c`, `ea8f–eac7`, `eac9`, `eacc–eb09`, `eb0b–eb4e`, `eb50–ec1e`, `ed00–efce`, `f000–f381`, `f400–f533`, `f0001–f1af0`. A faixa sozinha não determina a licença: é preciso mapear o código de glyph aos projetos-fontes e respeitar atribuições separadas. Se não for possível provar a cadeia do binário local, alternativas verificáveis propostas — sem alteração nesta etapa — são usar Geist Mono ou JetBrains Mono sob OFL 1.1 e fornecer apenas os símbolos de terminal necessários de conjuntos identificados MIT/OFL, excluindo Font Logos, ou gerar um Symbols Only de tag fixada com o subconjunto licenciado documentado. O desenho do prompt e os fallbacks atuais precisam de comparação visual antes de aprovar qualquer substituição.

### Fontes remotas da landing

- **General Sans:** CSS atual obtido da API Fontshare em tempo de carregamento da LP. A página oficial da família não expõe o texto da licença na resposta sem JavaScript. Fontshare oferece famílias OFL e sob ITF Free Font License; fontes secundárias atuais identificam General Sans como ITF FFL, mas não foi possível confirmar diretamente no conteúdo oficial a licença da família/edição CSS usada aqui. Não afirmar que é OFL nem vendorizá-la. Obter e arquivar os termos da edição servida e confirmar que a modalidade API cobre o uso. Se não for possível, alternativa proposta: Geist (já usada no desktop, SIL OFL 1.1 verificável) ou outra fonte OFL aprovada. Nenhuma troca foi feita.
- **JetBrains Mono:** carregado do Google Fonts; o upstream licencia a fonte sob SIL OFL 1.1. [Upstream oficial JetBrains Mono](https://github.com/JetBrains/JetBrainsMono). Como está sendo entregue pelo provedor, não é binário empacotado localmente; se passar a ser vendorizada, incluir OFL e copyright.

### Ícones e marcas

`apps/desktop/public/logos/NOTICE.txt` e `apps/web/public/logos/NOTICE.txt` declaram que os SVGs derivados de `@lobehub/icons-static-svg@1.101.0` são MIT e que `mcp-supabase.svg` deriva de Simple Icons `16.36.0` sob CC0. Os arquivos recoloridos/modificados e os nomes de marcas estão listados nesses notices. Os textos completos MIT e CC0 estão em `LICENSES/`; a origem, o caminho upstream e o hash local constam em `LICENSES/svg-asset-inventory.json`. A geometria do caminho de `mcp-supabase.svg` foi confirmada contra Simple Icons 16.36.0; Simple Icons esclarece que a licença da arte não licencia as marcas. Os SVGs Claude/OpenAI/Gemini devem permanecer somente identificadores dos produtos e sem sugerir endosso.

Antes da release, validar o mapeamento arquivo → upstream/versão → licença, pois os SVGs de logotipos foram copiados para o repositório e seus nomes nem sempre permitem identificar o upstream exato. Preservar o notice e as marcas de copyright, e adicionar os avisos da fonte upstream quando encontrados.

### Expressões SPDX adicionais e obrigações

Os inventários preservam as expressões declaradas pelos manifests upstream e incluem `license_review_status`; não convertem expressões ambíguas em uma escolha feita pelo Cactos. Em `A OR B`, o upstream permite escolher uma licença; a escolha de distribuição deve ser registrada por versão. Para `Apache-2.0 OR BSL-1.0` (por exemplo, `ryu`) e `Apache-2.0 OR BSL-1.0 OR MIT` (por exemplo, `wasite` e `whoami`), pode-se selecionar Apache-2.0 ou MIT e cumprir os avisos dessa escolha. A BSL 1.0 exige preservar copyright e texto completo em cópias/obras derivadas, exceto distribuição somente como código objeto executável gerado por processador de linguagem.

`LGPL-2.1-or-later` aparece como alternativa em `r-efi`; `cargo tree` não seleciona esse crate nos alvos desktop macOS, Windows ou Linux verificados, e há alternativas MIT/Apache. Não há evidência de código LGPL selecionado nos binários desktop atuais. Se um alvo EFI for distribuído, registrar a opção escolhida; caso LGPL-2.1 seja escolhida, incluir avisos/licença, fonte da biblioteca e modificações, e cumprir condições de relink da seção 6, incluindo arquivos objeto quando exigidos pela forma de ligação.

`MIT-0` não exige atribuição própria. `Zlib` proíbe falsear a origem, exige identificar versões alteradas e preservar o aviso em distribuições de código-fonte. Algumas expressões oferecem MIT/Apache como alternativa; `foldhash` e `zlib-rs` declaram somente Zlib. O inventário não registra uma seleção formal por crate; isso continua pendente antes da liberação. Foram identificadas 32 expressões Cargo com separador `/` em vez de operador SPDX `OR`/`AND` (por exemplo `MIT/Apache-2.0` e `Unlicense/MIT`); elas foram preservadas sem normalização e marcadas para confirmação no upstream. A entrada GSAP do inventário npm usa um rótulo de licença Standard restrita, não um identificador SPDX. As demais expressões npm/Cargo foram mantidas como declaradas, inclusive `WITH LLVM-exception` e conjunções de licenças; a auditoria não interpreta um `OR` como licença já selecionada.

## Textos de licença incluídos

`LICENSES/` contém cópias dos textos SPDX/oficiais identificados na auditoria: GPL-3.0-only (cópia do `LICENSE` raiz), MIT, MIT-0, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Unlicense, BlueOak-1.0.0, BSL-1.0, LGPL-2.1-or-later, Zlib, LLVM-exception, MPL-2.0, SIL OFL-1.1, CC0-1.0, CC-BY-4.0, Unicode-3.0 e CDLA-Permissive-2.0. Os inventários JSON associam as expressões declaradas e exceções aos textos correspondentes; `LICENSES/LICENSE-SOURCES.md` registra a origem dos textos. Eles são metadados de auditoria, não substitutos dos avisos exigidos pelos titulares.

Para componentes Apache-2.0, MPL, CC-BY e CDLA, preservar ainda os `NOTICE`, modificações e atribuições específicas do upstream se existirem. Em expressões com alternativas, a licença efetivamente usada deve ser uma opção permissiva declarada pelo componente e a escolha precisa ser consistente com o código redistribuído.

## GPL, avisos no produto e código-fonte correspondente

O `LICENSE` da raiz contém o texto GPLv3. Quando o titular confirmar `GPL-3.0-only`, manter o texto junto aos instaladores e disponibilizar no produto em **Configurações → Sobre → Licenças e código-fonte**. O menu deve apontar para este aviso, para a licença e para o código-fonte da versão correspondente.

Para cada instalador binário publicado, a página/release oficial precisa apontar para o tag ou commit exato do código-fonte correspondente, incluindo fontes, arquivos de build/empacotamento e lockfiles necessários à reconstrução, e não apenas para `main`. Se binários forem publicados em repositório de releases separado, disponibilizar os links de fonte e avisos na mesma página de release. Atualizar o link do app para o tag imutável da release assim que a automação de publicação definir o identificador final. Cumprir a GPLv3 seção 6 e demais condições aplicáveis ao método de distribuição.

## Pendências para liberação

1. Confirmação do titular sobre controle autoral e escolha `GPL-3.0-only`; os manifests devem refletir essa aprovação registrada.
2. Decidir/substituir GSAP ou obter revisão legal da licença e distribuição combinada.
3. Provar origem, versão, patch e conjunto de glifos dos dois arquivos Nerd Fonts; substituir se a cadeia de direitos não puder ser demonstrada.
4. Confirmar a licença específica de General Sans no Fontshare e fixar versão/condições ou migrar para fonte OFL vendorizada.
5. Completar atribuição por arquivo para todos os SVGs de terceiros, incluindo versão upstream e modificações.
6. Fixar cada release com link de código-fonte exato e incluir avisos nas páginas dos instaladores.

## Referências oficiais

- [GNU GPLv3](https://www.gnu.org/licenses/gpl-3.0.html)
- [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)
- [Mozilla Public License 2.0](https://www.mozilla.org/en-US/MPL/2.0/)
- [Geist e sua licença](https://github.com/vercel/geist-font)
- [Auditoria de licenças Nerd Fonts](https://github.com/ryanoasis/nerd-fonts/blob/master/license-audit.md)
- [Fontshare — General Sans](https://www.fontshare.com/fonts/general-sans)
- [Fontshare — licenças](https://www.fontshare.com/licenses)
- [Boost Software License 1.0](https://www.boost.org/LICENSE_1_0.txt)
- [GNU LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt)
- [MIT No Attribution (MIT-0)](https://opensource.org/license/mit-0)
- [Zlib License](https://zlib.net/zlib_license.html)
- [Exceção LLVM no SPDX](https://spdx.org/licenses/LLVM-exception.html)
- [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono)
- [Nerd Fonts — README Meslo](https://github.com/ryanoasis/nerd-fonts/blob/master/patched-fonts/Meslo/README.md)
- [Nerd Fonts — README Symbols Only](https://github.com/ryanoasis/nerd-fonts/tree/master/patched-fonts/NerdFontsSymbolsOnly)
- [Nerd Fonts — licença dos glifos](https://github.com/ryanoasis/nerd-fonts/blob/master/license-audit.md)
- [Motion (Framer Motion)](https://github.com/motiondivision/motion)
- [Simple Icons](https://github.com/simple-icons/simple-icons)
