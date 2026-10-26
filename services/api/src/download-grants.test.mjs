import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { artifactDownloadFilename, claimDownloadGrant } from './download-grants.mjs';

test('grant de download só pode ser resgatado uma vez em atualizações concorrentes', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE download_grants (
      token_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      consumed_at TEXT
    );
    INSERT INTO download_grants (token_hash, expires_at) VALUES ('hash-1', '2027-01-01T00:00:00.000Z');
  `);

  assert.equal(claimDownloadGrant(database, 'hash-1', '2026-10-25T12:00:00.000Z'), true);
  assert.equal(claimDownloadGrant(database, 'hash-1', '2026-10-25T12:00:00.001Z'), false);
  assert.equal(
    database.prepare('SELECT consumed_at FROM download_grants WHERE token_hash = ?').get('hash-1')
      .consumed_at,
    '2026-10-25T12:00:00.000Z',
  );

  database.exec(
    "INSERT INTO download_grants (token_hash, expires_at) VALUES ('expired', '2026-10-25T11:59:59.000Z')",
  );
  assert.equal(claimDownloadGrant(database, 'expired', '2026-10-25T12:00:00.000Z'), false);
  database.close();
});

test('nome do instalador preserva somente extensão de artefato permitida', () => {
  assert.equal(
    artifactDownloadFilename({
      version: '1.2.3',
      platform: 'macos',
      arch: 'arm64',
      artifact_url: 'https://downloads.example.test/Cactos.DMG?token=redacted',
    }),
    'cactos-ide-1.2.3-macos-arm64.dmg',
  );
  assert.equal(
    artifactDownloadFilename({
      version: '1.2.3',
      platform: 'windows',
      arch: 'x64',
      artifact_url: 'https://downloads.example.test/file.html',
    }),
    'cactos-ide-1.2.3-windows-x64',
  );
});
