/** Proteções para o diff que o usuário pode compartilhar com um agente de IA. */

const SENSITIVE_NAME = /(^|\/)(\.env[^/]*|id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|credentials|[^/]+\.(pem|key|p12|pfx|keystore))$/i;

export const isSensitivePath = (path: string): boolean => SENSITIVE_NAME.test(path);

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['chave privada', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['chave de acesso AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['token do GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['chave de API (sk-)', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['token Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['atribuição de segredo', /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
];

/** Nomes dos padrões de segredo detectados no texto (sem devolver o segredo). */
export function findSecrets(text: string): string[] {
  return SECRET_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

export type AiDiffFile = { path: string; diff: string };
export type PreparedDiff = {
  included: AiDiffFile[];
  excludedSensitive: string[];
  excludedSecrets: Array<{ path: string; findings: string[] }>;
  truncated: boolean;
  bytes: number;
};

/** Seleciona o que pode ser enviado: ignora arquivos sensíveis ou com segredo e limita o tamanho. */
export function prepareDiffForAi(files: AiDiffFile[], maxBytes = 60_000): PreparedDiff {
  const result: PreparedDiff = { included: [], excludedSensitive: [], excludedSecrets: [], truncated: false, bytes: 0 };
  for (const file of files) {
    if (isSensitivePath(file.path)) {
      result.excludedSensitive.push(file.path);
      continue;
    }
    const findings = findSecrets(file.diff);
    if (findings.length > 0) {
      result.excludedSecrets.push({ path: file.path, findings });
      continue;
    }
    const size = new TextEncoder().encode(file.diff).length;
    if (result.bytes + size > maxBytes) {
      result.truncated = true;
      continue;
    }
    result.included.push(file);
    result.bytes += size;
  }
  return result;
}

export function buildCommitPrompt(diff: PreparedDiff): string {
  return [
    'Escreva uma mensagem de commit em português, no formato Conventional Commits (tipo(escopo): resumo em até 72 caracteres),',
    'seguida de uma linha em branco e, se necessário, um corpo curto com os motivos. Responda SOMENTE com a mensagem, sem explicações.',
    '',
    ...diff.included.map((file) => `### ${file.path}\n${file.diff}`),
  ].join('\n');
}
