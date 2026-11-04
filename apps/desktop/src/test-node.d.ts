/** Declarações mínimas só para testes que leem arquivos do repositório (o app não inclui @types/node). */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare const __dirname: string;
