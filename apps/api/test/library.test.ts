// D66 : bibliothèque centrale administrée par le Super Admin ; adoption, photo propre au club et images servies
// (cache immuable), isolées par établissement. Aucun prix ni stock dans la bibliothèque.
import { Device, seal } from '@noctis/db';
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
let sa = '';
const secret = randomBytes(20);
const accountId = newId();
const tag = newId().slice(-6);

/** WebP minimal valide (en-tête RIFF/WEBP). */
const webp = (size = 300) => {
  const b = Buffer.alloc(size, 9);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(size - 8, 4);
  b.write('WEBPVP8 ', 8, 'ascii');
  return b.toString('base64');
};
const raw = async (token: string, url: string) => {
  const r = await t.app.inject({
    method: 'GET',
    url,
    headers: { authorization: `Bearer ${token}` },
  });
  return {
    status: r.statusCode,
    type: r.headers['content-type'],
    cache: r.headers['cache-control'],
    body: r.rawPayload,
  };
};

beforeAll(async () => {
  t = await startApp();
  const phone = '+224611350066';
  await t.admin.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Super Admin (fictif)', $2, true)`,
    [accountId, phone],
  );
  await t.admin.query(
    `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
     VALUES ($1, 'owner', $2, now())`,
    [accountId, seal(secret, `totp:${accountId}`)],
  );
  const pass = pw('super-admin-d66');
  await setPassword(t, accountId, pass);
  const r = await call(t, 'POST', '/auth/login', {
    body: { phone, password: pass, deviceId: newId(), totp: totpAt(secret, totpStep(Date.now())) },
  });
  sa = String(r.body['accessToken']);
});
let ownerSession: Awaited<ReturnType<typeof loginToClub>> | null = null;
/** Une seule connexion du patron pour tout le fichier (limitation des tentatives de connexion). */
async function horizonOwner() {
  ownerSession ??= await loginToClub(t, 'horizon', fx.clubs.horizon.owner);
  return ownerSession;
}
afterAll(async () => {
  await t.close();
});

describe('bibliothèque centrale (D66)', () => {
  it('Super Admin : fiche, illustration, modification journalisée ; unité figée ; un patron n’écrit pas', async () => {
    const owner = await horizonOwner();
    const denied = await call(t, 'POST', '/platform/catalog', {
      token: owner.accessToken,
      body: {
        name: 'x',
        category: 'y',
        stockUnit: 'bottle',
        formatLabel: 'z',
        unitsOut: 1,
        active: true,
      },
    });
    expect(denied.status).toBeGreaterThanOrEqual(403);
    const bad = await call(t, 'POST', '/platform/catalog/images', {
      token: sa,
      body: { data: Buffer.alloc(200).toString('base64') },
    });
    expect(bad.status).toBe(400);
    const img = await call(t, 'POST', '/platform/catalog/images', {
      token: sa,
      body: { data: webp() },
    });
    expect(img.status).toBe(201);
    const body = {
      name: `Soda bibliothèque ${tag}`,
      category: 'Softs',
      stockUnit: 'can',
      volumeMl: 330,
      formatLabel: 'Canette',
      unitsOut: 1,
      imageId: img.body['id'],
      active: true,
    };
    const created = await call(t, 'POST', '/platform/catalog', { token: sa, body });
    expect(created.status).toBe(200);
    const id = String(created.body['id']);
    const frozen = await call(t, 'POST', '/platform/catalog', {
      token: sa,
      body: { ...body, id, volumeMl: 500 },
    });
    expect(frozen.status).toBe(400);
    const renamed = await call(t, 'POST', '/platform/catalog', {
      token: sa,
      body: { ...body, id, name: `Soda ${tag}` },
    });
    expect(renamed.status).toBe(200);
    const dup = await call(t, 'POST', '/platform/catalog', {
      token: sa,
      body: { ...body, name: `Soda ${tag}` },
    });
    expect(dup.status).toBe(409);
    const audit = await t.admin.query(
      "SELECT action FROM platform.platform_audit WHERE target_type = 'catalog_item' AND target_id = $1 ORDER BY at",
      [id],
    );
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual([
      'catalog.create',
      'catalog.update',
    ]);

    // Côté club : fiche proposée, adoption, illustration par défaut servie en cache immuable.
    const lib = await call(t, 'GET', '/club/library', { token: owner.accessToken });
    const items = lib.body['items'] as { id: string; imageId: string }[];
    expect(items.some((x) => x.id === id)).toBe(true);
    const waiter = await loginToClub(t, 'horizon', fx.clubs.horizon.waiters[48]!);
    expect((await call(t, 'GET', '/club/library', { token: waiter.accessToken })).status).toBe(403);
    const pic = await raw(waiter.accessToken, `/club/library/images/${String(img.body['id'])}`);
    expect(pic.status).toBe(200);
    expect(pic.type).toBe('image/webp');
    expect(pic.cache).toContain('immutable');
  });

  it('photo du club : servie à ses membres, introuvable depuis un autre club', async () => {
    const owner = await horizonOwner();
    const d = new Device(owner.clubId, owner.memberId, owner.deviceId);
    const productId = fx.clubs.horizon.products[0]!.id;
    const photoId = newId();
    const res = await call(t, 'POST', '/club/operations', {
      token: owner.accessToken,
      body: {
        operations: [
          d.op('product.photo', {
            productId,
            photo: { photoId, mime: 'image/webp', data: webp(2_000) },
          }),
        ],
      },
    });
    expect((res.body['results'] as { status: string }[])[0]?.status).toBe('applied');
    const mine = await raw(owner.accessToken, `/club/photos/${photoId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.length).toBe(2_000);
    const other = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    expect((await raw(other.accessToken, `/club/photos/${photoId}`)).status).toBe(404);
    const snap = await call(t, 'GET', '/club/config', { token: owner.accessToken });
    const p = (
      snap.body['products'] as { id: string; photo: { kind: string; id: string } | null }[]
    ).find((x) => x.id === productId);
    expect(p?.photo).toEqual({ kind: 'club', id: photoId });
  });
});
