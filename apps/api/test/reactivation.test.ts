// D53 : réactivation d'un employé désactivé. Nouvelle invitation acceptée, rôle choisi, fiche et historique
// d'origine conservés (aucun doublon, aucune double facturation), aucune ancienne permission, mission ou
// affectation rendue, anciennes sessions révoquées, une seule invitation vivante, changement de numéro par le
// patron seulement, journal avec auteur, date et motif ; protection contre les doublons à l'invitation.
import { applyOperation } from '@noctis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  Device,
  fx,
  loginToClub,
  newId,
  pw,
  setPassword,
  startApp,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
const club = fx.clubs.baobab;
const accountId = newId();
const memberId = newId();
const phone = '+224629530001';
const pass = pw('ancien-gerant-d53');
let owner = '';
let gp = '';

const members = async () =>
  (
    await t.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM club.member WHERE club_id = $1',
      [club.id],
    )
  ).rows[0]?.n ?? 0;
const live = async () =>
  (
    await t.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM platform.invitation
        WHERE club_id = $1 AND reactivate_member_id = $2 AND used_at IS NULL AND revoked_at IS NULL`,
      [club.id, memberId],
    )
  ).rows[0]?.n ?? 0;
const activate = (token: unknown, password = pass, withPhone?: string) =>
  call(t, 'POST', '/auth/activate', {
    body: {
      invitationToken: token,
      password,
      deviceId: newId(),
      ...(withPhone ? { phone: withPhone } : {}),
    },
  });

beforeAll(async () => {
  t = await startApp();
  // Un gérant du Baobab, avec une dette de caisse (écart) et un droit ajusté, puis désactivé.
  await t.admin.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Ancien Gérant (fictif)', $2, true)`,
    [accountId, phone],
  );
  await setPassword(t, accountId, pass);
  await t.admin.query(
    `INSERT INTO club.member (club_id, id, account_id, display_name) VALUES ($1, $2, $3, 'Ancien Gérant (fictif)')`,
    [club.id, memberId, accountId],
  );
  await t.admin.query(
    `INSERT INTO club.member_role_period (club_id, member_id, role, valid)
     VALUES ($1, $2, 'manager', tstzrange(now() - interval '90 days', NULL))`,
    [club.id, memberId],
  );
  owner = (await loginToClub(t, 'baobab', club.owner)).accessToken;
  gp = (await loginToClub(t, 'baobab', club.headManager)).accessToken;
});
afterAll(async () => {
  await t.close();
});

describe('D53 — réactivation', () => {
  let oldToken = '';
  let before = 0;

  it('désactivation : ajustements de droits fermés, journal avec auteur et motif', async () => {
    const login = await call(t, 'POST', '/auth/login', {
      body: { phone, password: pass, deviceId: newId() },
    });
    oldToken = String(login.body['accessToken']);
    const dev = new Device(club.id, club.owner);
    const adj = await applyOperation(
      t.pool,
      dev.op('permission.adjust', {
        adjustmentId: newId(),
        memberId,
        permissionKey: 's12.passer_un_comptoir_a_un_collegue',
        effect: 'restrict',
        validFrom: new Date().toISOString(),
        reason: 'Essai D53',
      }),
    );
    expect(adj.status).toBe('applied');
    const r = await applyOperation(
      t.pool,
      dev.op('member.remove', { memberId, reason: 'Fin de saison' }),
    );
    expect(r.status).toBe('applied');
    const audit = await t.admin.query<{ actor_member_id: string; reason: string }>(
      `SELECT actor_member_id, reason FROM club.audit_event
        WHERE club_id = $1 AND action = 'member.remove' AND entity_id = $2`,
      [club.id, memberId],
    );
    expect(audit.rows[0]).toMatchObject({ actor_member_id: club.owner, reason: 'Fin de saison' });
    before = await members();
  });

  it('inviter un ancien employé par son numéro : pas de doublon, réactivation proposée', async () => {
    const r = await call(t, 'POST', '/club/invitations', {
      token: owner,
      body: { role: 'waiter', displayName: 'Doublon', phone },
    });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'FORMER_MEMBER', memberId });
    const active = await call(t, 'POST', '/club/invitations', {
      token: owner,
      body: { role: 'waiter', displayName: 'Doublon', phone: '+224600000003' },
    });
    expect([201, 409]).toContain(active.status);
  });

  it('rôle et motif obligatoires ; une seule invitation vivante par fiche', async () => {
    const missing = await call(t, 'POST', `/club/members/${memberId}/reinvite`, {
      token: owner,
      body: {},
    });
    expect(missing.status).toBe(400);
    const first = await call(t, 'POST', `/club/members/${memberId}/reinvite`, {
      token: owner,
      body: { role: 'waiter', reason: 'Retour pour la saison' },
    });
    expect(first.status).toBe(201);
    const second = await call(t, 'POST', `/club/members/${memberId}/reinvite`, {
      token: owner,
      body: { role: 'waiter', reason: 'Nouvelle tentative' },
    });
    expect(second.status).toBe(201);
    expect(await live()).toBe(1);
    expect((await activate(first.body['token'])).status).toBe(410);
    // Le gérant principal ne rattache pas la fiche à un autre numéro.
    const gpPhone = await call(t, 'POST', `/club/members/${memberId}/reinvite`, {
      token: gp,
      body: { role: 'waiter', reason: 'Nouveau numéro', phone: '+224629530099' },
    });
    expect(gpPhone.status).toBe(403);
    // Une invitation ordinaire ne réactive jamais une fiche (pas de doublon par un autre chemin).
    const plain = await call(t, 'POST', '/club/invitations', {
      token: owner,
      body: { role: 'waiter', displayName: 'Sans numéro' },
    });
    expect((await activate(plain.body['token'], pass, phone)).body.error?.code).toBe(
      'FORMER_MEMBER',
    );

    const ok = await activate(second.body['token']);
    expect(ok.status).toBe(200);
    expect(ok.body['memberId']).toBe(memberId);
  });

  it('même fiche, nouveau rôle, rien d’ancien rendu, anciennes sessions révoquées, pas de doublon', async () => {
    const card = await call(t, 'GET', `/club/team/${memberId}`, { token: owner });
    expect(card.body).toMatchObject({
      memberId,
      status: 'active',
      role: 'waiter',
      adjustments: [],
      missions: [],
      assignments: [],
    });
    expect(await members()).toBe(before);
    const old = await call(t, 'GET', '/me', { token: oldToken });
    expect(old.status).toBe(401);
    const journal = await t.admin.query<{ action: string; reason: string }>(
      `SELECT action, reason FROM club.audit_event WHERE club_id = $1 AND entity_id = $2
        AND action IN ('member.reactivation_invited', 'member.reactivated') ORDER BY at`,
      [club.id, memberId],
    );
    expect(journal.rows.map((r) => r.action)).toEqual([
      'member.reactivation_invited',
      'member.reactivation_invited',
      'member.reactivated',
    ]);
    expect(journal.rows[2]?.reason).toBe('Nouvelle tentative');
  });

  it('numéro changé : le patron rattache la fiche au nouveau numéro, tracé', async () => {
    const dev = new Device(club.id, club.owner);
    await applyOperation(t.pool, dev.op('member.remove', { memberId, reason: 'Départ' }));
    const r = await call(t, 'POST', `/club/members/${memberId}/reinvite`, {
      token: owner,
      body: { role: 'manager', reason: 'Téléphone perdu, nouveau numéro', phone: '+224629530077' },
    });
    expect(r.status).toBe(201);
    const ok = await activate(r.body['token'], pw('nouveau-numero-d53'));
    expect(ok.status).toBe(200);
    expect(ok.body['memberId']).toBe(memberId);
    const changed = await t.admin.query(
      `SELECT 1 FROM club.audit_event WHERE club_id = $1 AND entity_id = $2 AND action = 'member.account_changed'`,
      [club.id, memberId],
    );
    expect(changed.rowCount).toBe(1);
    expect(await members()).toBe(before);
  });
});
