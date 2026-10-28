import test from 'node:test';
import assert from 'node:assert/strict';
import { toPostgresSql } from './db.mjs';

test('converte ? em $n sem tocar em literais com aspas', () => {
  assert.equal(
    toPostgresSql('SELECT * FROM t WHERE a = ? AND b = \'?\' AND c = "x?" AND d = ?'),
    'SELECT * FROM t WHERE a = $1 AND b = \'?\' AND c = "x?" AND d = $2',
  );
});
