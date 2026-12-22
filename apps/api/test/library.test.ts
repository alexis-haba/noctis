// D66 : bibliothèque centrale administrée par le Super Admin ; adoption, photo propre au club et images servies
// (cache immuable), isolées par établissement. Aucun prix ni stock dans la bibliothèque.
import { Device, seal } from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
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
  b.writeUInt32LE(size - 20, 16);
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
    expect(
      (res.body['results'] as { status: string }[])[0],
      JSON.stringify(res.body),
    ).toMatchObject({
      status: 'applied',
    });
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

// D68 : sources externes configurables (liste blanche d'hôtes), code-barres et suggestions réservés à Pro,
// confirmation humaine (préremplissage seul), propositions modérées par le Super Admin.
describe('enrichissement du catalogue (D68)', () => {
  let stub: Server;
  let host = '';
  let sourceId = '';
  const code = `9${Date.now().toString().slice(-12)}`;
  beforeAll(async () => {
    stub = createServer((req, res) => {
      if (req.url?.startsWith(`/api/v2/product/${code}.json`)) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            status: 1,
            product: {
              product_name: `Soda importé ${tag}`,
              brands: 'Marque A, Marque B',
              quantity: '33 cl',
              image_front_url: `http://${host}/front.webp`,
            },
          }),
        );
      } else if (req.url === '/front.webp') {
        res.setHeader('content-type', 'image/webp');
        res.end(Buffer.from(webp(500), 'base64'));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((ok) => stub.listen(0, '127.0.0.1', ok));
    host = `127.0.0.1:${String((stub.address() as AddressInfo).port)}`;
    // Une seule source active pendant ce test (les sources ne se suppriment pas).
    await t.admin.query('UPDATE platform.catalog_source SET enabled = false WHERE enabled');
  });
  afterAll(async () => {
    if (sourceId)
      await t.admin.query('UPDATE platform.catalog_source SET enabled = false WHERE id = $1', [
        sourceId,
      ]);
    await new Promise((ok) => stub.close(ok));
  });

  it('Super Admin configure une source ; un patron ne le peut pas', async () => {
    const body = {
      name: `Source test ${tag}`,
      provider: 'openfoodfacts',
      baseUrl: `http://${host}`,
      imageHosts: [host],
      licence: 'ODbL (test)',
      barcode: true,
      images: true,
      enabled: true,
    };
    const owner = await horizonOwner();
    expect(
      (await call(t, 'POST', '/platform/catalog/sources', { token: owner.accessToken, body }))
        .status,
    ).toBeGreaterThanOrEqual(403);
    const r = await call(t, 'POST', '/platform/catalog/sources', { token: sa, body });
    expect(r.status).toBe(200);
    sourceId = String(r.body['id']);
    const list = await call(t, 'GET', '/platform/catalog/sources', { token: sa });
    expect(
      (list.body['sources'] as { id: string; enabled: boolean }[]).find((s) => s.id === sourceId)
        ?.enabled,
    ).toBe(true);
  });

  it('code-barres (Pro) : préremplissage depuis la source, sans écriture ; refusé en Standard', async () => {
    const owner = await horizonOwner();
    const r = await call(t, 'GET', `/club/catalog/barcode/${code}`, { token: owner.accessToken });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      match: 'external',
      prefill: {
        name: `Soda importé ${tag}`,
        brand: 'Marque A',
        volumeMl: 330,
        barcode: code,
        imageUrl: `http://${host}/front.webp`,
      },
    });
    const n = await t.admin.query('SELECT 1 FROM club.product WHERE barcode = $1', [code]);
    expect(n.rowCount).toBe(0);
    const std = await loginToClub(t, 'prestige', fx.clubs.prestige.owner);
    ownerSession = null; // même compte patron possible : la nouvelle session remplace l'ancienne
    expect(
      (await call(t, 'GET', `/club/catalog/barcode/${code}`, { token: std.accessToken })).status,
    ).toBe(403);
    const rights = await call(t, 'GET', '/club/catalog/rights', { token: std.accessToken });
    expect(rights.body).toMatchObject({ catalog: true, barcode: false, externalPhotos: false });
  });

  it('image externe : relayée seulement depuis un hôte autorisé', async () => {
    const owner = await horizonOwner();
    const okImg = await raw(
      owner.accessToken,
      `/club/catalog/external-image?u=${encodeURIComponent(`http://${host}/front.webp`)}`,
    );
    expect(okImg.status).toBe(200);
    expect(okImg.type).toBe('image/webp');
    for (const u of [
      'http://127.0.0.1:3180/health',
      'http://169.254.169.254/latest',
      'file:///etc/passwd',
    ])
      expect(
        (await raw(owner.accessToken, `/club/catalog/external-image?u=${encodeURIComponent(u)}`))
          .status,
      ).toBe(403);
  });

  it('proposition au catalogue central : modérée par le Super Admin, une seule décision', async () => {
    const owner = await horizonOwner();
    const d = new Device(owner.clubId, owner.memberId, owner.deviceId);
    const proposalId = newId();
    const pcode = `5${Date.now().toString().slice(-12)}`;
    const res = await call(t, 'POST', '/club/operations', {
      token: owner.accessToken,
      body: {
        operations: [
          d.op('catalog.propose', {
            proposalId,
            name: `Proposé ${tag}`,
            category: 'Jus',
            stockUnit: 'bottle',
            volumeMl: 500,
            barcode: pcode,
            image: webp(700),
          }),
        ],
      },
    });
    expect(
      (res.body['results'] as { status: string }[])[0],
      JSON.stringify(res.body),
    ).toMatchObject({
      status: 'applied',
    });
    const mine = await call(t, 'GET', '/club/catalog/proposals', { token: owner.accessToken });
    expect(
      (mine.body['proposals'] as { id: string; status: string }[]).find((p) => p.id === proposalId)
        ?.status,
    ).toBe('pending');
    const queue = await call(t, 'GET', '/platform/catalog/proposals', { token: sa });
    const entry = (queue.body['proposals'] as Record<string, unknown>[]).find(
      (p) => p['id'] === proposalId,
    );
    expect(entry).toBeDefined();
    expect(entry).not.toHaveProperty('clubId');
    expect((await raw(sa, `/platform/catalog/proposals/${proposalId}/image`)).status).toBe(200);
    const dec = await call(t, 'POST', `/platform/catalog/proposals/${proposalId}/decide`, {
      token: sa,
      body: { decision: 'accepted' },
    });
    expect(dec.status, t.logs.slice(-3).join('\n')).toBe(200);
    const again = await call(t, 'POST', `/platform/catalog/proposals/${proposalId}/decide`, {
      token: sa,
      body: { decision: 'rejected', reason: 'Doublon' },
    });
    expect(again.status).toBe(409);
    const item = await t.admin.query<{ name: string }>(
      'SELECT ci.name FROM platform.catalog_barcode b JOIN platform.catalog_item ci ON ci.id = b.item_id WHERE b.code = $1',
      [pcode],
    );
    expect(item.rows[0]?.name).toBe(`Proposé ${tag}`);
    const after = await call(t, 'GET', '/club/catalog/proposals', { token: owner.accessToken });
    expect(
      (after.body['proposals'] as { id: string; status: string }[]).find((p) => p.id === proposalId)
        ?.status,
    ).toBe('accepted');
  });
});
