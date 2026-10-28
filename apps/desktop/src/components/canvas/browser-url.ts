/** Validação de URL do navegador do Canvas (espelha as regras do backend; o backend revalida sempre). */
export type StorageProfile = 'isolated' | 'workspace' | 'global';
export const STORAGE_PROFILES: Array<{ id: StorageProfile; label: string; description: string }> = [
  { id: 'isolated', label: 'Isolado', description: 'Cookies e logins só deste painel. Recomendado.' },
  { id: 'workspace', label: 'Compartilhado com este canvas', description: 'Painéis de navegador deste canvas compartilham cookies e logins.' },
  { id: 'global', label: 'Compartilhado globalmente', description: 'Todos os navegadores do Cactos compartilham cookies e logins. Útil para manter o mesmo login em vários painéis.' },
];

const isLocalHost = (host: string) => {
  const lowered = host.replace(/^\[|\]$/g, '').toLowerCase();
  return lowered === 'localhost' || lowered.endsWith('.localhost') || lowered === '127.0.0.1' || lowered === '::1' || lowered.endsWith('.local');
};

export type UrlCheck = { ok: true; url: string } | { ok: false; error: string };

export function validateBrowserUrl(raw: string): UrlCheck {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, error: 'A URL contém caracteres inválidos.' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Informe uma URL.' };
  if (trimmed.length > 2048) return { ok: false, error: 'A URL é longa demais.' };
  // Sem esquema: assume https (ou http para localhost), como os navegadores.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[^/]+:\d+(\/|$)/.test(trimmed);
  const candidate = hasScheme ? trimmed : `${isLocalHost(trimmed.split(/[/:?#]/)[0]) ? 'http' : 'https'}://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: 'URL inválida. Use um endereço completo, como https://exemplo.com.' };
  }
  if (url.username || url.password) return { ok: false, error: 'URLs com usuário e senha embutidos não são permitidas.' };
  if (url.protocol === 'https:') return url.hostname ? { ok: true, url: url.toString() } : { ok: false, error: 'A URL precisa de um host.' };
  if (url.protocol === 'http:') return isLocalHost(url.hostname) ? { ok: true, url: url.toString() } : { ok: false, error: 'http só é permitido para localhost; use https.' };
  return { ok: false, error: `O esquema “${url.protocol}” não é permitido (somente https, ou http em localhost).` };
}
