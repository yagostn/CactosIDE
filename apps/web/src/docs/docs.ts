/**
 * Documentação em /docs/<página>. O conteúdo fica em ./pages/<slug>.md (Markdown) e a
 * ordem/títulos em ./nav.ts. Este módulo monta o layout (barra lateral, artigo, índice
 * "Nesta página"), a busca e a navegação entre páginas sem recarregar.
 */
import { Marked } from 'marked';
import { DOC_SECTIONS, type DocPage } from './nav';
import './docs.css';

const sources = import.meta.glob('./pages/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const marked = new Marked({ gfm: true });

const PAGES: Array<DocPage & { section: string }> = DOC_SECTIONS.flatMap((section) =>
  section.pages.map((page) => ({ ...page, section: section.title })),
);
const DEFAULT_SLUG = PAGES[0].slug;
/** Título da landing, restaurado quando o "voltar" do navegador sai da documentação. */
const SITE_TITLE = document.title;

function source(slug: string): string | null {
  return sources[`./pages/${slug}.md`] ?? null;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

/* ───────── Busca ───────── */

type SearchEntry = { slug: string; title: string; section: string; text: string; headings: Array<{ id: string; text: string }> };
let searchIndex: SearchEntry[] | null = null;

function buildSearchIndex(): SearchEntry[] {
  if (searchIndex) return searchIndex;
  const parser = new DOMParser();
  searchIndex = PAGES.map((page) => {
    const doc = parser.parseFromString(String(marked.parse(source(page.slug) ?? '')), 'text/html');
    const headings = Array.from(doc.querySelectorAll('h2, h3')).map((h) => ({ id: slugify(h.textContent ?? ''), text: h.textContent ?? '' }));
    return { slug: page.slug, title: page.title, section: page.section, text: (doc.body.textContent ?? '').replace(/\s+/g, ' '), headings };
  });
  return searchIndex;
}

function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function search(query: string): Array<{ slug: string; title: string; section: string; hash: string; snippet: string }> {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return buildSearchIndex()
    .map((entry) => {
      const title = normalize(entry.title);
      const text = normalize(entry.text);
      if (!terms.every((term) => title.includes(term) || text.includes(term))) return null;
      const score = terms.reduce((sum, term) => sum + (title.includes(term) ? 10 : 0) + (text.split(term).length - 1), 0);
      const heading = entry.headings.find((h) => terms.some((term) => normalize(h.text).includes(term)));
      const at = text.indexOf(terms[0]);
      const start = Math.max(0, at - 50);
      const snippet = at >= 0 ? `${start ? '…' : ''}${entry.text.slice(start, start + 130).trim()}…` : entry.text.slice(0, 130);
      return { score, slug: entry.slug, title: heading ? `${entry.title}: ${heading.text}` : entry.title, section: entry.section, hash: heading ? `#${heading.id}` : '', snippet };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

/* ───────── Render ───────── */

const ICON_SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const ICON_MENU = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
const CALLOUTS: Record<string, string> = { NOTE: 'Nota', TIP: 'Dica', WARNING: 'Atenção', IMPORTANT: 'Importante' };

function sidebarHtml(current: string): string {
  return DOC_SECTIONS.map(
    (section) => `<div class="doc-nav-group"><p>${section.title}</p>${section.pages
      .map((page) => `<a href="/docs/${page.slug}" data-doc-link${page.slug === current ? ' aria-current="page"' : ''}>${page.title}</a>`)
      .join('')}</div>`,
  ).join('');
}

function pagerHtml(index: number): string {
  const prev = PAGES[index - 1];
  const next = PAGES[index + 1];
  const card = (page: DocPage | undefined, label: string, cls: string) =>
    page ? `<a class="doc-pager-card ${cls}" href="/docs/${page.slug}" data-doc-link><small>${label}</small><b>${page.title}</b></a>` : '<span></span>';
  return `<nav class="doc-pager" aria-label="Páginas vizinhas">${card(prev, 'Anterior', 'is-prev')}${card(next, 'Próxima', 'is-next')}</nav>`;
}

/** Ajusta o HTML gerado pelo Markdown: ids nos títulos, avisos, figuras e botão de copiar código. */
function enhanceArticle(article: HTMLElement): Array<{ id: string; text: string; level: number }> {
  const toc: Array<{ id: string; text: string; level: number }> = [];
  const used = new Set<string>();
  article.querySelectorAll<HTMLElement>('h2, h3').forEach((heading) => {
    let id = slugify(heading.textContent ?? '');
    while (used.has(id)) id += '-2';
    used.add(id);
    heading.id = id;
    heading.insertAdjacentHTML('beforeend', `<a class="doc-anchor" href="#${id}" aria-label="Link para esta seção">#</a>`);
    toc.push({ id, text: heading.textContent?.replace(/#$/, '') ?? '', level: heading.tagName === 'H2' ? 2 : 3 });
  });
  article.querySelectorAll('blockquote').forEach((quote) => {
    const first = quote.querySelector('p');
    const match = first?.innerHTML.match(/^\[!(NOTE|TIP|WARNING|IMPORTANT)\]\s*/);
    if (!first || !match) return;
    first.innerHTML = first.innerHTML.slice(match[0].length);
    const box = document.createElement('div');
    box.className = `doc-callout is-${match[1].toLowerCase()}`;
    box.innerHTML = `<b>${CALLOUTS[match[1]]}</b>${quote.innerHTML}`;
    quote.replaceWith(box);
  });
  article.querySelectorAll('p > img:only-child').forEach((img) => {
    const figure = document.createElement('figure');
    figure.className = 'doc-figure';
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    figure.append(img.cloneNode());
    if (img.getAttribute('title')) figure.insertAdjacentHTML('beforeend', `<figcaption>${escapeHtml(img.getAttribute('title')!)}</figcaption>`);
    img.parentElement!.replaceWith(figure);
  });
  article.querySelectorAll('pre').forEach((pre) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'doc-copy';
    button.textContent = 'Copiar';
    button.addEventListener('click', () => {
      void navigator.clipboard?.writeText(pre.querySelector('code')?.textContent ?? '').then(() => {
        button.textContent = 'Copiado';
        window.setTimeout(() => (button.textContent = 'Copiar'), 1600);
      });
    });
    pre.append(button);
  });
  article.querySelectorAll('table').forEach((table) => {
    const wrap = document.createElement('div');
    wrap.className = 'doc-table';
    table.replaceWith(wrap);
    wrap.append(table);
  });
  return toc;
}

let dispose: (() => void) | null = null;

/**
 * Renderiza /docs ou /docs/<slug>. `fallback` é chamado quando a navegação
 * (voltar/avançar do navegador) sai da documentação.
 */
export function renderDocsRoute(root: HTMLElement, fallback: () => void): void {
  dispose?.();
  const cleanups: Array<() => void> = [];
  dispose = () => cleanups.forEach((fn) => fn());

  const requested = window.location.pathname.replace(/^\/docs\/?/, '').replace(/\/$/, '') || DEFAULT_SLUG;
  const index = PAGES.findIndex((page) => page.slug === requested);
  const page = PAGES[index];
  const markdown = page ? source(page.slug) : null;
  document.title = page ? `${page.title} · Documentação da Cactos IDE` : 'Página não encontrada · Documentação da Cactos IDE';

  const body = page && markdown
    ? `<p class="doc-crumb">${page.section}</p><h1>${page.title}</h1><p class="doc-lead">${page.description}</p>${String(marked.parse(markdown))}${pagerHtml(index)}`
    : `<p class="doc-crumb">Documentação</p><h1>Página não encontrada</h1><p class="doc-lead">Este endereço não existe ou mudou de lugar. Use a busca ou escolha uma página na lista.</p><p><a href="/docs" data-doc-link>Voltar para o início da documentação</a></p>`;

  root.innerHTML = `
    <div class="lp doc-shell">
      <header class="doc-top">
        <button class="doc-menu" type="button" aria-label="Abrir navegação" aria-expanded="false" data-doc-menu>${ICON_MENU}</button>
        <a class="lp-brand" href="/" aria-label="Cactos IDE, início"><span class="lp-wordmark" aria-hidden="true"></span></a>
        <a class="doc-top-title" href="/docs" data-doc-link>Documentação</a>
        <button class="doc-search-trigger" type="button" data-doc-search-open>${ICON_SEARCH}<span>Buscar na documentação</span><kbd>⌘K</kbd></button>
        <nav class="doc-top-links" aria-label="Site"><a href="/">Início</a><a href="/#downloads">Download</a></nav>
      </header>
      <div class="doc-layout">
        <aside class="doc-sidebar" data-doc-sidebar><nav aria-label="Documentação">${sidebarHtml(page?.slug ?? '')}</nav></aside>
        <main class="doc-main"><article class="doc-article" data-doc-article>${body}</article></main>
        <aside class="doc-toc" aria-label="Nesta página" data-doc-toc></aside>
      </div>
      <div class="doc-search" data-doc-search hidden>
        <div class="doc-search-panel" role="dialog" aria-modal="true" aria-label="Buscar na documentação">
          <label class="doc-search-field">${ICON_SEARCH}<input type="search" placeholder="Buscar na documentação" autocomplete="off" spellcheck="false" data-doc-search-input /><kbd>Esc</kbd></label>
          <ul class="doc-search-results" role="listbox" data-doc-search-results></ul>
        </div>
      </div>
    </div>`;

  const article = root.querySelector<HTMLElement>('[data-doc-article]')!;
  const toc = enhanceArticle(article);
  const tocEl = root.querySelector<HTMLElement>('[data-doc-toc]')!;
  if (toc.length > 1) {
    tocEl.innerHTML = `<p>Nesta página</p>${toc.map((item) => `<a href="#${item.id}" class="is-h${item.level}" data-toc="${item.id}">${escapeHtml(item.text)}</a>`).join('')}`;
    // Destaca no índice a seção que está na tela.
    const links = new Map(Array.from(tocEl.querySelectorAll<HTMLElement>('[data-toc]')).map((a) => [a.dataset.toc!, a]));
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (!visible) return;
        links.forEach((a) => a.classList.remove('is-active'));
        links.get(visible.target.id)?.classList.add('is-active');
      },
      { rootMargin: '-80px 0px -65% 0px' },
    );
    toc.forEach((item) => {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    });
    cleanups.push(() => observer.disconnect());
  }

  // Navegação interna sem recarregar.
  const go = (href: string) => {
    window.history.pushState({}, '', href);
    renderDocsRoute(root, fallback);
    const hash = href.split('#')[1];
    if (hash) document.getElementById(hash)?.scrollIntoView();
    else window.scrollTo(0, 0);
  };
  const onClick = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-doc-link], .doc-search-results a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    go(link.getAttribute('href')!);
  };
  root.addEventListener('click', onClick);
  cleanups.push(() => root.removeEventListener('click', onClick));
  const onPop = () => {
    if (window.location.pathname.startsWith('/docs')) renderDocsRoute(root, fallback);
    else {
      dispose?.();
      dispose = null;
      document.title = SITE_TITLE;
      fallback();
    }
  };
  window.addEventListener('popstate', onPop);
  cleanups.push(() => window.removeEventListener('popstate', onPop));

  // Menu lateral no celular.
  const menu = root.querySelector<HTMLButtonElement>('[data-doc-menu]')!;
  const sidebar = root.querySelector<HTMLElement>('[data-doc-sidebar]')!;
  menu.addEventListener('click', () => {
    const open = sidebar.classList.toggle('is-open');
    menu.setAttribute('aria-expanded', String(open));
  });

  // Busca (⌘K, Ctrl+K ou /).
  const overlay = root.querySelector<HTMLElement>('[data-doc-search]')!;
  const input = root.querySelector<HTMLInputElement>('[data-doc-search-input]')!;
  const results = root.querySelector<HTMLElement>('[data-doc-search-results]')!;
  let active = 0;
  const paint = () => {
    const found = search(input.value);
    active = Math.min(active, Math.max(0, found.length - 1));
    results.innerHTML = input.value.trim()
      ? found.length
        ? found.map((item, i) => `<li><a href="/docs/${item.slug}${item.hash}" role="option" aria-selected="${i === active}"><small>${item.section}</small><b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.snippet)}</span></a></li>`).join('')
        : '<li class="doc-search-empty">Nada encontrado. Tente outra palavra.</li>'
      : PAGES.slice(0, 6).map((p, i) => `<li><a href="/docs/${p.slug}" role="option" aria-selected="${i === active}"><small>${p.section}</small><b>${p.title}</b></a></li>`).join('');
  };
  const openSearch = () => {
    overlay.hidden = false;
    input.value = '';
    active = 0;
    paint();
    input.focus();
  };
  const closeSearch = () => (overlay.hidden = true);
  root.querySelector('[data-doc-search-open]')!.addEventListener('click', openSearch);
  input.addEventListener('input', () => {
    active = 0;
    paint();
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeSearch();
  });
  const onKey = (event: KeyboardEvent) => {
    const typing = /^(INPUT|TEXTAREA)$/.test((event.target as HTMLElement).tagName);
    if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing)) {
      event.preventDefault();
      openSearch();
      return;
    }
    if (overlay.hidden) return;
    const items = Array.from(results.querySelectorAll<HTMLAnchorElement>('a'));
    if (event.key === 'Escape') closeSearch();
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % Math.max(1, items.length);
      items.forEach((a, i) => a.setAttribute('aria-selected', String(i === active)));
      items[active]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && items[active]) {
      event.preventDefault();
      closeSearch();
      go(items[active].getAttribute('href')!);
    }
  };
  window.addEventListener('keydown', onKey);
  cleanups.push(() => window.removeEventListener('keydown', onKey));

  if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
}
