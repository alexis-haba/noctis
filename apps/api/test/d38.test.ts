// Décisions du 15/12/2026 : D38 (récupération du compte), D39 (« Remplacer la session » confirmé),
// D40 (limitation par compte et par réseau, Wi-Fi partagé d'une boîte de nuit).
import { DEFAULT_SECURITY_POLICY } from '@noctis/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Messaging, OrangeSmsProvider, SimulatedProvider } from '../src/messaging.ts';
import {
  call,
  fx,
  login,
  loginToClub,
  newId,
  person,
  pw,
  setPassword,
  startApp,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
const prestige = fx.clubs.prestige;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

const lastCode = (to: string) => {
  const m = [...t.messages].reverse().find((x) => x.to === to);
  const code = /\b(\d{6})\b/.exec(m?.text ?? '')?.[1];
  if (!code) throw new Error('aucun code reçu');
  return code;
};
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('D39 : « Remplacer la session » seulement après confirmation', () => {
  const memberId = prestige.waiters[8]!;
  const p = person('prestige', memberId);
  const pass = pw('d39');
  let first: Awaited<ReturnType<typeof login>>;

  beforeAll(async () => {
    await setPassword(t, p.accountId, pass);
    first = await login(t, p, pass);
  });

  it('identifiants vérifiés + autre session active : rien n’est fermé, une confirmation est demandée', async () => {
    const r = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pass, deviceId: newId(), platform: 'android' },
    });
    expect(r.status).toBe(200);
    expect(r.body['confirmRequired']).toBe('replace_session');
    expect(r.body['accessToken']).toBeUndefined();
    expect(r.body['displayName']).toBeTypeOf('string');
    expect((r.body['otherSession'] as { lastUsedAt: string }).lastUsedAt).toMatch(/^\d{4}-/);
    // L'autre téléphone continue normalement (« Annuler » = ne rien faire).
    expect((await call(t, 'GET', '/me', { token: first.accessToken })).status).toBe(200);
  });

  it('mauvais mot de passe : aucune information sur l’autre session', async () => {
    const r = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pw('faux'), deviceId: newId() },
      ip: '10.39.0.2',
    });
    expect(r.status).toBe(401);
    expect(r.body['otherSession']).toBeUndefined();
  });

  it('confirmation : l’ancienne session est fermée à ce moment-là ; ticket à usage unique, lié au téléphone', async () => {
    const deviceId = newId();
    const r = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pass, deviceId },
    });
    const ticket = String(r.body['ticket']);
    const other = await call(t, 'POST', '/auth/login/confirm', {
      body: { ticket, deviceId: newId() },
    });
    expect(other.body.error?.code).toBe('LOGIN_TICKET_INVALID');
    expect((await call(t, 'GET', '/me', { token: first.accessToken })).status).toBe(200);
    const ok = await call(t, 'POST', '/auth/login/confirm', { body: { ticket, deviceId } });
    expect(ok.status).toBe(200);
    expect(ok.body['replacedOtherDevice']).toBe(true);
    const old = await call(t, 'GET', '/me', { token: first.accessToken });
    expect(old.body.error?.code).toBe('SESSION_REPLACED');
    const again = await call(t, 'POST', '/auth/login/confirm', { body: { ticket, deviceId } });
    expect(again.body.error?.code).toBe('LOGIN_TICKET_INVALID');
  });

  it('ticket expiré après 2 minutes ; reconnexion sur le même téléphone : pas de confirmation', async () => {
    const current = await login(t, p, pass);
    const r = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pass, deviceId: newId() },
    });
    t.clock.offsetMs = 121_000;
    try {
      const late = await call(t, 'POST', '/auth/login/confirm', {
        body: { ticket: r.body['ticket'], deviceId: newId() },
      });
      expect(late.body.error?.code).toBe('LOGIN_TICKET_INVALID');
    } finally {
      t.clock.offsetMs = 0;
    }
    const same = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pass, deviceId: current.deviceId },
    });
    expect(same.status).toBe(200);
    expect(same.body['confirmRequired']).toBeUndefined();
    expect(same.body['accessToken']).toBeTypeOf('string');
  });
});

describe('D40 : Wi-Fi partagé — protection par compte et par réseau', () => {
  const wifi = '10.40.0.1';
  const known = person('prestige', prestige.waiters[9]!);
  const other = person('prestige', prestige.waiters[10]!);
  let knownDevice = '';

  beforeAll(async () => {
    await setPassword(t, known.accountId, pw('d40-a'));
    await setPassword(t, other.accountId, pw('d40-b'));
    knownDevice = (await login(t, known, pw('d40-a'))).deviceId;
    await t.admin.query(
      `INSERT INTO platform.security_policy (policy, reason) VALUES ($1, 'Essai D40 : seuil réseau abaissé')`,
      [{ ...DEFAULT_SECURITY_POLICY, throttleNetworkMaxFailures: 20 }],
    );
  });
  afterAll(async () => {
    await t.admin.query(
      `INSERT INTO platform.security_policy (policy, reason) VALUES ($1, 'Retour aux valeurs validées')`,
      [DEFAULT_SECURITY_POLICY],
    );
  });

  it('5 erreurs sur UN compte bloquent ce compte, pas les collègues du même Wi-Fi', async () => {
    for (let i = 0; i < 5; i++)
      await call(t, 'POST', '/auth/login', {
        body: { phone: other.phone, password: pw('faux'), deviceId: newId() },
        ip: wifi,
      });
    const blocked = await call(t, 'POST', '/auth/login', {
      body: { phone: other.phone, password: pw('d40-b'), deviceId: newId() },
      ip: wifi,
    });
    expect(blocked.body.error?.code).toBe('TOO_MANY_ATTEMPTS');
    const colleague = await call(t, 'POST', '/auth/login', {
      body: { phone: known.phone, password: pw('d40-a'), deviceId: knownDevice },
      ip: wifi,
    });
    expect(colleague.status).toBe(200);
  });

  it('attaque depuis le réseau : appareils inconnus bloqués, téléphones habituels toujours acceptés', async () => {
    for (let i = 0; i < 20; i++)
      await call(t, 'POST', '/auth/login', {
        body: {
          phone: `+2246210000${String(i).padStart(2, '0')}`,
          password: pw('x'),
          deviceId: newId(),
        },
        ip: wifi,
      });
    const stranger = await call(t, 'POST', '/auth/login', {
      body: { phone: known.phone, password: pw('d40-a'), deviceId: newId() },
      ip: wifi,
    });
    expect(stranger.status).toBe(429);
    expect(stranger.body.error?.code).toBe('TOO_MANY_ATTEMPTS_NETWORK');
    const usual = await call(t, 'POST', '/auth/login', {
      body: { phone: known.phone, password: pw('d40-a'), deviceId: knownDevice },
      ip: wifi,
    });
    expect(usual.status).toBe(200);
    // Un autre réseau n'est pas concerné.
    const elsewhere = await call(t, 'POST', '/auth/login', {
      body: { phone: known.phone, password: pw('d40-a'), deviceId: newId() },
      ip: '10.40.0.99',
    });
    expect(elsewhere.status).toBe(200);
  });

  it('sans relais déclaré, l’en-tête X-Forwarded-For est ignoré (adresse non falsifiable)', async () => {
    const spoofed = await call(t, 'POST', '/auth/login', {
      body: { phone: known.phone, password: pw('d40-a'), deviceId: newId() },
      ip: wifi,
      headers: { 'x-forwarded-for': '10.40.7.7' },
    });
    expect(spoofed.body.error?.code).toBe('TOO_MANY_ATTEMPTS_NETWORK');
  });
});

describe('D38 : récupération par SMS', () => {
  const memberId = prestige.waiters[11]!;
  const p = person('prestige', memberId);
  const ip = '10.38.0.1';

  it('code reçu, essai faux, code juste, nouveau mot de passe ; toutes les sessions fermées', async () => {
    await setPassword(t, p.accountId, pw('d38-ancien'));
    const old = await loginToClub(t, 'prestige', memberId, pw('d38-ancien'));
    const start = await call(t, 'POST', '/auth/recovery', {
      body: { phone: p.phone, channel: 'sms' },
      ip,
    });
    expect(start.status).toBe(202);
    const requestId = String(start.body['requestId']);
    const code = lastCode(p.phone);
    expect(t.messages.at(-1)?.text).toContain('Ne le communiquez à personne');
    const bad = await call(t, 'POST', '/auth/recovery/verify', {
      body: { requestId, code: wrong(code) },
      ip,
    });
    expect(bad.body.error?.code).toBe('RECOVERY_CODE_INVALID');
    expect((bad.body.error as { remaining?: number }).remaining).toBe(4);
    const ok = await call(t, 'POST', '/auth/recovery/verify', { body: { requestId, code }, ip });
    expect(ok.status).toBe(200);
    const resetToken = String(ok.body['resetToken']);
    // Usage unique : le même code ne resservira pas.
    const reuse = await call(t, 'POST', '/auth/recovery/verify', { body: { requestId, code }, ip });
    expect(reuse.body.error?.code).toBe('RECOVERY_INVALID');
    const weak = await call(t, 'POST', '/auth/recovery/complete', {
      body: { resetToken, password: 'court' },
      ip,
    });
    expect(weak.body.error?.code).toBe('PASSWORD_WEAK');
    const done = await call(t, 'POST', '/auth/recovery/complete', {
      body: { resetToken, password: pw('d38-nouveau-mot-de-passe') },
      ip,
    });
    expect(done.status).toBe(200);
    expect(done.body['sessionsClosed']).toBe(1);
    const closed = await call(t, 'GET', '/me', { token: old.accessToken });
    expect(closed.body.error?.code).toBe('SESSION_PASSWORD_RESET');
    expect(closed.body.error?.message).toContain('saisies en attente restent sur ce téléphone');
    const twice = await call(t, 'POST', '/auth/recovery/complete', {
      body: { resetToken, password: pw('d38-encore') },
      ip,
    });
    expect(twice.body.error?.code).toBe('RECOVERY_INVALID');
    const oldPass = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pw('d38-ancien'), deviceId: newId() },
      ip,
    });
    expect(oldPass.status).toBe(401);
    // Même téléphone qu'avant : ses saisies en attente pourront repartir après la reconnexion (D21).
    const again = await login(t, p, pw('d38-nouveau-mot-de-passe'), old.deviceId, ip);
    expect(again.accessToken).toBeTruthy();
    // Aucune donnée sensible dans les journaux techniques.
    expect(t.logs.join('\n')).not.toContain(code);
    expect(t.logs.join('\n')).not.toContain(p.phone);
  });

  it('5 essais au plus, code valable 5 minutes, renvoi après 60 s, l’ancien code ne vaut plus rien', async () => {
    const start = await call(t, 'POST', '/auth/recovery', {
      body: { phone: p.phone, channel: 'sms' },
      ip: '10.38.0.2',
    });
    const requestId = String(start.body['requestId']);
    const first = lastCode(p.phone);
    const soon = await call(t, 'POST', '/auth/recovery/resend', {
      body: { requestId },
      ip: '10.38.0.2',
    });
    expect(soon.body.error?.code).toBe('RESEND_TOO_SOON');
    for (let i = 0; i < 4; i++)
      await call(t, 'POST', '/auth/recovery/verify', {
        body: { requestId, code: wrong(first) },
        ip: '10.38.0.2',
      });
    const fifth = await call(t, 'POST', '/auth/recovery/verify', {
      body: { requestId, code: wrong(first) },
      ip: '10.38.0.2',
    });
    expect(fifth.body.error?.code).toBe('RECOVERY_LOCKED');
    const locked = await call(t, 'POST', '/auth/recovery/verify', {
      body: { requestId, code: first },
      ip: '10.38.0.2',
    });
    expect(locked.body.error?.code).toBe('RECOVERY_LOCKED');
    t.clock.offsetMs = 61_000;
    try {
      const resent = await call(t, 'POST', '/auth/recovery/resend', {
        body: { requestId },
        ip: '10.38.0.2',
      });
      expect(resent.status).toBe(202);
      const second = lastCode(p.phone);
      if (second !== first) {
        const stale = await call(t, 'POST', '/auth/recovery/verify', {
          body: { requestId, code: first },
          ip: '10.38.0.2',
        });
        expect(stale.body.error?.code).toBe('RECOVERY_CODE_INVALID');
      }
      t.clock.offsetMs = 61_000 + 301_000;
      const expired = await call(t, 'POST', '/auth/recovery/verify', {
        body: { requestId, code: second },
        ip: '10.38.0.2',
      });
      expect(expired.body.error?.code).toBe('RECOVERY_EXPIRED');
    } finally {
      t.clock.offsetMs = 0;
    }
  });
});

describe('D38 : adresse e-mail vérifiée', () => {
  const memberId = prestige.waiters[12]!;
  const p = person('prestige', memberId);
  const email = 'serveur.prestige.12@exemple.invalid';

  it('sans adresse vérifiée : même réponse, aucun message ; après vérification : code reçu par e-mail', async () => {
    const before = t.messages.length;
    const none = await call(t, 'POST', '/auth/recovery', {
      body: { phone: p.phone, channel: 'email' },
      ip: '10.38.1.1',
    });
    expect(none.status).toBe(202);
    expect(t.messages.length).toBe(before);

    const s = await loginToClub(t, 'prestige', memberId, pw('d38-mail'));
    const ch = await call(t, 'POST', '/me/email', { token: s.accessToken, body: { email } });
    expect(ch.status).toBe(202);
    const code = lastCode(email);
    const bad = await call(t, 'POST', '/me/email/verify', {
      token: s.accessToken,
      body: { challengeId: ch.body['challengeId'], code: wrong(code) },
    });
    expect(bad.body.error?.code).toBe('RECOVERY_CODE_INVALID');
    const ok = await call(t, 'POST', '/me/email/verify', {
      token: s.accessToken,
      body: { challengeId: ch.body['challengeId'], code },
    });
    expect(ok.status).toBe(200);
    const me = await call(t, 'GET', '/me', { token: s.accessToken });
    expect(me.body['emailVerified']).toBe(true);

    const start = await call(t, 'POST', '/auth/recovery', {
      body: { phone: p.phone, channel: 'email' },
      ip: '10.38.1.1',
    });
    expect(start.status).toBe(202);
    expect(t.messages.at(-1)?.to).toBe(email);
    const verify = await call(t, 'POST', '/auth/recovery/verify', {
      body: { requestId: start.body['requestId'], code: lastCode(email) },
      ip: '10.38.1.1',
    });
    expect(verify.status).toBe(200);
  });
});

describe('D38 : procédure assistée', () => {
  const waiterId = prestige.waiters[13]!;
  const waiter = person('prestige', waiterId);

  it('le responsable remet un lien à usage unique ; son nom et son motif sont journalisés', async () => {
    // Droits de l'invitation (matrice S04) : le patron directement ; le gérant principal, sur accord du patron.
    const boss = await loginToClub(t, 'prestige', prestige.owner);
    const r = await call(t, 'POST', `/club/members/${waiterId}/recovery`, {
      token: boss.accessToken,
      body: { reason: 'Téléphone volé, identité vérifiée en personne' },
    });
    expect(r.status).toBe(201);
    const audit = await t.admin.query<{ actor_member_id: string; reason: string }>(
      `SELECT actor_member_id, reason FROM club.audit_event
        WHERE club_id = $1 AND action = 'account.recovery_assisted' AND entity_id = $2`,
      [prestige.id, waiterId],
    );
    expect(audit.rows[0]?.actor_member_id).toBe(prestige.owner);
    expect(audit.rows[0]?.reason).toContain('identité vérifiée');
    const done = await call(t, 'POST', '/auth/recovery/complete', {
      body: { resetToken: r.body['resetToken'], password: pw('d38-assiste-nouveau') },
    });
    expect(done.status).toBe(200);
    const s = await login(t, waiter, pw('d38-assiste-nouveau'));
    expect(s.accessToken).toBeTruthy();
  });

  it('refusée pour soi-même, pour le patron, sans accord, et pour un serveur', async () => {
    const hm = await loginToClub(t, 'prestige', prestige.headManager);
    const noAccord = await call(t, 'POST', `/club/members/${waiterId}/recovery`, {
      token: hm.accessToken,
      body: { reason: 'Essai sans accord du patron' },
    });
    expect(noAccord.status).toBe(403);
    const boss = await loginToClub(t, 'prestige', prestige.owner);
    const self = await call(t, 'POST', `/club/members/${prestige.owner}/recovery`, {
      token: boss.accessToken,
      body: { reason: 'Essai sur soi-même' },
    });
    expect(self.status).toBe(403);
    const onBoss = await call(t, 'POST', `/club/members/${prestige.owner}/recovery`, {
      token: hm.accessToken,
      body: { reason: 'Essai sur le patron' },
    });
    expect(onBoss.status).toBe(403);
    const w = await loginToClub(t, 'prestige', prestige.waiters[14]!);
    const denied = await call(t, 'POST', `/club/members/${waiterId}/recovery`, {
      token: w.accessToken,
      body: { reason: 'Essai par un serveur' },
    });
    expect(denied.status).toBe(403);
    const elsewhere = await call(
      t,
      'POST',
      `/club/members/${fx.clubs.baobab.waiters[0]!}/recovery`,
      {
        token: boss.accessToken,
        body: { reason: 'Membre d’un autre club' },
      },
    );
    expect(elsewhere.status).toBe(404);
  });
});

describe('D38 : fournisseurs de messages', () => {
  it('le fournisseur simulé est refusé hors développement (aucun envoi perdu en silence)', async () => {
    const m = new Messaging(t.pool, { factories: {}, allowSimulated: false });
    await expect(m.provider('sms')).rejects.toMatchObject({ code: 'MESSAGING_UNAVAILABLE' });
    const sink: unknown[] = [];
    const dev = new Messaging(t.pool, {
      factories: { simulated: (ch) => new SimulatedProvider(ch, (x) => sink.push(x)) },
      allowSimulated: true,
    });
    const r = await dev.send({
      channel: 'sms',
      to: '+224620000001',
      text: 'essai',
      purpose: 'recovery',
    });
    expect(r.simulated).toBe(true);
    expect(sink).toHaveLength(1);
  });

  it('Orange SMS : jeton OAuth puis demande d’envoi au format de l’API (sans réseau)', async () => {
    const calls: { url: string; body: string }[] = [];
    const fake = ((url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      return Promise.resolve(
        url.endsWith('/oauth/v3/token')
          ? new Response(JSON.stringify({ access_token: 'jeton-factice', expires_in: 3600 }), {
              status: 200,
            })
          : new Response(
              JSON.stringify({
                outboundSMSMessageRequest: { resourceURL: 'https://exemple.invalid/requests/abc' },
              }),
              { status: 201 },
            ),
      );
    }) as unknown as typeof fetch;
    const o = new OrangeSmsProvider(
      { clientId: 'id-factice', clientSecret: 'secret-factice', senderAddress: 'tel:+2240000' },
      fake,
    );
    const r = await o.send({
      channel: 'sms',
      to: '+224620000002',
      text: 'Code 123456',
      purpose: 'recovery',
    });
    expect(r).toEqual({ provider: 'orange_sms', simulated: false, providerMessageId: 'abc' });
    expect(calls[1]?.url).toBe(
      'https://api.orange.com/smsmessaging/v1/outbound/tel%3A%2B2240000/requests',
    );
    expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({
      outboundSMSMessageRequest: { address: 'tel:+224620000002', senderAddress: 'tel:+2240000' },
    });
  });
});
