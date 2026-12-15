// D35 (point C validé) : paramètres de sécurité bornés et versionnés, mot de passe de 15 caractères quand il est
// le seul facteur, session sur téléphone emprunté limitée à la soirée, gestion des sessions par la personne.
import { seal } from '@noctis/db';
import { DEFAULT_SECURITY_POLICY } from '@noctis/domain';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
import {
  call,
  confirmIfAsked,
  Device,
  fx,
  login,
  loginToClub,
  newId,
  person,
  pw,
  setPassword,
  startApp,
  type Session,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

type ClubSession = Session & { memberId: string; clubId: string };
const baobab = fx.clubs.baobab;

function deviceOf(s: ClubSession, seqStart = 0): Device {
  const d = new Device(s.clubId, s.memberId, s.deviceId);
  (d as unknown as { seq: number }).seq = seqStart;
  return d;
}
async function sendOk(s: ClubSession, op: unknown) {
  const res = await call(t, 'POST', '/club/operations', {
    token: s.accessToken,
    body: { operations: [op] },
  });
  const r = (res.body['results'] as { status: string }[] | undefined)?.[0];
  expect(r?.status, JSON.stringify(res.body)).toBe('applied');
  return r;
}

describe('mot de passe : 15 caractères quand il est le seul facteur', () => {
  it('14 caractères refusés, 15 acceptés à l’activation', async () => {
    const owner = await loginToClub(t, 'baobab', baobab.owner);
    const inv = await call(t, 'POST', '/club/invitations', {
      token: owner.accessToken,
      body: { role: 'waiter', phone: '+224620350001', displayName: 'Serveur D35' },
    });
    expect(inv.status).toBe(201);
    const token = String(inv.body['token']);
    const fourteen = pw('trop-court').slice(0, 14);
    expect(fourteen).toHaveLength(14);
    const tooShort = await call(t, 'POST', '/auth/activate', {
      body: { invitationToken: token, password: fourteen, deviceId: newId() },
    });
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.error?.code).toBe('PASSWORD_WEAK');
    expect(tooShort.body.error?.message).toMatch(/15/);
    const okRes = await call(t, 'POST', '/auth/activate', {
      body: { invitationToken: token, password: pw('quinze-caracteres'), deviceId: newId() },
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body['sessionKind']).toBe('personal');
  });
});

describe('téléphone emprunté (D35)', () => {
  const phoneX = newId(); // le téléphone personnel du serveur A
  let a: ClubSession;
  let hm: ClubSession;
  let nightId = '';

  beforeAll(async () => {
    hm = await loginToClub(t, 'baobab', baobab.headManager);
    const running = await t.admin.query<{ id: string }>(
      "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
      [baobab.id],
    );
    const hmDev = deviceOf(hm);
    for (const r of running.rows)
      await sendOk(hm, hmDev.op('night.end_service', { nightId: r.id }));
    nightId = newId();
    await sendOk(
      hm,
      hmDev.op('night.open', { nightId, label: 'Soirée D35', openingMode: 'manager' }),
    );
    a = await loginToClub(t, 'baobab', baobab.waiters[0]!, undefined, phoneX);
    const pin = await call(t, 'POST', '/device/pin', {
      token: a.accessToken,
      body: { pin: '482915' },
    });
    expect(pin.status).toBe(200);
  });

  it('un collègue qui se connecte sur ce téléphone ouvre une session « empruntée » : sans PIN, liée à la soirée', async () => {
    const bPerson = person('baobab', baobab.waiters[1]!);
    const pass = pw('serveur-b');
    await setPassword(t, bPerson.accountId, pass);
    const b = await login(t, bPerson, pass, phoneX);
    const me = await call(t, 'GET', '/me', { token: b.accessToken });
    expect(me.body['sessionKind']).toBe('borrowed');
    // Jamais de PIN (ni de clé d'accord) sur le téléphone d'un autre.
    const pin = await call(t, 'POST', '/device/pin', {
      token: b.accessToken,
      body: { pin: '739164' },
    });
    expect(pin.status).toBe(403);
    expect(pin.body.error?.code).toBe('BORROWED_DEVICE');
    const club = await call(t, 'POST', '/session/club', {
      token: b.accessToken,
      body: { clubId: baobab.id },
    });
    expect(club.body).toMatchObject({ sessionKind: 'borrowed', nightId });
    // Le téléphone n'est pas enregistré au nom de l'emprunteur.
    const reg = await t.admin.query<{ member_id: string | null }>(
      'SELECT member_id FROM club.device_registration WHERE club_id = $1 AND device_id = $2',
      [baobab.id, phoneX],
    );
    expect(reg.rows[0]?.member_id).toBe(baobab.waiters[0]);
    // Fin de service : la session empruntée prend fin.
    const res = await call(t, 'POST', '/club/operations', {
      token: hm.accessToken,
      body: { operations: [deviceOf(hm, 100).op('night.end_service', { nightId })] },
    });
    const r = (res.body['results'] as { result: Record<string, unknown> }[])[0];
    expect(r?.result['borrowedSessionsClosed']).toBeGreaterThanOrEqual(1);
    const after = await call(t, 'GET', '/me', { token: b.accessToken });
    expect(after.status).toBe(401);
    expect(after.body.error?.code).toBe('SESSION_ENDED');
  });

  it('« Ce téléphone n’est pas le mien » coché : session empruntée même sans PIN d’un autre', async () => {
    const c = person('baobab', baobab.waiters[2]!);
    const pass = pw('serveur-c');
    await setPassword(t, c.accountId, pass);
    const deviceId = newId();
    const r = await confirmIfAsked(
      t,
      await call(t, 'POST', '/auth/login', {
        body: { phone: c.phone, password: pass, deviceId, borrowed: true },
      }),
      deviceId,
    );
    expect(r.status).toBe(200);
    expect(r.body['sessionKind']).toBe('borrowed');
  });
});

describe('gestion des sessions par la personne', () => {
  it('session en cours, téléphones liés ; « oublier » un ancien téléphone retire son PIN', async () => {
    const memberId = baobab.waiters[3]!;
    const oldPhone = newId();
    const first = await loginToClub(t, 'baobab', memberId, pw('serveur-d'), oldPhone);
    await call(t, 'POST', '/device/pin', { token: first.accessToken, body: { pin: '582047' } });
    const now = await loginToClub(t, 'baobab', memberId, pw('serveur-d'));
    const s = await call(t, 'GET', '/auth/sessions', { token: now.accessToken });
    expect(s.status).toBe(200);
    const sessions = s.body['sessions'] as { current: boolean; endReason: string | null }[];
    expect(sessions[0]?.current).toBe(true);
    expect(sessions.find((x) => !x.current)?.endReason).toBe('replaced');
    const devices = s.body['devices'] as { deviceId: string; pinSet: boolean }[];
    expect(devices.find((d) => d.deviceId === oldPhone)?.pinSet).toBe(true);
    const forget = await call(t, 'POST', `/auth/devices/${oldPhone}/forget`, {
      token: now.accessToken,
    });
    expect(forget.status).toBe(200);
    // Le PIN de l'ancien téléphone ne sert plus à rien.
    const unlock = await call(t, 'POST', '/auth/pin/unlock', {
      body: { accountId: first.accountId, deviceId: oldPhone, pin: '582047' },
    });
    expect(unlock.status).toBe(401);
    // On ne s'« oublie » pas soi-même : c'est « Se déconnecter ».
    const self = await call(t, 'POST', `/auth/devices/${now.deviceId}/forget`, {
      token: now.accessToken,
    });
    expect(self.body.error?.code).toBe('CURRENT_DEVICE');
  });
});

describe('paramètres de sécurité du Super Admin (bornes)', () => {
  const accountId = newId();
  const phone = '+224611350001';
  const pass = pw('super-admin-d35');
  const secret = randomBytes(20);
  let token = '';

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
    await setPassword(t, accountId, pass);
    const r = await call(t, 'POST', '/auth/login', {
      body: {
        phone,
        password: pass,
        deviceId: newId(),
        totp: totpAt(secret, totpStep(Date.now())),
      },
    });
    expect(r.status).toBe(200);
    token = String(r.body['accessToken']);
  });

  afterAll(async () => {
    // Base partagée entre fichiers : on republie les valeurs validées par le fondateur.
    await call(t, 'POST', '/platform/security-policy', {
      token,
      body: { policy: DEFAULT_SECURITY_POLICY, reason: 'Retour aux valeurs validées (D35)' },
    });
  });

  it('une valeur qui affaiblit la sécurité au-delà des bornes est refusée', async () => {
    for (const weak of [
      { passwordMinLength: 10 },
      { sessionDays: 60 },
      { approvalCodeMinutes: 10 },
      { confirmationMinutes: 30 },
      { pinMaxFailures: 9 },
    ]) {
      const r = await call(t, 'POST', '/platform/security-policy', {
        token,
        body: { policy: { ...DEFAULT_SECURITY_POLICY, ...weak }, reason: 'Essai' },
      });
      expect(r.status, JSON.stringify(weak)).toBe(400);
    }
    const cur = await call(t, 'GET', '/platform/security-policy', { token });
    expect(cur.body['bounds']).toMatchObject({ passwordMinLength: { min: 15, max: 64 } });
  });

  it('une nouvelle version s’applique aussitôt (invitation de 48 h au lieu de 72 h)', async () => {
    const r = await call(t, 'POST', '/platform/security-policy', {
      token,
      body: {
        policy: { ...DEFAULT_SECURITY_POLICY, invitationHours: 48 },
        reason: 'Invitations plus courtes',
      },
    });
    expect(r.status).toBe(200);
    const owner = await loginToClub(t, 'baobab', baobab.owner);
    const inv = await call(t, 'POST', '/club/invitations', {
      token: owner.accessToken,
      body: { role: 'waiter', phone: '+224620350002', displayName: 'Serveur D35 bis' },
    });
    const hours = (new Date(String(inv.body['expiresAt'])).getTime() - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);
  });
});

describe('étape 0.11 : routes des écrans d’accueil', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('aperçu d’invitation : club, rôle et auteur, sans numéro ; jeton inconnu → 404', async () => {
    const owner = await loginToClub(t, 'baobab', fx.clubs.baobab.owner, pw('apercu-patron'));
    const inv = await call(t, 'POST', '/club/invitations', {
      token: owner.accessToken,
      body: { role: 'waiter', displayName: 'Kadiatou Sow (fictif)' },
    });
    expect(inv.status).toBe(201);
    const r = await call(t, 'POST', '/auth/invitation', {
      body: { invitationToken: String(inv.body['token']) },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      clubName: fx.clubs.baobab.name,
      role: 'waiter',
      displayName: 'Kadiatou Sow (fictif)',
      phoneRequired: true,
      passwordMinLength: 15,
    });
    expect(typeof r.body['invitedBy']).toBe('string');
    expect(JSON.stringify(r.body)).not.toMatch(/\+224/);
    const bad = await call(t, 'POST', '/auth/invitation', {
      body: { invitationToken: 'nin_inconnu-0000000000' },
    });
    expect(bad.body.error?.code).toBe('INVITATION_INVALID');
  });

  it('mot de passe oublié : même réponse pour un numéro inconnu, aucun message envoyé (D38)', async () => {
    const before = t.messages.length;
    const r = await call(t, 'POST', '/auth/recovery', {
      body: { phone: '+224620000000', channel: 'sms' },
    });
    expect(r.status).toBe(202);
    expect(r.body['expiresInSeconds']).toBe(300);
    expect(r.body['resendAfterSeconds']).toBe(60);
    expect(r.body['simulated']).toBe(true);
    expect(t.messages.length).toBe(before);
  });
});
