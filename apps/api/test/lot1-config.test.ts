// Lot 1, étape 1.7 : le Super Admin crée un établissement et invite son patron (S80) ; le patron active son
// compte et lit la configuration de son club, vide. Un membre d'un club ne crée pas de club ; un serveur ne
// lit pas la configuration.
import { seal } from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
import {
  call,
  fx,
  loginToClub,
  newId,
  pw,
  setPassword,
  startApp,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
const accountId = newId();
const phone = '+224611350017';
const pass = pw('super-admin-1-7');
const secret = randomBytes(20);
let token = '';

beforeAll(async () => {
  t = await startApp();
  await t.admin.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Super Admin (fictif)', $2, true)`,
    [accountId, phone],
  );
  await t.admin.query(
    `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
     VALUES ($1, 'owner', $2, now())`,
    [accountId, seal(secret, `totp:${accountId}`)],
  );
  await setPassword(t, accountId, pass);
  const r = await call(t, 'POST', '/auth/login', {
    body: { phone, password: pass, deviceId: newId(), totp: totpAt(secret, totpStep(Date.now())) },
  });
  expect(r.status).toBe(200);
  token = String(r.body['accessToken']);
});
afterAll(async () => {
  await t.close();
});

describe('étape 1.7 — création d’un établissement (S80)', () => {
  it('le Super Admin crée le club, son coffre et l’invitation du patron ; tout est tracé', async () => {
    const r = await call(t, 'POST', '/platform/clubs', {
      token,
      body: {
        name: 'Le Fleuve (fictif)',
        entryRegime: 'free',
        plan: 'standard',
        ownerName: 'Patron du Fleuve',
        reason: 'Nouveau client signé',
      },
    });
    expect(r.status).toBe(201);
    const clubId = String(r.body['clubId']);
    const inv = r.body['invitation'] as { token: string };
    expect(inv.token).toMatch(/^nin_/);
    const club = await t.admin.query<{
      status: string;
      plan: string;
      safes: number;
      audits: number;
    }>(
      `SELECT c.status, s.plan,
              (SELECT count(*)::int FROM club.money_account m WHERE m.club_id = c.id AND m.kind = 'safe') AS safes,
              (SELECT count(*)::int FROM platform.platform_audit a WHERE a.club_id = c.id AND a.action = 'club.create') AS audits
         FROM platform.club c JOIN platform.subscription s ON s.club_id = c.id WHERE c.id = $1`,
      [clubId],
    );
    expect(club.rows[0]).toEqual({ status: 'setup', plan: 'standard', safes: 1, audits: 1 });

    const act = await call(t, 'POST', '/auth/activate', {
      body: {
        invitationToken: inv.token,
        phone: '+224622017001',
        password: pw('patron-du-fleuve-1'),
        deviceId: newId(),
      },
    });
    expect(act.status).toBe(200);
    expect(act.body['clubId']).toBe(clubId);
    const cfg = await call(t, 'GET', '/club/config', { token: String(act.body['accessToken']) });
    expect(cfg.status).toBe(200);
    expect(cfg.body).toMatchObject({ role: 'owner', counters: [], products: [] });
  });

  it('sans motif, ou par un membre de club : refusé', async () => {
    const noReason = await call(t, 'POST', '/platform/clubs', {
      token,
      body: { name: 'Sans motif', entryRegime: 'paid', plan: 'pro', ownerName: 'X', reason: '' },
    });
    expect(noReason.status).toBe(400);
    const owner = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    const r = await call(t, 'POST', '/platform/clubs', {
      token: owner.accessToken,
      body: {
        name: 'Club pirate',
        entryRegime: 'free',
        plan: 'standard',
        ownerName: 'X',
        reason: 'Essai',
      },
    });
    expect([403, 404]).toContain(r.status);
  });

  it('la configuration est lue par le patron, pas par un serveur', async () => {
    const owner = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    const ok = await call(t, 'GET', '/club/config', { token: owner.accessToken });
    expect(ok.status).toBe(200);
    expect((ok.body['counters'] as unknown[]).length).toBeGreaterThan(0);
    expect((ok.body['formats'] as { priceFg: number | null }[])[0]?.priceFg).toBeGreaterThan(0);
    const waiter = await loginToClub(t, 'baobab', fx.clubs.baobab.waiters[0]!);
    const denied = await call(t, 'GET', '/club/config', { token: waiter.accessToken });
    expect(denied.status).toBe(403);
  });
});
