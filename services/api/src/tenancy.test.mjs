import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.mjs';
import {
  TenancyError,
  acceptInvite,
  addTeamMember,
  changeRole,
  createOrganization,
  createTeam,
  ensureTenancySchema,
  getMembership,
  deleteOrganization,
  getPolicy,
  inviteMember,
  normalizePolicy,
  setPolicy,
  listInvites,
  renameOrganization,
  revokeInvite,
  listAudit,
  listMembers,
  listTeams,
  listWorkspaces,
  removeMember,
  slugify,
} from './tenancy.mjs';

async function setup() {
  const db = await openDatabase({ CACTOS_API_DATABASE: ':memory:' });
  await db.exec(`CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    email_verified INTEGER NOT NULL DEFAULT 1)`);
  for (const [id, email] of [
    ['u-alice', 'alice@x.com'],
    ['u-bob', 'bob@x.com'],
    ['u-carol', 'carol@x.com'],
    ['u-eve', 'eve@x.com'],
  ])
    await db.prepare('INSERT INTO users (id, name, email) VALUES (?, ?, ?)').run(id, id, email);
  await ensureTenancySchema(db);
  const user = (id) => ({ id, email: `${id.slice(2)}@x.com`, email_verified: 1 });
  return { db, user };
}

const rejects = (promise, status, code) =>
  assert.rejects(
    promise,
    (e) => e instanceof TenancyError && e.status === status && e.code === code,
  );

test('workspace pessoal sempre existe e organizações aparecem só para membros', async () => {
  const { db } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Aja Sistemas');
  assert.equal(org.role, 'OWNER');
  assert.equal(org.slug, 'aja-sistemas');
  const alice = await listWorkspaces(db, 'u-alice');
  assert.deepEqual(
    alice.map((w) => w.kind),
    ['personal', 'organization'],
  );
  assert.equal(alice[0].id, 'personal:u-alice');
  const eve = await listWorkspaces(db, 'u-eve');
  assert.deepEqual(
    eve.map((w) => w.kind),
    ['personal'],
  );
});

test('slug colidente recebe sufixo e nomes inválidos são recusados', async () => {
  const { db } = await setup();
  const a = await createOrganization(db, 'u-alice', 'Acme');
  const b = await createOrganization(db, 'u-bob', 'Acme');
  assert.notEqual(a.slug, b.slug);
  await rejects(createOrganization(db, 'u-alice', 'x'), 400, 'invalid_name');
  assert.equal(slugify('Empresa Ção!'), 'empresa-cao');
});

test('cenário 12: usuário de fora não lê nem altera dados de outra organização', async () => {
  const { db } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Privada');
  await createTeam(db, 'u-alice', org.id, 'Backend');
  // Eve não é membro: tudo devolve 404 (sem confirmar que a organização existe).
  await rejects(listMembers(db, 'u-eve', org.id), 404, 'not_found');
  await rejects(listTeams(db, 'u-eve', org.id), 404, 'not_found');
  await rejects(listAudit(db, 'u-eve', org.id), 404, 'not_found');
  await rejects(inviteMember(db, 'u-eve', org.id, 'eve@x.com', 'OWNER'), 404, 'not_found');
  await rejects(changeRole(db, 'u-eve', org.id, 'u-alice', 'VIEWER'), 404, 'not_found');
  await rejects(removeMember(db, 'u-eve', org.id, 'u-alice'), 404, 'not_found');
  await rejects(createTeam(db, 'u-eve', org.id, 'Invasora'), 404, 'not_found');
  assert.equal(await getMembership(db, 'u-alice', org.id), 'OWNER');
});

test('convite: só ADMIN+, sem escalar papel, e só o e-mail convidado aceita (uma vez)', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const invite = await inviteMember(db, 'u-alice', org.id, 'Bob@X.com', 'DEVELOPER');
  assert.equal(invite.email, 'bob@x.com');
  // o banco guarda apenas o hash do token
  const stored = await db.prepare('SELECT token_hash FROM organization_invites').get();
  assert.notEqual(stored.token_hash, invite.token);

  await rejects(acceptInvite(db, user('u-eve'), invite.token), 404, 'invite_invalid');
  await rejects(
    acceptInvite(db, { ...user('u-bob'), email_verified: 0 }, invite.token),
    403,
    'email_not_verified',
  );
  const joined = await acceptInvite(db, user('u-bob'), invite.token);
  assert.equal(joined.role, 'DEVELOPER');
  await rejects(acceptInvite(db, user('u-bob'), invite.token), 404, 'invite_invalid');

  // DEVELOPER não convida; ADMIN não cria OWNER.
  await rejects(inviteMember(db, 'u-bob', org.id, 'c@x.com', 'VIEWER'), 403, 'forbidden');
  await changeRole(db, 'u-alice', org.id, 'u-bob', 'ADMIN');
  await rejects(inviteMember(db, 'u-bob', org.id, 'c@x.com', 'OWNER'), 403, 'forbidden');
  await inviteMember(db, 'u-bob', org.id, 'carol@x.com', 'VIEWER');
});

test('papéis: ADMIN não mexe em OWNER nem se promove; último OWNER é protegido', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'ADMIN');
  await acceptInvite(db, user('u-bob'), inv.token);

  await rejects(changeRole(db, 'u-bob', org.id, 'u-alice', 'VIEWER'), 403, 'forbidden');
  await rejects(changeRole(db, 'u-bob', org.id, 'u-bob', 'OWNER'), 403, 'forbidden');
  await rejects(removeMember(db, 'u-bob', org.id, 'u-alice'), 403, 'forbidden');
  await rejects(changeRole(db, 'u-alice', org.id, 'u-alice', 'ADMIN'), 409, 'last_owner');
  await rejects(removeMember(db, 'u-alice', org.id, 'u-alice'), 409, 'last_owner');

  // Com um segundo OWNER, o primeiro pode sair.
  await changeRole(db, 'u-alice', org.id, 'u-bob', 'OWNER');
  await removeMember(db, 'u-alice', org.id, 'u-alice');
  assert.equal(await getMembership(db, 'u-alice', org.id), null);
});

test('VIEWER lê membros, mas não administra; qualquer membro pode sair', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'VIEWER');
  await acceptInvite(db, user('u-bob'), inv.token);
  assert.equal((await listMembers(db, 'u-bob', org.id)).length, 2);
  await rejects(listAudit(db, 'u-bob', org.id), 403, 'forbidden');
  await rejects(createTeam(db, 'u-bob', org.id, 'Time'), 403, 'forbidden');
  await removeMember(db, 'u-bob', org.id, 'u-bob');
  await rejects(listMembers(db, 'u-bob', org.id), 404, 'not_found');
});

test('equipes: só membros da organização entram; remover da org remove das equipes', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'DEVELOPER');
  await acceptInvite(db, user('u-bob'), inv.token);
  const team = await createTeam(db, 'u-alice', org.id, 'Front');
  await addTeamMember(db, 'u-alice', org.id, team.id, 'u-bob');
  await rejects(addTeamMember(db, 'u-alice', org.id, team.id, 'u-eve'), 404, 'not_found');
  assert.deepEqual((await listTeams(db, 'u-alice', org.id))[0].memberIds, ['u-bob']);
  await removeMember(db, 'u-alice', org.id, 'u-bob');
  assert.deepEqual((await listTeams(db, 'u-alice', org.id))[0].memberIds, []);
});

test('auditoria registra as ações administrativas em ordem', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'DEVELOPER');
  await acceptInvite(db, user('u-bob'), inv.token);
  await changeRole(db, 'u-alice', org.id, 'u-bob', 'ADMIN');
  const actions = (await listAudit(db, 'u-alice', org.id)).map((e) => e.action).sort();
  assert.deepEqual(actions, [
    'member.invited',
    'member.joined',
    'member.role_changed',
    'organization.created',
  ]);
  // o token do convite nunca vai para a auditoria
  assert.ok(!JSON.stringify(await listAudit(db, 'u-alice', org.id)).includes(inv.token));
});

test('convites: listar sem expor token, revogar impede o aceite e não revoga convite aceito', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const pending = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'DEVELOPER');
  const listed = await listInvites(db, 'u-alice', org.id);
  assert.equal(listed[0].status, 'pending');
  assert.ok(!JSON.stringify(listed).includes(pending.token));
  await rejects(listInvites(db, 'u-eve', org.id), 404, 'not_found');
  await revokeInvite(db, 'u-alice', org.id, pending.id);
  await rejects(acceptInvite(db, user('u-bob'), pending.token), 404, 'invite_invalid');
  await rejects(revokeInvite(db, 'u-alice', org.id, pending.id), 404, 'not_found');
  assert.equal((await listInvites(db, 'u-alice', org.id))[0].status, 'revoked');

  const accepted = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'VIEWER');
  await acceptInvite(db, user('u-bob'), accepted.token);
  await rejects(revokeInvite(db, 'u-alice', org.id, accepted.id), 404, 'not_found');
  // convite de outra organização não pode ser revogado por esta
  const other = await createOrganization(db, 'u-carol', 'Outra');
  const foreign = await inviteMember(db, 'u-carol', other.id, 'eve@x.com', 'VIEWER');
  await rejects(revokeInvite(db, 'u-alice', org.id, foreign.id), 404, 'not_found');
});

test('organização: renomear (ADMIN) e excluir (só OWNER, com confirmação pelo nome)', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org Velha');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'ADMIN');
  await acceptInvite(db, user('u-bob'), inv.token);
  assert.equal((await renameOrganization(db, 'u-bob', org.id, 'Org Nova')).name, 'Org Nova');
  await rejects(renameOrganization(db, 'u-eve', org.id, 'Hack'), 404, 'not_found');
  await rejects(deleteOrganization(db, 'u-bob', org.id, 'Org Nova'), 403, 'forbidden');
  await rejects(deleteOrganization(db, 'u-alice', org.id, 'errado'), 400, 'confirmation_mismatch');
  await deleteOrganization(db, 'u-alice', org.id, 'Org Nova');
  assert.deepEqual(
    (await listWorkspaces(db, 'u-alice')).map((w) => w.kind),
    ['personal'],
  );
  assert.equal(await getMembership(db, 'u-bob', org.id), null);
});

test('política da organização: ADMIN define, todos os membros leem, entradas inválidas são recusadas', async () => {
  const { db, user } = await setup();
  const org = await createOrganization(db, 'u-alice', 'Org');
  const inv = await inviteMember(db, 'u-alice', org.id, 'bob@x.com', 'DEVELOPER');
  await acceptInvite(db, user('u-bob'), inv.token);
  assert.deepEqual((await getPolicy(db, 'u-bob', org.id)).allowedAgents, []);
  const saved = await setPolicy(db, 'u-alice', org.id, {
    allowedAgents: ['claude', 'codex'],
    maxConcurrency: 2,
  });
  assert.equal(saved.requireApprovalForSensitive, true);
  assert.deepEqual((await getPolicy(db, 'u-bob', org.id)).allowedAgents, ['claude', 'codex']);
  await rejects(setPolicy(db, 'u-bob', org.id, {}), 403, 'forbidden');
  await rejects(getPolicy(db, 'u-eve', org.id), 404, 'not_found');
  for (const bad of [
    { maxConcurrency: 0 },
    { maxConcurrency: 99 },
    { allowedAgents: ['../x'] },
    { allowedAgents: 'claude' },
  ])
    assert.throws(
      () => normalizePolicy(bad),
      (e) => e instanceof TenancyError && e.code === 'invalid_policy',
    );
  assert.ok((await listAudit(db, 'u-alice', org.id)).some((e) => e.action === 'policy.updated'));
});
