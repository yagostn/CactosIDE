import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Camada de banco assíncrona com a mesma forma do `node:sqlite` (`prepare().get/all/run`, `exec`).
 * - SQLite (padrão, desenvolvimento e testes): `CACTOS_API_DATABASE`.
 * - Postgres (produção, ex.: Heroku): `DATABASE_URL`.
 * O SQL é escrito com `?` e funciona nos dois; o que muda entre dialetos usa `db.dialect`.
 */

/** Troca `?` por `$1, $2…` ignorando o que está entre aspas simples/duplas. */
export function toPostgresSql(sql) {
  let out = '';
  let index = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (quote) {
      out += char;
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
      out += char;
    } else if (char === '?') {
      index += 1;
      out += `$${index}`;
    } else out += char;
  }
  return out;
}

function sqliteDatabase(path) {
  return import('node:sqlite').then(({ DatabaseSync }) => {
    const file = path === ':memory:' ? path : resolve(path);
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    return {
      dialect: 'sqlite',
      raw,
      prepare(sql) {
        const statement = raw.prepare(sql);
        return {
          get: async (...params) => statement.get(...params),
          all: async (...params) => statement.all(...params),
          run: async (...params) => {
            const result = statement.run(...params);
            return { changes: Number(result.changes) };
          },
        };
      },
      exec: async (sql) => raw.exec(sql),
      async transaction(work) {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = await work(this);
          raw.exec('COMMIT');
          return result;
        } catch (error) {
          raw.exec('ROLLBACK');
          throw error;
        }
      },
      close: async () => raw.close(),
    };
  });
}

async function postgresDatabase(connectionString, options = {}) {
  const pg = await import('pg');
  const { Pool, types } = pg.default ?? pg;
  // COUNT/SUM chegam como bigint/numeric (string): os handlers esperam números, como no SQLite.
  types.setTypeParser(20, (value) => Number(value));
  types.setTypeParser(1700, (value) => Number(value));
  const local = /@(localhost|127\.0\.0\.1)(:|\/|$)/.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: Number(process.env.CACTOS_DB_POOL_MAX ?? 8),
    // Heroku Postgres exige TLS com certificado que o cliente não valida por padrão.
    ssl: options.ssl ?? (local ? false : { rejectUnauthorized: false }),
  });
  // Conexão derrubada pelo servidor (manutenção/reinício do Postgres): sem isso o evento 'error' do pool derruba o processo.
  pool.on('error', (error) =>
    console.error('[cactos-api] conexão ociosa do banco encerrada:', error?.code ?? error?.message),
  );
  const connectionLost = (error) =>
    ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', '57P01', '57P02', '57P03'].includes(error?.code) ||
    /^08/.test(String(error?.code ?? '')) ||
    /Connection terminated|ECONNRESET/i.test(String(error?.message ?? ''));
  // Só leituras são repetidas (1x): repetir uma escrita poderia duplicar o efeito.
  const run = async (executor, text, params) => {
    try {
      return await executor.query(text, params);
    } catch (error) {
      if (executor === pool && /^\s*(select|with)\b/i.test(text) && connectionLost(error))
        return executor.query(text, params);
      throw error;
    }
  };
  const adapter = (executor) => ({
    dialect: 'postgres',
    prepare(sql) {
      const text = toPostgresSql(sql);
      return {
        get: async (...params) => (await run(executor, text, params)).rows[0],
        all: async (...params) => (await run(executor, text, params)).rows,
        run: async (...params) => ({ changes: (await run(executor, text, params)).rowCount ?? 0 }),
      };
    },
    exec: async (sql) => {
      await executor.query(sql);
    },
  });
  const base = adapter(pool);
  return {
    ...base,
    pool,
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(adapter(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: async () => pool.end(),
  };
}

export async function openDatabase(env = process.env) {
  const url = String(env.DATABASE_URL ?? '').trim();
  if (url) return postgresDatabase(url);
  return sqliteDatabase(env.CACTOS_API_DATABASE ?? './data/cactos.sqlite3');
}

export { postgresDatabase };

/** Violação de UNIQUE nos dois bancos (SQLite: mensagem; Postgres: SQLSTATE 23505). */
export function isUniqueViolation(error) {
  return (
    error?.code === '23505' ||
    /UNIQUE constraint failed/i.test(String(error?.message ?? '')) ||
    error?.errcode === 2067 ||
    error?.errcode === 1555
  );
}
