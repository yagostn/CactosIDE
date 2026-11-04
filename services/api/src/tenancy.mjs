/**
 * Tenancy: organizações, membros, papéis, convites, equipes e auditoria.
 *
 * Fronteira de autorização no SERVIDOR: toda função recebe o `userId` autenticado e confere o papel
 * do usuário na organização antes de ler ou gravar. Quem não é membro recebe `not_found` (não vaza
 * a existência da organização). O Workspace "Pessoal" não é uma linha no banco: é o próprio
 * usuário (`personal:<userId>`), logo não existe como alvo de outro usuário.
 *
 * Limitação conhecida: o isolamento é por checagem nos handlers. RLS do Postgres não está ativo
 * (exigiria `SET app.user_id` por requisição); ver docs/architecture/WORKSPACES.md.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const ROLES = Object.freeze(['VIEWER', 'DEVELOPER', 'ADMIN', 'OWNER']);
const RANK = Object.freeze({ VIEWER: 0, DEVELOPER: 1, ADMIN: 2, OWNER: 3 });
const INVITE_TTL_MS = 7 * 86_400_000;

export class TenancyError extends Error {
  constructor(status, code, message) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

export const TENANCY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS organization_members (
    organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (organization_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS organization_invites (
    id TEXT PRIMARY KEY NOT NULL,
    organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    invited_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    accepted_at TEXT,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY NOT NULL,
    organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    UNIQUE (organization_id, name)
  );
  CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (team_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS workspace_policies (
    organization_id TEXT PRIMARY KEY NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    policy_json TEXT NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workspace_audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id TEXT,
    action TEXT NOT NULL,
    target TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_org_invites_org ON organization_invites(organization_id, accepted_at);
  CREATE INDEX IF NOT EXISTS idx_ws_audit_org ON workspace_audit_logs(organization_id, created_at);
`;

const iso = () => new Date().toISOString();
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const normEmail = (email) =>
  String(email ?? '')
    .trim()
    .toLowerCase();

export async function ensureTenancySchema(db) {
  await db.exec(TENANCY_SCHEMA);
}

export function isRole(value) {
  return typeof value === 'string' && Object.hasOwn(RANK, value);
}

export function slugify(name) {
  return String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

async function audit(db, organizationId, actorUserId, action, target = null, metadata = {}) {
  await db
    .prepare(
      'INSERT INTO workspace_audit_logs (id, organization_id, actor_user_id, action, target, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      randomUUID(),
      organizationId,
      actorUserId,
      action,
      target,
      JSON.stringify(metadata),
      iso(),
    );
}

/** Papel do usuário na organização, ou `null` se não for membro. */
export async function getMembership(db, userId, organizationId) {
  const row = await db
    .prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?')
    .get(organizationId, userId);
  return row?.role ?? null;
}

/** Exige papel mínimo. Não-membro => 404 (sem confirmar que a organização existe). */
export async function requireRole(db, userId, organizationId, minimum) {
  const role = await getMembership(db, userId, organizationId);
  if (!role) throw new TenancyError(404, 'not_found', 'Organização não encontrada.');
  if (RANK[role] < RANK[minimum])
    throw new TenancyError(403, 'forbidden', 'Seu papel não permite esta ação.');
  return role;
}

/** Serializa mudanças de papel por organização (Postgres: READ COMMITTED não protege a contagem de OWNERs). */
async function lockOrganization(tx, organizationId) {
  if (tx.dialect === 'postgres')
    await tx.prepare('SELECT id FROM organizations WHERE id = ? FOR UPDATE').get(organizationId);
}

async function ownerCount(db, organizationId) {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM organization_members WHERE organization_id = ? AND role = 'OWNER'",
    )
    .get(organizationId);
  return Number(row.n);
}

/** Workspaces visíveis: o pessoal (sempre) e as organizações das quais o usuário é membro. */
export async function listWorkspaces(db, userId) {
  const orgs = await db
    .prepare(
      `SELECT o.id, o.name, o.slug, m.role FROM organization_members m
       JOIN organizations o ON o.id = m.organization_id
       WHERE m.user_id = ? ORDER BY o.name`,
    )
    .all(userId);
  return [
    { id: `personal:${userId}`, kind: 'personal', name: 'Pessoal', role: 'OWNER' },
    ...orgs.map((o) => ({
      id: o.id,
      kind: 'organization',
      name: o.name,
      slug: o.slug,
      role: o.role,
    })),
  ];
}

export async function createOrganization(db, userId, name) {
  const clean = String(name ?? '').trim();
  if (clean.length < 2 || clean.length > 80)
    throw new TenancyError(400, 'invalid_name', 'Nome deve ter de 2 a 80 caracteres.');
  const base = slugify(clean) || 'org';
  const id = randomUUID();
  return db.transaction(async (tx) => {
    let slug = base;
    while (await tx.prepare('SELECT 1 AS x FROM organizations WHERE slug = ?').get(slug))
      slug = `${base}-${randomBytes(2).toString('hex')}`;
    const now = iso();
    await tx
      .prepare(
        'INSERT INTO organizations (id, name, slug, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, clean, slug, userId, now);
    await tx
      .prepare(
        "INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES (?, ?, 'OWNER', ?)",
      )
      .run(id, userId, now);
    await audit(tx, id, userId, 'organization.created', id, { name: clean });
    return { id, name: clean, slug, role: 'OWNER' };
  });
}

export async function listMembers(db, userId, organizationId) {
  await requireRole(db, userId, organizationId, 'VIEWER');
  const rows = await db
    .prepare(
      `SELECT u.id, u.name, u.email, m.role, m.created_at FROM organization_members m
       JOIN users u ON u.id = m.user_id WHERE m.organization_id = ? ORDER BY m.created_at`,
    )
    .all(organizationId);
  return rows.map((r) => ({
    userId: r.id,
    name: r.name,
    email: r.email,
    role: r.role,
    joinedAt: r.created_at,
  }));
}

/** Convida por e-mail. Só ADMIN+; ninguém concede papel acima do próprio; só OWNER convida OWNER. */
export async function inviteMember(db, userId, organizationId, email, role) {
  const actorRole = await requireRole(db, userId, organizationId, 'ADMIN');
  if (!isRole(role)) throw new TenancyError(400, 'invalid_role', 'Papel inválido.');
  if (RANK[role] > RANK[actorRole])
    throw new TenancyError(403, 'forbidden', 'Não é possível conceder papel acima do seu.');
  const target = normEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target))
    throw new TenancyError(400, 'invalid_email', 'E-mail inválido.');
  const token = randomBytes(24).toString('base64url');
  const id = randomUUID();
  const now = iso();
  await db
    .prepare(
      'INSERT INTO organization_invites (id, organization_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      id,
      organizationId,
      target,
      role,
      hashToken(token),
      userId,
      now,
      new Date(Date.now() + INVITE_TTL_MS).toISOString(),
    );
  await audit(db, organizationId, userId, 'member.invited', target, { role });
  // O token só é devolvido aqui, uma vez; no banco fica apenas o hash.
  return { id, email: target, role, token };
}

/** O convite só vale para o usuário cujo e-mail verificado coincide com o do convite. */
export async function acceptInvite(db, user, token) {
  if (!user.email_verified)
    throw new TenancyError(
      403,
      'email_not_verified',
      'Verifique seu e-mail antes de aceitar convites.',
    );
  const invite = await db
    .prepare('SELECT * FROM organization_invites WHERE token_hash = ?')
    .get(hashToken(String(token ?? '')));
  if (
    !invite ||
    invite.accepted_at ||
    invite.revoked_at ||
    invite.expires_at <= iso() ||
    invite.email !== normEmail(user.email)
  )
    throw new TenancyError(404, 'invite_invalid', 'Convite inválido ou expirado.');
  return db.transaction(async (tx) => {
    const claimed = await tx
      .prepare(
        'UPDATE organization_invites SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL',
      )
      .run(iso(), invite.id);
    if (!claimed.changes)
      throw new TenancyError(404, 'invite_invalid', 'Convite inválido ou expirado.');
    const existing = await getMembership(tx, user.id, invite.organization_id);
    if (!existing)
      await tx
        .prepare(
          'INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
        )
        .run(invite.organization_id, user.id, invite.role, iso());
    await audit(tx, invite.organization_id, user.id, 'member.joined', user.id, {
      role: existing ?? invite.role,
    });
    return { organizationId: invite.organization_id, role: existing ?? invite.role };
  });
}

export async function changeRole(db, userId, organizationId, targetUserId, newRole) {
  const actorRole = await requireRole(db, userId, organizationId, 'ADMIN');
  if (!isRole(newRole)) throw new TenancyError(400, 'invalid_role', 'Papel inválido.');
  return db.transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    const targetRole = await getMembership(tx, targetUserId, organizationId);
    if (!targetRole) throw new TenancyError(404, 'not_found', 'Membro não encontrado.');
    if (RANK[newRole] > RANK[actorRole] || RANK[targetRole] > RANK[actorRole])
      throw new TenancyError(
        403,
        'forbidden',
        'Não é possível alterar quem tem papel superior ao seu.',
      );
    if (
      targetRole === 'OWNER' &&
      newRole !== 'OWNER' &&
      (await ownerCount(tx, organizationId)) <= 1
    )
      throw new TenancyError(409, 'last_owner', 'A organização precisa de ao menos um OWNER.');
    await tx
      .prepare('UPDATE organization_members SET role = ? WHERE organization_id = ? AND user_id = ?')
      .run(newRole, organizationId, targetUserId);
    await audit(tx, organizationId, userId, 'member.role_changed', targetUserId, {
      from: targetRole,
      to: newRole,
    });
    return { userId: targetUserId, role: newRole };
  });
}

/** Remove um membro, ou o próprio usuário sai (qualquer papel). Nunca remove o último OWNER. */
export async function removeMember(db, userId, organizationId, targetUserId) {
  const actorRole = await requireRole(db, userId, organizationId, 'VIEWER');
  const self = userId === targetUserId;
  if (!self && RANK[actorRole] < RANK.ADMIN)
    throw new TenancyError(403, 'forbidden', 'Seu papel não permite esta ação.');
  return db.transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    const targetRole = await getMembership(tx, targetUserId, organizationId);
    if (!targetRole) throw new TenancyError(404, 'not_found', 'Membro não encontrado.');
    if (!self && RANK[targetRole] > RANK[actorRole])
      throw new TenancyError(
        403,
        'forbidden',
        'Não é possível remover quem tem papel superior ao seu.',
      );
    if (targetRole === 'OWNER' && (await ownerCount(tx, organizationId)) <= 1)
      throw new TenancyError(409, 'last_owner', 'A organização precisa de ao menos um OWNER.');
    await tx
      .prepare('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?')
      .run(organizationId, targetUserId);
    await tx
      .prepare(
        'DELETE FROM team_members WHERE user_id = ? AND team_id IN (SELECT id FROM teams WHERE organization_id = ?)',
      )
      .run(targetUserId, organizationId);
    await audit(tx, organizationId, userId, self ? 'member.left' : 'member.removed', targetUserId, {
      role: targetRole,
    });
    return { removed: true };
  });
}

export async function listInvites(db, userId, organizationId) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const rows = await db
    .prepare(
      'SELECT id, email, role, created_at, expires_at, accepted_at, revoked_at FROM organization_invites WHERE organization_id = ? ORDER BY created_at DESC LIMIT 200',
    )
    .all(organizationId);
  const now = iso();
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    status: r.accepted_at
      ? 'accepted'
      : r.revoked_at
        ? 'revoked'
        : r.expires_at <= now
          ? 'expired'
          : 'pending',
  }));
}

/** Revoga um convite pendente (ADMIN+). Convite já aceito não pode ser revogado: remova o membro. */
export async function revokeInvite(db, userId, organizationId, inviteId) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const result = await db
    .prepare(
      'UPDATE organization_invites SET revoked_at = ? WHERE id = ? AND organization_id = ? AND accepted_at IS NULL AND revoked_at IS NULL',
    )
    .run(iso(), inviteId, organizationId);
  if (!result.changes) throw new TenancyError(404, 'not_found', 'Convite pendente não encontrado.');
  await audit(db, organizationId, userId, 'invite.revoked', inviteId);
  return { revoked: true };
}

export async function renameOrganization(db, userId, organizationId, name) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const clean = String(name ?? '').trim();
  if (clean.length < 2 || clean.length > 80)
    throw new TenancyError(400, 'invalid_name', 'Nome deve ter de 2 a 80 caracteres.');
  await db.prepare('UPDATE organizations SET name = ? WHERE id = ?').run(clean, organizationId);
  await audit(db, organizationId, userId, 'organization.renamed', organizationId, { name: clean });
  return { id: organizationId, name: clean };
}

/** Exclusão irreversível: só OWNER e com o nome digitado de volta como confirmação. */
export async function deleteOrganization(db, userId, organizationId, confirmName) {
  await requireRole(db, userId, organizationId, 'OWNER');
  const org = await db.prepare('SELECT name FROM organizations WHERE id = ?').get(organizationId);
  if (!org || String(confirmName ?? '').trim() !== org.name)
    throw new TenancyError(
      400,
      'confirmation_mismatch',
      'Digite o nome da organização para confirmar.',
    );
  await db.transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    // A auditoria da organização some junto (ON DELETE CASCADE); o evento fica no log do servidor.
    await tx.prepare('DELETE FROM organizations WHERE id = ?').run(organizationId);
  });
  console.warn('[cactos-api] organização excluída', organizationId, 'por', userId);
  return { deleted: true };
}

const AGENT_ID = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
export const DEFAULT_POLICY = Object.freeze({
  allowedAgents: [],
  maxConcurrency: null,
  requireApprovalForSensitive: true,
  restrictedDirs: [],
});

/** Valida e normaliza a política (lista vazia de agentes = todos permitidos). */
export function normalizePolicy(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const list = (value, check, max) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > max)
      throw new TenancyError(400, 'invalid_policy', 'Política inválida.');
    const out = value.map((v) => String(v).trim());
    if (!out.every(check)) throw new TenancyError(400, 'invalid_policy', 'Política inválida.');
    return [...new Set(out)];
  };
  let maxConcurrency = null;
  if (raw.maxConcurrency !== undefined && raw.maxConcurrency !== null) {
    maxConcurrency = Number(raw.maxConcurrency);
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 16)
      throw new TenancyError(400, 'invalid_policy', 'maxConcurrency deve ser de 1 a 16.');
  }
  return {
    allowedAgents: list(raw.allowedAgents, (v) => AGENT_ID.test(v), 32),
    maxConcurrency,
    requireApprovalForSensitive: raw.requireApprovalForSensitive !== false,
    restrictedDirs: list(
      raw.restrictedDirs,
      (v) => v.length > 0 && v.length < 300 && !v.includes('\0'),
      64,
    ),
  };
}

export async function getPolicy(db, userId, organizationId) {
  await requireRole(db, userId, organizationId, 'VIEWER');
  const row = await db
    .prepare('SELECT policy_json FROM workspace_policies WHERE organization_id = ?')
    .get(organizationId);
  return row ? JSON.parse(row.policy_json) : { ...DEFAULT_POLICY };
}

/** Política da organização: só ADMIN+ altera; clientes aplicam como PISO (configuração local só restringe mais). */
export async function setPolicy(db, userId, organizationId, input) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const policy = normalizePolicy(input);
  const json = JSON.stringify(policy);
  const now = iso();
  await db
    .prepare(
      'INSERT INTO workspace_policies (organization_id, policy_json, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(organization_id) DO UPDATE SET policy_json = excluded.policy_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
    )
    .run(organizationId, json, userId, now);
  await audit(db, organizationId, userId, 'policy.updated', organizationId, policy);
  return policy;
}

export async function createTeam(db, userId, organizationId, name) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const clean = String(name ?? '').trim();
  if (clean.length < 2 || clean.length > 80)
    throw new TenancyError(400, 'invalid_name', 'Nome deve ter de 2 a 80 caracteres.');
  const id = randomUUID();
  await db
    .prepare(
      'INSERT INTO teams (id, organization_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(id, organizationId, clean, userId, iso());
  await audit(db, organizationId, userId, 'team.created', id, { name: clean });
  return { id, name: clean };
}

export async function addTeamMember(db, userId, organizationId, teamId, memberUserId) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const team = await db
    .prepare('SELECT id FROM teams WHERE id = ? AND organization_id = ?')
    .get(teamId, organizationId);
  if (!team) throw new TenancyError(404, 'not_found', 'Equipe não encontrada.');
  // Equipe não duplica tenancy: só entra quem já é membro da organização.
  if (!(await getMembership(db, memberUserId, organizationId)))
    throw new TenancyError(404, 'not_found', 'Membro não encontrado.');
  await db
    .prepare(
      'INSERT INTO team_members (team_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    )
    .run(teamId, memberUserId, iso());
  await audit(db, organizationId, userId, 'team.member_added', memberUserId, { teamId });
  return { teamId, userId: memberUserId };
}

export async function listTeams(db, userId, organizationId) {
  await requireRole(db, userId, organizationId, 'VIEWER');
  const teams = await db
    .prepare('SELECT id, name FROM teams WHERE organization_id = ? ORDER BY name')
    .all(organizationId);
  const out = [];
  for (const team of teams) {
    const members = await db
      .prepare('SELECT user_id FROM team_members WHERE team_id = ?')
      .all(team.id);
    out.push({ id: team.id, name: team.name, memberIds: members.map((m) => m.user_id) });
  }
  return out;
}

export async function listAudit(db, userId, organizationId, limit = 100) {
  await requireRole(db, userId, organizationId, 'ADMIN');
  const rows = await db
    .prepare(
      'SELECT id, actor_user_id, action, target, metadata_json, created_at FROM workspace_audit_logs WHERE organization_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(organizationId, Math.min(Math.max(Number(limit) || 100, 1), 500));
  return rows.map((r) => ({
    id: r.id,
    actorUserId: r.actor_user_id,
    action: r.action,
    target: r.target,
    metadata: JSON.parse(r.metadata_json),
    createdAt: r.created_at,
  }));
}

/**
 * Roteador HTTP. `ctx` injeta as utilidades do servidor (evita dependência circular com server.mjs).
 * Retorna `true` se tratou a rota.
 */
export async function handleTenancyRoute(ctx) {
  const { request, response, path, db, send, readBody, requireAuth } = ctx;
  if (
    !path.startsWith('/api/workspaces') &&
    !path.startsWith('/api/orgs') &&
    path !== '/api/invites/accept'
  )
    return false;
  const auth = await requireAuth(request, response);
  if (!auth) return true;
  const userId = auth.user.id;
  const method = request.method;
  try {
    if (method === 'GET' && path === '/api/workspaces') {
      send(response, 200, { workspaces: await listWorkspaces(db, userId) });
      return true;
    }
    if (method === 'POST' && path === '/api/orgs') {
      const body = await readBody(request);
      send(response, 201, { organization: await createOrganization(db, userId, body.name) });
      return true;
    }
    if (method === 'POST' && path === '/api/invites/accept') {
      const body = await readBody(request);
      send(response, 200, await acceptInvite(db, auth.user, body.token));
      return true;
    }
    const orgOnly = path.match(/^\/api\/orgs\/([\w-]+)$/);
    if (orgOnly && method === 'PATCH') {
      const body = await readBody(request);
      send(response, 200, await renameOrganization(db, userId, orgOnly[1], body.name));
      return true;
    }
    if (orgOnly && method === 'DELETE') {
      const body = await readBody(request);
      send(response, 200, await deleteOrganization(db, userId, orgOnly[1], body.confirmName));
      return true;
    }
    const match = path.match(
      /^\/api\/orgs\/([\w-]+)\/(members|invites|teams|audit|policy)(?:\/([\w-]+)(?:\/(members))?)?$/,
    );
    if (!match) {
      send(response, 404, { error: 'not_found', message: 'Rota não encontrada.' });
      return true;
    }
    const [, orgId, resource, sub, subResource] = match;
    if (resource === 'members' && !sub && method === 'GET')
      send(response, 200, { members: await listMembers(db, userId, orgId) });
    else if (resource === 'members' && sub && method === 'PATCH') {
      const body = await readBody(request);
      send(response, 200, await changeRole(db, userId, orgId, sub, body.role));
    } else if (resource === 'members' && sub && method === 'DELETE')
      send(response, 200, await removeMember(db, userId, orgId, sub));
    else if (resource === 'invites' && !sub && method === 'GET')
      send(response, 200, { invites: await listInvites(db, userId, orgId) });
    else if (resource === 'invites' && sub && method === 'DELETE')
      send(response, 200, await revokeInvite(db, userId, orgId, sub));
    else if (resource === 'invites' && !sub && method === 'POST') {
      const body = await readBody(request);
      const invite = await inviteMember(db, userId, orgId, body.email, body.role);
      // Com e-mail entregue, o token não volta na resposta; sem provedor, o convidante o repassa manualmente.
      let emailSent = false;
      if (ctx.sendInviteEmail) {
        try {
          emailSent = await ctx.sendInviteEmail({
            to: invite.email,
            token: invite.token,
            role: invite.role,
            inviter: auth.user.name,
          });
        } catch (error) {
          console.error('[cactos-api] falha ao enviar convite:', error?.message ?? error);
        }
      }
      const { token: _token, ...publicInvite } = invite;
      send(response, 201, { invite: emailSent ? publicInvite : invite, emailSent });
    } else if (resource === 'teams' && !sub && method === 'GET')
      send(response, 200, { teams: await listTeams(db, userId, orgId) });
    else if (resource === 'teams' && !sub && method === 'POST') {
      const body = await readBody(request);
      send(response, 201, { team: await createTeam(db, userId, orgId, body.name) });
    } else if (resource === 'teams' && sub && subResource === 'members' && method === 'POST') {
      const body = await readBody(request);
      send(response, 200, await addTeamMember(db, userId, orgId, sub, body.userId));
    } else if (resource === 'audit' && !sub && method === 'GET')
      send(response, 200, { entries: await listAudit(db, userId, orgId) });
    else send(response, 404, { error: 'not_found', message: 'Rota não encontrada.' });
  } catch (error) {
    if (error instanceof TenancyError) {
      send(response, error.status, { error: error.code, message: error.message });
      return true;
    }
    throw error;
  }
  return true;
}
