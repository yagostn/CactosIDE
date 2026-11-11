import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.mjs';
import { artifactDownloadFilename, claimDownloadGrant, fetchConfiguredArtifact } from './download-grants.mjs';

test('grant de download só pode ser resgatado uma vez em atualizações concorrentes', async () => {
  const database = await openDatabase({ CACTOS_API_DATABASE: ':memory:' });
  await database.exec(`
    CREATE TABLE download_grants (
      token_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      consumed_at TEXT
    );
    INSERT INTO download_grants (token_hash, expires_at) VALUES ('hash-1', '2027-01-01T00:00:00.000Z');
  `);

  assert.equal(await claimDownloadGrant(database, 'hash-1', '2026-10-25T12:00:00.000Z'), true);
  assert.equal(await claimDownloadGrant(database, 'hash-1', '2026-10-25T12:00:00.001Z'), false);
  assert.equal(
    (
      await database
        .prepare('SELECT consumed_at FROM download_grants WHERE token_hash = ?')
        .get('hash-1')
    ).consumed_at,
    '2026-10-25T12:00:00.000Z',
  );

  await database.exec(
    "INSERT INTO download_grants (token_hash, expires_at) VALUES ('expired', '2026-10-25T11:59:59.000Z')",
  );
  assert.equal(await claimDownloadGrant(database, 'expired', '2026-10-25T12:00:00.000Z'), false);
  await database.close();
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

test('download segue o redirect do GitHub até o CDN de releases', async () => {
  const seen = [];
  const response = await fetchConfiguredArtifact(
    'https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.1/Cactos.dmg',
    async (url) => {
      seen.push(String(url));
      if (seen.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://release-assets.githubusercontent.com/asset/cactos.dmg?sig=1' },
        });
      }
      return new Response('dmg-bytes', { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    },
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'dmg-bytes');
  assert.equal(seen.length, 2);
  assert.match(seen[1], /^https:\/\/release-assets\.githubusercontent\.com\//);
});

test('download não segue redirect para host fora do GitHub', async () => {
  const seen = [];
  const response = await fetchConfiguredArtifact(
    'https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.1/Cactos.dmg',
    async (url) => {
      seen.push(String(url));
      return new Response('no', {
        status: 302,
        headers: { location: 'http://127.0.0.1/secret' },
      });
    },
  );
  assert.equal(response.status, 302);
  assert.deepEqual(seen, [
    'https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.1/Cactos.dmg',
  ]);
});
