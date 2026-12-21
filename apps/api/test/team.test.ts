// Équipe volumineuse : liste paginée côté serveur (recherche par nom ou numéro, filtres par rôle, statut et
// comptoir, tri), fiche, renvoi d'invitation, retrait puis réactivation (D53). Établissements du Super Admin
// paginés et abonnement propre à chaque club (D52).
import { applyOperation, seal } from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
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
const club = fx.clubs.horizon;
const ROLES = ['waiter', 'waiter', 'waiter', 'manager', 'head_manager'] as const;
const LONG = 'Mamadou Aliou Bademba Diallo-Kourouma de Labé';
const fake: { memberId: string; phone: string }[] = [];
let owner = '';

beforeAll(async () => {
  t = await startApp();
  // 40 employés fictifs, dont un nom long ; numéros +224 629 00 0x xx.
  for (let i = 0; i < 40; i++) {
    const accountId = newId();
    const memberId = newId();
    const phone = `+2246290${String(10_000 + i).slice(1)}`;
    const name = i === 7 ? LONG : `Employé test ${String(i).padStart(2, '0')}`;
    await t.admin.query(
      `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, $2, $3, true)`,
      [accountId, name, phone],
    );
    await t.admin.query(
      `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at)
       VALUES ($1, $2, $3, $4, now() - make_interval(days => $5))`,
      [club.id, memberId, accountId, name, 100 - i],
    );
    await t.admin.query(
      `INSERT INTO club.member_role_period (club_id, member_id, role, valid)
       VALUES ($1, $2, $3, tstzrange(now() - interval '200 days', NULL))`,
      [club.id, memberId, ROLES[i % ROLES.length]],
    );
    fake.push({ memberId, phone });
  }
  owner = (await loginToClub(t, 'horizon', club.owner)).accessToken;
});
afterAll(async () => {
  await t.close();
});

type Page = {
  total: number;
  rows: { id: string; kind: string; name: string; role: string; status: string }[];
};
const team = async (qs: string, token = owner) =>
  (await call(t, 'GET', `/club/team?${qs}`, { token })).body as unknown as Page;

describe('équipe paginée côté serveur', () => {
  it('pages de 10, 20 ou 50 ; total exact ; tri alphabétique ou par date d’ajout', async () => {
    const p1 = await team('size=10&page=1');
    expect(p1.rows).toHaveLength(10);
    expect(p1.total).toBeGreaterThanOrEqual(40);
    const p2 = await team('size=10&page=2');
    expect(p2.rows.map((r) => r.id)).not.toContain(p1.rows[0]!.id);
    const names = p1.rows.map((r) => r.name.toLowerCase());
    expect([...names].sort()).toEqual(names);
    const bad = await call(t, 'GET', '/club/team?size=30', { token: owner });
    expect(bad.status).toBe(400);
    const recent = await team('sort=added&size=10');
    expect(recent.rows[0]?.name).toBe('Employé test 39');
  });

  it('recherche par nom (nom long) et par numéro ; filtres par rôle et statut', async () => {
    const byName = await team(`q=${encodeURIComponent('bademba diallo')}`);
    expect(byName.rows.map((r) => r.name)).toEqual([LONG]);
    const byPhone = await team('q=6290%200005');
    expect(byPhone.total).toBe(1);
    const managers = await team('role=manager&size=50');
    expect(managers.rows.every((r) => r.role === 'manager')).toBe(true);
    expect(managers.total).toBeGreaterThanOrEqual(8);
    const invited = await team('status=invited&size=50');
    expect(invited.rows.every((r) => r.status === 'invited')).toBe(true);
  });

  it('un serveur ne lit ni la liste ni une fiche', async () => {
    const w = (await loginToClub(t, 'horizon', club.waiters[0]!)).accessToken;
    expect((await call(t, 'GET', '/club/team', { token: w })).status).toBe(403);
    const card = await call(t, 'GET', `/club/team/${fake[0]!.memberId}`, { token: w });
    expect(card.status).toBe(403);
  });

  it('fiche ; retrait puis réactivation par invitation (D53) ; renvoi d’invitation', async () => {
    const target = fake[3]!;
    const card = await call(t, 'GET', `/club/team/${target.memberId}`, { token: owner });
    expect(card.body).toMatchObject({ status: 'active', role: 'manager' });
    const dev = new Device(club.id, club.owner);
    const removed = await applyOperation(
      t.pool,
      dev.op('member.remove', { memberId: target.memberId, reason: 'Fin de contrat' }),
    );
    expect(removed.status).toBe('applied');
    const left = await team('status=left&size=50');
    expect(left.rows.map((r) => r.id)).toContain(target.memberId);

    const inv = await call(t, 'POST', `/club/members/${target.memberId}/reinvite`, {
      token: owner,
    });
    expect(inv.status).toBe(201);
    const resent = await call(
      t,
      'POST',
      `/club/invitations/${String(inv.body['invitationId'])}/resend`,
      {
        token: owner,
      },
    );
    expect(resent.status).toBe(201);
    // L'ancienne invitation est révoquée : seule la nouvelle active le compte.
    const old = await call(t, 'POST', '/auth/activate', {
      body: {
        invitationToken: inv.body['token'],
        password: pw('retour-employe-1'),
        deviceId: newId(),
      },
    });
    expect(old.status).toBe(410);
    const act = await call(t, 'POST', '/auth/activate', {
      body: {
        invitationToken: resent.body['token'],
        password: pw('retour-employe-1'),
        deviceId: newId(),
      },
    });
    expect(act.status).toBe(200);
    const back = await call(t, 'GET', `/club/team/${target.memberId}`, { token: owner });
    expect(back.body).toMatchObject({ status: 'active', role: 'manager', leftAt: null });
  });
});

describe('établissements du Super Admin (D52)', () => {
  const accountId = newId();
  const phone = '+224611350052';
  const secret = randomBytes(20);
  let sa = '';
  beforeAll(async () => {
    await t.admin.query(
      `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Super Admin (fictif)', $2, true)`,
      [accountId, phone],
    );
    await t.admin.query(
      `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
       VALUES ($1, 'owner', $2, now())`,
      [accountId, seal(secret, `totp:${accountId}`)],
    );
    const pass = pw('super-admin-d52');
    await setPassword(t, accountId, pass);
    const r = await call(t, 'POST', '/auth/login', {
      body: {
        phone,
        password: pass,
        deviceId: newId(),
        totp: totpAt(secret, totpStep(Date.now())),
      },
    });
    sa = String(r.body['accessToken']);
  });

  it('liste paginée ; phase et échéance propres à chaque club, tracées', async () => {
    const list = await call(t, 'GET', '/platform/clubs?size=10', { token: sa });
    expect(list.status).toBe(200);
    const rows = list.body['rows'] as { id: string; name: string }[];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const endsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const r = await call(t, 'POST', `/platform/clubs/${club.id}/subscription/phase`, {
      token: sa,
      body: { phase: 'trial', endsAt, reason: 'Essai prolongé de 30 jours' },
    });
    expect(r.status).toBe(200);
    const sub = await t.admin.query<{ phase: string; phase_ends_at: Date }>(
      'SELECT phase, phase_ends_at FROM platform.subscription WHERE club_id = $1',
      [club.id],
    );
    expect(sub.rows[0]?.phase).toBe('trial');
    expect(sub.rows[0]?.phase_ends_at.toISOString()).toBe(endsAt);
    await call(t, 'POST', `/platform/clubs/${club.id}/subscription/phase`, {
      token: sa,
      body: { phase: 'active', endsAt: null, reason: 'Retour à la normale' },
    });
    const ownerList = await call(t, 'GET', '/platform/clubs', { token: owner });
    expect([403, 404]).toContain(ownerList.status);
  });
});
