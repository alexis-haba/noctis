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
