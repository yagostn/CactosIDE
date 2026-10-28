"use client";

import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

export interface FaqItem {
  /** Used as the React key and the accordion value; falls back to `item-<index>`. */
  id?: string;
  question: ReactNode;
  answer: ReactNode;
}

export interface FaqProps
  extends Omit<ComponentProps<"section">, "title" | "defaultValue"> {
  eyebrow?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  items?: FaqItem[];
  /** "split" puts the header on the left and the questions on the right on large screens. */
  layout?: "stacked" | "split";
  /** "single" keeps one answer open at a time; "multiple" lets several stay open. */
  type?: "single" | "multiple";
  /** Item value(s) open on first render: an item's `id`, or `item-<index>`. */
  defaultValue?: string | string[];
  /** Shown under the header, e.g. a link to contact. Pass `null` to hide. */
  footer?: ReactNode;
}

const DEFAULT_ITEMS: FaqItem[] = [
  {
    id: "proprietario",
    question: "A Cactos é open-source?",
    answer:
      "Não. A Cactos IDE é um software proprietário voltado para desenvolvedores e arquitetado para ser local-first. O instalador desktop é distribuído sem custo mediante cadastro e autenticação de conta Cactos, porém o código-fonte da aplicação é privado.",
  },
  {
    id: "agentes",
    question: "Quais agentes e modelos de IA são suportados?",
    answer:
      "A Cactos suporta os principais agentes e ferramentas de CLI do mercado: Claude Code, Gemini CLI, Antigravity, OpenAI Codex e Grok. A IDE detecta automaticamente os binários disponíveis no seu PATH e integra sessões com PTY direto e histórico isolado.",
  },
  {
    id: "privacidade",
    question: "Preciso enviar meu código-fonte para a nuvem?",
    answer:
      "Não. O núcleo da Cactos opera 100% offline e local-first. O indexador de arquivos, o canvas espacial, as árvores de diff e as sessões de terminal executam nativamente na sua máquina. O código só transita para LLMs quando você aciona explicitamente um agente configurado.",
  },
  {
    id: "conflitos",
    question: "Como funciona a proteção contra conflitos entre múltiplos agentes?",
    answer:
      "Ao trabalhar com mais de um agente no mesmo repositório, a Cactos organiza cada fluxo em raias contextuais separadas com visualização em canvas espacial. O sistema gerencia as alterações através de snapshots atômicos de buffer, evitando que um agente sobrescreva inadvertidamente o arquivo aberto pelo outro.",
  },
  {
    id: "terminal",
    question: "O terminal integrado suporta comandos interativos e daemons?",
    answer:
      "Sim. A Cactos utiliza pseudo-terminais (PTY) reais do sistema operacional (Zsh, Bash, Fish ou PowerShell). Você pode rodar processos interativos (como htop, fzf, vim), dev servers com hot reload (Vite, Next, Turbopack) e monitorar saídas em tempo real sem emulação truncada.",
  },
  {
    id: "requisitos",
    question: "Quais são os sistemas operacionais suportados?",
    answer:
      "Temos instaladores nativos para macOS (Apple Silicon M1/M2/M3/M4 e Intel x64), Windows 10/11 (x64) e Linux (.deb para Debian/Ubuntu, .rpm para Fedora, além de AppImage e .tar.gz). Recomendamos ao menos 8 GB de RAM e 500 MB de armazenamento.",
  },
];

const DEFAULT_FOOTER = (
  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 text-xs text-[#718a74]">
    <span>Ainda tem dúvidas sobre o funcionamento?</span>
    <a
      href="#auth-dialog"
      onClick={(e) => {
        e.preventDefault();
        const dialog = document.getElementById("auth-dialog") as HTMLDialogElement | null;
        dialog?.showModal();
      }}
      className="text-[#43d99a] font-medium underline underline-offset-4 decoration-[#43d99a]/50 hover:text-[#67f0b2] hover:decoration-[#67f0b2] transition-colors outline-none cursor-pointer"
    >
      Fale com o suporte
    </a>
  </div>
);

/**
 * Componente FAQ (Perguntas Frequentes) estilizado no design dark obsidian & esmeralda da Cactos IDE.
 * Suporta layout split (cabeçalho à esquerda e accordion à direita) ou stacked,
 * tipos "single" ou "multiple", e abertura de itens padrão.
 */
export function Faq({
  eyebrow = "PERGUNTAS FREQUENTES",
  title = (
    <>
      Clareza antes <br />
      <span className="italic font-serif text-[#43d99a]">de instalar.</span>
    </>
  ),
  description = "Tudo o que você precisa saber sobre a arquitetura local-first, suporte a agentes de IA, privacidade e requisitos da Cactos IDE.",
  items = DEFAULT_ITEMS,
  layout = "split",
  type = "single",
  defaultValue,
  footer = DEFAULT_FOOTER,
  className,
  ...props
}: FaqProps) {
  const isSplit = layout === "split";

  return (
    <section
      className={cn(
        "relative z-10 w-full py-16 sm:py-24 lg:py-28 px-4 sm:px-6 lg:px-8",
        className,
      )}
      {...props}
    >
      <div className="max-w-6xl mx-auto">
        <div
          className={cn(
            "grid gap-10 lg:gap-16",
            isSplit ? "lg:grid-cols-12 items-start" : "max-w-3xl mx-auto",
          )}
        >
          {/* Header */}
          <div
            className={cn(
              "flex flex-col",
              isSplit
                ? "lg:col-span-5 lg:sticky lg:top-28 text-left"
                : "text-center items-center mb-8",
            )}
          >
            {eyebrow && (
              <div className="inline-flex items-center gap-2 text-[11px] font-mono font-semibold tracking-[0.16em] uppercase text-[#43d99a] mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-[#43d99a] animate-pulse" />
                {eyebrow}
              </div>
            )}

            {title && (
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[#f4f7f4] leading-[1.12] mb-4">
                {title}
              </h2>
            )}

            {description && (
              <p className="text-sm sm:text-base text-[#9aa69f] leading-relaxed mb-6 max-w-lg">
                {description}
              </p>
            )}

            {footer && (
              <div
                className={cn(
                  "pt-5 border-t border-[#1a3828]/60 mt-auto",
                  !isSplit && "justify-center",
                )}
              >
                {footer}
              </div>
            )}
          </div>

          {/* Accordion Questions */}
          <div className={cn(isSplit ? "lg:col-span-7" : "w-full")}>
            {type === "single" ? (
              <Accordion
                type="single"
                collapsible
                defaultValue={
                  typeof defaultValue === "string" ? defaultValue : undefined
                }
              >
                {items.map((item, index) => {
                  const val = item.id || `item-${index}`;
                  return (
                    <AccordionItem key={val} value={val}>
                      <AccordionTrigger>{item.question}</AccordionTrigger>
                      <AccordionContent>{item.answer}</AccordionContent>
                    </AccordionItem>
                  );
                })}
              </Accordion>
            ) : (
              <Accordion
                type="multiple"
                defaultValue={
                  Array.isArray(defaultValue)
                    ? defaultValue
                    : defaultValue
                      ? [defaultValue]
                      : undefined
                }
              >
                {items.map((item, index) => {
                  const val = item.id || `item-${index}`;
                  return (
                    <AccordionItem key={val} value={val}>
                      <AccordionTrigger>{item.question}</AccordionTrigger>
                      <AccordionContent>{item.answer}</AccordionContent>
                    </AccordionItem>
                  );
                })}
              </Accordion>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
