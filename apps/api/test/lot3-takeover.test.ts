// D99 / D100 : lectures « Reprise du stock » et « Règles de gestion » (droits, aveugle, isolation).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, fx, loginToClub, startApp, type TestApp } from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

describe('D100 · règles de gestion', () => {
  it('le patron lit et modifie ; le gérant principal lit seulement ; le serveur est refusé', async () => {
    const c = fx.clubs.prestige;
    const owner = await loginToClub(t, 'prestige', c.owner);
    const r = await call(t, 'GET', '/club/rules', { token: owner.accessToken });
    expect(r.status).toBe(200);
    expect(r.body['canEdit']).toBe(true);
    const defs = r.body['defs'] as { key: string }[];
    expect(defs.map((d) => d.key)).toContain('stock.takeover.mode');
    const values = r.body['values'] as { key: string; scope: string; value: unknown }[];
    expect(values.find((v) => v.key === 'stock.takeover.mode' && v.scope === 'club')?.value).toBe(
      'smart',
    );
    const gp = await loginToClub(t, 'prestige', c.headManager);
    const g = await call(t, 'GET', '/club/rules', { token: gp.accessToken });
    expect(g.status).toBe(200);
    expect(g.body['canEdit']).toBe(false);
    const w = await loginToClub(t, 'prestige', c.waiters[0]!);
    expect((await call(t, 'GET', '/club/rules', { token: w.accessToken })).status).toBe(403);
  });
});

describe('D99 · reprise du stock', () => {
  it('plan calculé par le serveur ; aucune quantité théorique quand un contrôle est exigé', async () => {
    const owner = await loginToClub(t, 'prestige', fx.clubs.prestige.owner);
    const r = await call(t, 'GET', '/club/stock/takeover', { token: owner.accessToken });
    expect(r.status).toBe(200);
    const locs = r.body['locations'] as {
      plan: { required: string };
      detail: unknown;
      bottles: number;
      openBottles: { ml: number | null }[];
      done: unknown;
    }[];
    expect(locs.length).toBeGreaterThan(0);
    for (const l of locs.filter((x) => x.plan.required !== 'none')) {
      expect(l.detail).toBeNull();
      expect(l.openBottles.every((b) => b.ml === null)).toBe(true);
      if (!l.done) expect(l.bottles).toBe(-1);
    }
    // Isolation : un compte d'un autre établissement ne voit que ses propres emplacements.
    const other = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    const o = await call(t, 'GET', '/club/stock/takeover', { token: other.accessToken });
    const ids = new Set((r.body['locations'] as { id: string }[]).map((l) => l.id));
    expect((o.body['locations'] as { id: string }[]).some((l) => ids.has(l.id))).toBe(false);
  });
});

describe('D101 · fournisseurs (API)', () => {
  it('répertoire, fiche, justificatif vérifié par son empreinte ; serveur refusé', async () => {
    const { createHash } = await import('node:crypto');
    const { Device, newId } = await import('./helpers.ts');
    const c = fx.clubs.prestige;
    const owner = await loginToClub(t, 'prestige', c.owner);
    const dev = new Device(owner.clubId, owner.memberId, owner.deviceId);
    const send = async (op: unknown) => {
      const r = await call(t, 'POST', '/club/operations', {
        token: owner.accessToken,
        body: { operations: [op] },
      });
      const res = (r.body['results'] as { status: string }[])[0]!;
      expect(res.status, JSON.stringify(r.body)).toBe('applied');
    };
    const supplierId = newId();
    const name = `Dépôt API ${supplierId.slice(-5)}`;
    await send(dev.op('supplier.save', { supplierId, name, phone: '+224622123456', active: true }));
    const invoiceId = newId();
    await send(
      dev.op('supplier.invoice', { invoiceId, supplierId, docKind: 'invoice', amountFg: 250_000 }),
    );
    const data = Buffer.from('%PDF-1.4 facture de test');
    const attachmentId = newId();
    await send(
      dev.op('attachment.add', {
        attachmentId,
        entityKind: 'supplier_invoice',
        entityId: invoiceId,
        docKind: 'invoice',
        mime: 'application/pdf',
        sizeBytes: data.length,
        sha256: createHash('sha256').update(data).digest('hex'),
      }),
    );
    const bad = await call(t, 'POST', `/club/attachments/${attachmentId}`, {
      token: owner.accessToken,
      body: { data: Buffer.from('autre contenu').toString('base64') },
    });
    expect(bad.status).toBe(422);
    const up = await call(t, 'POST', `/club/attachments/${attachmentId}`, {
      token: owner.accessToken,
      body: { data: data.toString('base64') },
    });
    expect(up.status).toBe(201);
    const got = await call(t, 'GET', `/club/attachments/${attachmentId}`, {
      token: owner.accessToken,
    });
    expect(Buffer.from(String(got.body['data']), 'base64').equals(data)).toBe(true);
    const list = await call(t, 'GET', `/club/suppliers?q=${encodeURIComponent('depot api')}`, {
      token: owner.accessToken,
    });
    expect(list.status).toBe(200);
    const found = (list.body['suppliers'] as { id: string; debtFg: number }[]).find(
      (s) => s.id === supplierId,
    );
    expect(found?.debtFg).toBe(250_000);
    const detail = await call(t, 'GET', `/club/suppliers/${supplierId}`, {
      token: owner.accessToken,
    });
    expect((detail.body['invoices'] as { status: string; attachments: number }[])[0]).toMatchObject(
      {
        status: 'unpaid',
        attachments: 1,
      },
    );
    const w = await loginToClub(t, 'prestige', c.waiters[0]!);
    expect((await call(t, 'GET', '/club/suppliers', { token: w.accessToken })).status).toBe(403);
    const other = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    expect(
      (await call(t, 'GET', `/club/suppliers/${supplierId}`, { token: other.accessToken })).status,
    ).toBe(404);
  });
});

describe('3.4 · bouteilles entamées', () => {
  it('lecture par emplacement ; le patron consulte sans manipuler ; serveur refusé ; isolation', async () => {
    const owner = await loginToClub(t, 'prestige', fx.clubs.prestige.owner);
    const r = await call(t, 'GET', '/club/stock/bottles', { token: owner.accessToken });
    expect(r.status).toBe(200);
    expect(r.body['canHandle']).toBe(false);
    const locs = r.body['locations'] as { id: string }[];
    expect(locs.length).toBeGreaterThan(0);
    const bottles = r.body['bottles'] as { locationId: string; ml: number; volumeMl: number }[];
    const ids = new Set(locs.map((l) => l.id));
    for (const b of bottles) {
      expect(ids.has(b.locationId)).toBe(true);
      expect(Number.isInteger(b.ml)).toBe(true);
    }
    const gp = await loginToClub(t, 'prestige', fx.clubs.prestige.headManager);
    const g = await call(t, 'GET', '/club/stock/bottles', { token: gp.accessToken });
    expect(g.body['canHandle']).toBe(true);
    const w = await loginToClub(t, 'prestige', fx.clubs.prestige.waiters[0]!);
    expect((await call(t, 'GET', '/club/stock/bottles', { token: w.accessToken })).status).toBe(
      403,
    );
    const other = await loginToClub(t, 'baobab', fx.clubs.baobab.owner);
    const o = await call(t, 'GET', '/club/stock/bottles', { token: other.accessToken });
    expect((o.body['locations'] as { id: string }[]).some((l) => ids.has(l.id))).toBe(false);
  });
});
