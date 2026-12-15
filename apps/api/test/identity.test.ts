// Étape 0.9 : identité, sessions uniques, appareils, invitations, PIN, 2FA, limitation, accès entre clubs, journaux.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32, fromBase32, totpAt, totpStep } from '../src/crypto.ts';
import {
  call,
  confirmIfAsked,
  fx,
  login,
  loginToClub,
  newId,
  pw,
  person,
  setPassword,
  startApp,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

/** Tous les secrets et numéros manipulés par ces tests : aucun ne doit apparaître dans les journaux. */
const secrets = new Set<string>();
const remember = <T extends Record<string, unknown>>(body: T): T => {
  for (const k of ['accessToken', 'refreshToken', 'token', 'approvalKey', 'secret'])
    if (typeof body[k] === 'string') secrets.add(body[k]);
  return body;
};

describe('socle', () => {
  it('santé et contrat OpenAPI', async () => {
    expect((await call(t, 'GET', '/health')).body).toEqual({ status: 'ok', database: 'ok' });
    const doc = await call(t, 'GET', '/openapi.json');
    expect(doc.status).toBe(200);
    expect(Object.keys(doc.body['paths'] as object)).toContain('/auth/login');
  });

  it('format d’erreur unique, sans détail interne', async () => {
    const r = await call(t, 'GET', '/club');
    expect(r.status).toBe(401);
    expect(r.body.error).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(typeof (r.body.error as { requestId?: unknown }).requestId).toBe('string');
    const bad = await call(t, 'POST', '/auth/login', { body: { phone: 'x' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error?.code).toBe('VALIDATION');
  });
});

describe('invitation → activation → mot de passe', () => {
  const club = fx.clubs.baobab;
  let owner: Awaited<ReturnType<typeof loginToClub>>;
  beforeAll(async () => {
    owner = await loginToClub(t, 'baobab', club.owner, pw('patron-baobab-2026'));
    secrets.add(pw('patron-baobab-2026'));
  });

  it('une invitation est à usage unique : le rejeu est refusé', async () => {
    const inv = remember(
      (
        await call(t, 'POST', '/club/invitations', {
          token: owner.accessToken,
          body: { role: 'waiter', displayName: 'Nouvelle serveuse', phone: '+224622000101' },
        })
      ).body,
    );
    secrets.add('+224622000101');
    expect(inv['token']).toMatch(/^nin_/);
    const body = {
      invitationToken: inv['token'],
      password: pw('serveuse-tres-sure-1'),
      deviceId: newId(),
    };
    secrets.add(body.password);
    const ok = await call(t, 'POST', '/auth/activate', { body });
    expect(ok.status).toBe(200);
    remember(ok.body);
    expect(ok.body['clubId']).toBe(club.id);
    const replay = await call(t, 'POST', '/auth/activate', {
      body: { ...body, deviceId: newId() },
    });
    expect(replay.status).toBe(410);
    expect(replay.body.error?.code).toBe('INVITATION_USED');
    // Le nouveau compte se connecte avec son mot de passe.
    const me = await call(t, 'GET', '/me', { token: String(ok.body['accessToken']) });
    expect((me.body['clubs'] as { role: string }[])[0]?.role).toBe('waiter');
  });

  it('une invitation expire', async () => {
    const inv = remember(
      (
        await call(t, 'POST', '/club/invitations', {
          token: owner.accessToken,
          body: { role: 'waiter', displayName: 'Serveur en retard', phone: '+224622000102' },
        })
      ).body,
    );
    t.clock.offsetMs = 73 * 3600_000;
    try {
      const r = await call(t, 'POST', '/auth/activate', {
        body: {
          invitationToken: inv['token'],
          password: pw('serveur-tres-sur-2'),
          deviceId: newId(),
        },
      });
      expect(r.status).toBe(410);
      expect(r.body.error?.code).toBe('INVITATION_EXPIRED');
    } finally {
      t.clock.offsetMs = 0;
    }
  });

  it('mot de passe trop faible refusé ; jeton inconnu refusé', async () => {
    const inv = remember(
      (
        await call(t, 'POST', '/club/invitations', {
          token: owner.accessToken,
          body: { role: 'waiter', displayName: 'Serveur trois', phone: '+224622000103' },
        })
      ).body,
    );
    const weak = await call(t, 'POST', '/auth/activate', {
      body: { invitationToken: inv['token'], password: 'court', deviceId: newId() },
    });
    expect(weak.body.error?.code).toBe('PASSWORD_WEAK');
    const unknown = await call(t, 'POST', '/auth/activate', {
      body: {
        invitationToken: 'nin_inconnu_inconnu_inconnu',
        password: 'x'.repeat(12),
        deviceId: newId(),
      },
    });
    expect(unknown.status).toBe(404);
  });

  it('un serveur ne peut pas inviter ; un gérant principal n’invite pas un gérant principal', async () => {
    const w = await loginToClub(t, 'baobab', club.waiters[2]!);
    const r = await call(t, 'POST', '/club/invitations', {
      token: w.accessToken,
      body: { role: 'waiter', displayName: 'X' },
    });
    expect(r.status).toBe(403);
    const hm = await loginToClub(t, 'baobab', club.headManager);
    const r2 = await call(t, 'POST', '/club/invitations', {
      token: hm.accessToken,
      body: { role: 'head_manager', displayName: 'X' },
    });
    expect(r2.status).toBe(403);
  });

  it('un compte existant rejoint un second club avec SON mot de passe (serveur commun D31)', async () => {
    const prestigeOwner = await loginToClub(
      t,
      'prestige',
      fx.clubs.prestige.owner,
      pw('patron-prestige-2026'),
    );
    secrets.add(pw('patron-prestige-2026'));
    const inv = remember(
      (
        await call(t, 'POST', '/club/invitations', {
          token: prestigeOwner.accessToken,
          body: { role: 'waiter', displayName: 'Serveuse (Prestige)', phone: '+224622000101' },
        })
      ).body,
    );
    const wrong = await call(t, 'POST', '/auth/activate', {
      body: { invitationToken: inv['token'], password: pw('pas-le-bon-mot'), deviceId: newId() },
    });
    expect(wrong.status).toBe(401);
    const right = await call(t, 'POST', '/auth/activate', {
      body: {
        invitationToken: inv['token'],
        password: pw('serveuse-tres-sure-1'),
        deviceId: newId(),
      },
    });
    expect(right.status).toBe(200);
    remember(right.body);
    const me = await call(t, 'GET', '/me', { token: String(right.body['accessToken']) });
    expect((me.body['clubs'] as unknown[]).length).toBe(2);
  });
});

describe('session unique et changement de téléphone (S06)', () => {
  const club = fx.clubs.prestige;
  const p = person('prestige', club.waiters[3]!);
  const pass = pw('serveur-prestige-03');

  it('une seconde connexion révoque la première ; l’ancien jeton est refusé à l’appel suivant', async () => {
    await setPassword(t, p.accountId, pass);
    secrets.add(pass);
    const a = await login(t, p, pass);
    remember({ ...a });
    expect((await call(t, 'GET', '/me', { token: a.accessToken })).status).toBe(200);
    const b = await login(t, p, pass); // nouveau téléphone
    expect(b.replacedOtherDevice).toBe(true);
    remember({ ...b });
    const old = await call(t, 'GET', '/me', { token: a.accessToken });
    expect(old.status).toBe(401);
    expect(old.body.error?.code).toBe('SESSION_REPLACED');
    expect(
      (await call(t, 'POST', '/auth/refresh', { body: { refreshToken: a.refreshToken } })).status,
    ).toBe(401);
    expect((await call(t, 'GET', '/me', { token: b.accessToken })).status).toBe(200);
    const active = await t.admin.query(
      'SELECT count(*)::int AS n FROM platform.session WHERE account_id = $1 AND revoked_at IS NULL',
      [p.accountId],
    );
    expect(active.rows[0]).toEqual({ n: 1 });
  });

  it('le jeton de rafraîchissement tourne ; sa réutilisation ferme la session', async () => {
    const s = await login(t, p, pass);
    const r1 = await call(t, 'POST', '/auth/refresh', { body: { refreshToken: s.refreshToken } });
    expect(r1.status).toBe(200);
    remember(r1.body);
    const reuse = await call(t, 'POST', '/auth/refresh', {
      body: { refreshToken: s.refreshToken },
    });
    expect(reuse.status).toBe(401);
    // La session entière est fermée, y compris le jeton fraîchement émis.
    const after = await call(t, 'GET', '/me', { token: String(r1.body['accessToken']) });
    expect(after.status).toBe(401);
  });

  it('un jeton d’accès expire au bout de 15 minutes ; le rafraîchissement en redonne un', async () => {
    const s = await login(t, p, pass);
    t.clock.offsetMs = 16 * 60_000;
    try {
      expect((await call(t, 'GET', '/me', { token: s.accessToken })).body.error?.code).toBe(
        'SESSION_EXPIRED',
      );
      const r = await call(t, 'POST', '/auth/refresh', { body: { refreshToken: s.refreshToken } });
      remember(r.body);
      expect((await call(t, 'GET', '/me', { token: String(r.body['accessToken']) })).status).toBe(
        200,
      );
    } finally {
      t.clock.offsetMs = 0;
    }
  });
});

describe('PIN par appareil', () => {
  const club = fx.clubs.horizon;
  const p = person('horizon', club.waiters[30]!);
  const pass = pw('serveur-horizon-30');
  const pin = '482917';

  it('PIN trop simple refusé ; PIN valide déverrouille l’appareil enregistré', async () => {
    await setPassword(t, p.accountId, pass);
    secrets.add(pass);
    secrets.add(pin);
    const s = await login(t, p, pass);
    const weak = await call(t, 'POST', '/device/pin', {
      token: s.accessToken,
      body: { pin: '123456' },
    });
    expect(weak.body.error?.code).toBe('PIN_WEAK');
    const set = await call(t, 'POST', '/device/pin', { token: s.accessToken, body: { pin } });
    expect(set.status).toBe(200);
    remember(set.body);
    const u = await call(t, 'POST', '/auth/pin/unlock', {
      body: { accountId: p.accountId, deviceId: s.deviceId, pin },
    });
    expect(u.status).toBe(200);
    remember(u.body);
  });

  it('5 PIN erronés verrouillent l’appareil ; seul le mot de passe débloque', async () => {
    const s = await login(t, p, pass);
    await call(t, 'POST', '/device/pin', { token: s.accessToken, body: { pin } });
    const body = { accountId: p.accountId, deviceId: s.deviceId, pin: '000111' };
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push((await call(t, 'POST', '/auth/pin/unlock', { body, ip: '10.9.9.1' })).status);
    expect(codes).toEqual([401, 401, 401, 401, 423]);
    const good = await call(t, 'POST', '/auth/pin/unlock', {
      body: { ...body, pin },
      ip: '10.9.9.2',
    });
    expect(good.status).toBe(423);
    expect(good.body.error?.code).toBe('PIN_LOCKED');
    await login(t, p, pass, s.deviceId); // mot de passe sur le même appareil
    const again = await call(t, 'POST', '/auth/pin/unlock', {
      body: { ...body, pin },
      ip: '10.9.9.3',
    });
    expect(again.status).toBe(200);
    remember(again.body);
  });

  it('le PIN ne rouvre pas une session remplacée par une connexion sur un autre téléphone', async () => {
    const s = await login(t, p, pass);
    await call(t, 'POST', '/device/pin', { token: s.accessToken, body: { pin } });
    await login(t, p, pass); // autre téléphone
    const r = await call(t, 'POST', '/auth/pin/unlock', {
      body: { accountId: p.accountId, deviceId: s.deviceId, pin },
      ip: '10.9.9.4',
    });
    expect(r.status).toBe(401);
    expect(r.body.error?.code).toBe('SESSION_REPLACED');
  });
});

describe('limitation des tentatives', () => {
  it('5 mots de passe erronés bloquent le numéro, même avec le bon mot de passe ensuite', async () => {
    const p = person('horizon', fx.clubs.horizon.waiters[31]!);
    await setPassword(t, p.accountId, pw('le-bon-mot-de-passe'));
    secrets.add(pw('le-bon-mot-de-passe'));
    for (let i = 0; i < 5; i++) {
      const r = await call(t, 'POST', '/auth/login', {
        body: { phone: p.phone, password: `mauvais-${String(i)}`, deviceId: newId() },
        ip: `10.8.0.${String(i)}`,
      });
      expect(r.status).toBe(401);
    }
    const blocked = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pw('le-bon-mot-de-passe'), deviceId: newId() },
      ip: '10.8.1.1',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error?.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('un numéro inconnu répond comme un mauvais mot de passe (pas d’énumération)', async () => {
    const r = await call(t, 'POST', '/auth/login', {
      body: { phone: '+224699999999', password: pw('peu-importe-ici'), deviceId: newId() },
      ip: '10.7.0.1',
    });
    expect(r.status).toBe(401);
    expect(r.body.error?.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('comptes de la plateforme (D19)', () => {
  const accountId = newId();
  const phone = '+224611000001';
  const pass = pw('support-noctis-2026');
  let secret = '';

  beforeAll(async () => {
    await t.admin.query(
      `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Agent support (fictif)', $2, true)`,
      [accountId, phone],
    );
    await t.admin.query(
      `INSERT INTO platform.platform_staff (account_id, profile) VALUES ($1, 'billing')`,
      [accountId],
    );
    await setPassword(t, accountId, pass);
    secrets.add(pass);
    secrets.add(phone);
  });

  it('sans 2FA, un compte de plateforme ne peut que configurer sa 2FA', async () => {
    const s = await login(t, { phone, accountId }, pass);
    for (const [m, u] of [
      ['GET', '/platform/me'],
      ['GET', '/club'],
      ['POST', `/platform/clubs/${fx.clubs.baobab.id}/subscription`],
      ['POST', '/session/club'],
    ] as const) {
      const r = await call(t, m, u, { token: s.accessToken, body: {} });
      expect(r.status, u).toBe(403);
      expect(r.body.error?.code).toBe('MFA_SETUP_REQUIRED');
    }
    const setup = await call(t, 'POST', '/auth/mfa/setup', { token: s.accessToken });
    expect(setup.status).toBe(200);
    secret = String(setup.body['secret']);
    secrets.add(secret);
    const code = totpAt(fromBase32(secret), totpStep(Date.now()));
    const en = await call(t, 'POST', '/auth/mfa/enable', { token: s.accessToken, body: { code } });
    expect(en.body).toEqual({ scope: 'full' });
    expect((await call(t, 'GET', '/platform/me', { token: s.accessToken })).body).toEqual({
      profile: 'billing',
    });
  });

  it('ensuite la connexion exige le code ; un code déjà utilisé est refusé', async () => {
    const noCode = await call(t, 'POST', '/auth/login', {
      body: { phone, password: pass, deviceId: newId() },
    });
    expect(noCode.body.error?.code).toBe('MFA_REQUIRED');
    const step = totpStep(Date.now()) + 1;
    const code = totpAt(fromBase32(secret), step);
    const ok = await call(t, 'POST', '/auth/login', {
      body: { phone, password: pass, deviceId: newId(), totp: code },
    });
    expect(ok.status).toBe(200);
    remember(ok.body);
    const replay = await call(t, 'POST', '/auth/login', {
      body: { phone, password: pass, deviceId: newId(), totp: code },
    });
    expect(replay.body.error?.code).toBe('MFA_INVALID');
    expect(base32(fromBase32(secret))).toBe(secret);
  });

  it('un compte de plateforme n’accède à aucun club (pas de membre)', async () => {
    t.clock.offsetMs = 90_000; // code suivant (un code TOTP ne sert qu'une fois)
    try {
      const code = totpAt(fromBase32(secret), totpStep(Date.now() + 90_000));
      const deviceId = newId();
      const s = await confirmIfAsked(
        t,
        await call(t, 'POST', '/auth/login', {
          body: { phone, password: pass, deviceId, totp: code },
        }),
        deviceId,
      );
      expect(s.status).toBe(200);
      const r = await call(t, 'POST', '/session/club', {
        token: String(s.body['accessToken']),
        body: { clubId: fx.clubs.baobab.id },
      });
      expect(r.status).toBe(404);
    } finally {
      t.clock.offsetMs = 0;
    }
  });
});

describe('tentatives d’accès entre établissements', () => {
  it('un identifiant du club B avec une session du club A renvoie « introuvable », jamais « interdit »', async () => {
    const a = await loginToClub(t, 'baobab', fx.clubs.baobab.waiters[3]!);
    const b = fx.clubs.horizon;
    for (const url of [
      `/club/members/${b.headManager}`,
      `/club/members/${b.owner}`,
      `/club/rights/${b.waiters[0]!}`,
      `/club/nights/${newId()}`,
    ]) {
      const r = await call(t, 'GET', url, { token: a.accessToken });
      expect(r.status, url).toBe(404);
      expect(r.body.error?.code).toBe('NOT_FOUND');
    }
    // Choisir un club dont on n'est pas membre : introuvable.
    const sel = await call(t, 'POST', '/session/club', {
      token: a.accessToken,
      body: { clubId: b.id },
    });
    expect(sel.status).toBe(404);
    // Une opération qui vise le club B : introuvable, rien n'est écrit.
    const op = {
      id: newId(),
      clubId: b.id,
      type: 'night.end_service',
      schemaVersion: 1,
      memberId: a.memberId,
      occurredAt: new Date().toISOString(),
      capturedOffline: false,
      source: 'app',
      payload: { nightId: newId() },
    };
    const r = await call(t, 'POST', '/club/operations', {
      token: a.accessToken,
      body: { operations: [op] },
    });
    expect(r.status).toBe(404);
    const written = await t.admin.query('SELECT 1 FROM club.operation WHERE id = $1', [op.id]);
    expect(written.rowCount).toBe(0);
  });

  it('le patron commun change de club ; chaque club ne voit que ses données', async () => {
    const o = await loginToClub(t, 'prestige', fx.clubs.prestige.owner, pw('patron-prestige-2026'));
    const prestigeHm = fx.clubs.prestige.headManager;
    expect(
      (await call(t, 'GET', `/club/members/${prestigeHm}`, { token: o.accessToken })).status,
    ).toBe(200);
    const sw = await call(t, 'POST', '/session/club', {
      token: o.accessToken,
      body: { clubId: fx.clubs.horizon.id },
    });
    expect(sw.status).toBe(200);
    expect(sw.body['deviceShortCode']).toMatch(/^[A-Z0-9]{2}$/);
    expect(
      (await call(t, 'GET', `/club/members/${prestigeHm}`, { token: o.accessToken })).status,
    ).toBe(404);
    expect(
      (
        await call(t, 'GET', `/club/members/${fx.clubs.horizon.headManager}`, {
          token: o.accessToken,
        })
      ).status,
    ).toBe(200);
    const info = await call(t, 'GET', '/club', { token: o.accessToken });
    expect(info.body).toMatchObject({ clubId: fx.clubs.horizon.id, plan: 'pro' });
  });
});

describe('journaux techniques (invariant 15)', () => {
  it('aucun mot de passe, PIN, jeton, secret ni numéro de téléphone n’apparaît dans les journaux', () => {
    const all = t.logs.join('\n');
    expect(t.logs.length).toBeGreaterThan(50);
    const leaks = [...secrets].filter((s) => s.length >= 6 && all.includes(s));
    expect(leaks).toEqual([]);
    for (const p of fx.people.slice(0, 50)) expect(all.includes(p.phone)).toBe(false);
    expect(all).not.toMatch(/n(at|rt|in)_[\w-]{20,}/);
    expect(all).not.toMatch(/\+224\d{9}/);
  });
});
