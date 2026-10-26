import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { openAppLink } from '../../lib/app-links';
import { parseMarkdown, type Inline } from './markdown';

function InlineText({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((node, index) => {
        if (node.kind === 'code') return <code key={index} className="chat-inline-code">{node.text}</code>;
        if (node.kind === 'bold') return <strong key={index}>{node.text}</strong>;
        if (node.kind === 'link') return <a key={index} href={node.href} onClick={(event) => { event.preventDefault(); if (node.href) void openAppLink(node.href); }} rel="noreferrer noopener">{node.text}</a>;
        return <span key={index}>{node.text}</span>;
      })}
    </>
  );
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <figure className="chat-code">
      <figcaption>
        <span>{lang || 'texto'}</span>
        <button type="button" onClick={() => void copy()} aria-label={copied ? 'Código copiado' : 'Copiar código'}>
          {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />} {copied ? 'Copiado' : 'Copiar'}
        </button>
      </figcaption>
      <pre><code>{text}</code></pre>
    </figure>
  );
}

/** Resposta do agente com markdown seguro e blocos de código copiáveis. */
export function MessageContent({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="chat-prose">
      {blocks.map((block, index) => {
        if (block.kind === 'code') return <CodeBlock key={index} lang={block.lang} text={block.text} />;
        if (block.kind === 'heading') { const Tag = `h${block.level + 2}` as 'h3' | 'h4' | 'h5'; return <Tag key={index}><InlineText nodes={block.inline} /></Tag>; }
        if (block.kind === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return <Tag key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}><InlineText nodes={item} /></li>)}</Tag>;
        }
        return <p key={index}><InlineText nodes={block.inline} /></p>;
      })}
    </div>
  );
}
