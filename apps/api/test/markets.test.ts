// D70 : catégories officielles du catalogue central ; D71 : configuration par pays, versionnée.
import { seal } from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
import { call, newId, pw, setPassword, startApp, type TestApp } from './helpers.ts';

let t: TestApp;
const tokens: Record<'owner' | 'support', string> = { owner: '', support: '' };

/** Deux comptes plateforme propres à ce fichier : propriétaire et support. */
async function staff(profile: 'owner' | 'support', phone: string) {
  const id = newId();
  const secret = randomBytes(20);
  await t.admin.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, $2, $3, true)`,
    [id, `Plateforme ${profile} (fictif)`, phone],
  );
  await t.admin.query(
    `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
     VALUES ($1, $2, $3, now())`,
    [id, profile, seal(secret, `totp:${id}`)],
  );
  const pass = pw(`markets-${profile}`);
  await setPassword(t, id, pass);
  const r = await call(t, 'POST', '/auth/login', {
    body: { phone, password: pass, deviceId: newId(), totp: totpAt(secret, totpStep(Date.now())) },
  });
  return String(r.body['accessToken']);
}

beforeAll(async () => {
  t = await startApp();
  tokens.owner = await staff('owner', '+224611350077');
  tokens.support = await staff('support', '+224611350078');
});
afterAll(async () => {
  await t.close();
});

describe('D70 · catégories officielles', () => {
  it('liste les neuf catégories dans l’ordre et reclasse les fiches de départ', async () => {
    const r = await call(t, 'GET', '/platform/catalog/categories', { token: tokens.support });
    expect(r.status).toBe(200);
    const names = (r.body['categories'] as { name: string }[]).map((c) => c.name);
    expect(names.slice(0, 9)).toEqual([
      'Eaux',
      'Softs',
      'Jus',
      'Énergisants',
      'Bières',
      'Vins',
      'Champagnes',
      'Spiritueux',
      'Liqueurs',
    ]);
    const items = await t.admin.query<{ name: string; category: string }>(
      `SELECT name, category FROM platform.catalog_item
        WHERE name IN ('Eau minérale Coyah 50 cl', 'Baileys Original 70 cl', 'Skol 65 cl', 'Coca-Cola 33 cl')`,
    );
    const cat = Object.fromEntries(items.rows.map((x) => [x.name, x.category]));
    expect(cat).toMatchObject({
      'Eau minérale Coyah 50 cl': 'Eaux',
      'Baileys Original 70 cl': 'Liqueurs',
      'Skol 65 cl': 'Bières',
      'Coca-Cola 33 cl': 'Softs',
    });
  });

  it('le Super Admin ajoute et met en sommeil une catégorie (journalisé) ; le support ne modifie rien', async () => {
    const name = `Cocktails ${newId().slice(-5)}`;
    const denied = await call(t, 'POST', '/platform/catalog/categories', {
      token: tokens.support,
      body: { name, sort: 95, active: true },
    });
    expect(denied.status).toBeGreaterThanOrEqual(403);
    const ok = await call(t, 'POST', '/platform/catalog/categories', {
      token: tokens.owner,
      body: { name, sort: 95, active: true },
    });
    expect(ok.status).toBe(200);
    await call(t, 'POST', '/platform/catalog/categories', {
      token: tokens.owner,
      body: { name, sort: 95, active: false },
    });
    const row = await t.admin.query<{ active: boolean }>(
      'SELECT active FROM platform.catalog_category WHERE name = $1',
      [name],
    );
    expect(row.rows[0]?.active).toBe(false);
    const log = await t.admin.query<{ action: string }>(
      `SELECT action FROM platform.platform_audit WHERE target_type = 'catalog_category' AND target_id = $1 ORDER BY id`,
      [name],
    );
    expect(log.rows.map((x) => x.action)).toEqual([
      'catalog.category.create',
      'catalog.category.update',
    ]);
  });
});

describe('D71 · configuration par pays', () => {
  it('la Guinée est le seul pays ouvert ; sa grille initiale reprend D1 en entiers', async () => {
    const r = await call(t, 'GET', '/platform/markets', { token: tokens.support });
    expect(r.status).toBe(200);
    const markets = r.body['markets'] as {
      country: string;
      active: boolean;
      current: {
        currency: string;
        timezone: string;
        tariffs: { plan: string; item: string; amount: number | null }[];
      };
    }[];
    expect(markets.filter((m) => m.active).map((m) => m.country)).toEqual(['GN']);
    const gn = markets.find((m) => m.country === 'GN');
    expect(gn?.current.currency).toBe('GNF');
    expect(gn?.current.timezone).toBe('Africa/Conakry');
    const amount = (plan: string, item: string) =>
      gn?.current.tariffs.find((x) => x.plan === plan && x.item === item)?.amount;
    expect(amount('pro', 'owner')).toBe(500000);
    expect(amount('standard', 'partner')).toBeNull();
    expect(markets.find((m) => m.country === 'SN')?.current.currency).toBe('XOF');
    // Décompte réel malgré la RLS de platform.club : les établissements des fixtures sont guinéens.
    expect((gn as unknown as { clubs: number }).clubs).toBeGreaterThanOrEqual(3);
  });

  it('publie une nouvelle version (motif obligatoire) sans toucher aux versions passées ni aux établissements', async () => {
    const body = {
      currency: 'XOF',
      currencyLabel: 'F CFA',
      minorDigits: 0,
      locale: 'fr-SN',
      timezone: 'Africa/Dakar',
      reason: 'Grille de préparation Sénégal',
      tariffs: [{ plan: 'pro', item: 'owner', amount: 30000 }],
    };
    expect(
      (await call(t, 'POST', '/platform/markets/SN/versions', { token: tokens.support, body }))
        .status,
    ).toBeGreaterThanOrEqual(403);
    expect(
      (
        await call(t, 'POST', '/platform/markets/SN/versions', {
          token: tokens.owner,
          body: { ...body, timezone: 'Afrique/Dakar' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(t, 'POST', '/platform/markets/SN/versions', {
          token: tokens.owner,
          body: { ...body, reason: '' },
        })
      ).status,
    ).toBe(400);
    const before = await t.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM platform.market_version WHERE country = 'SN'`,
    );
    const ok = await call(t, 'POST', '/platform/markets/SN/versions', {
      token: tokens.owner,
      body,
    });
    expect(ok.status).toBe(200);
    expect(ok.body['version']).toBe((before.rows[0]?.n ?? 0) + 1);
    // Append-only : une version publiée ne se modifie pas.
    await expect(
      t.admin.query(`UPDATE platform.market_version SET reason = 'x' WHERE country = 'SN'`),
    ).rejects.toThrow();
    // Les établissements guinéens gardent leur configuration.
    const clubs = await t.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM platform.club WHERE currency <> 'GNF' OR timezone <> 'Africa/Conakry'`,
    );
    expect(clubs.rows[0]?.n).toBe(0);
  });

  it('un établissement ne peut pas être créé dans un pays non ouvert', async () => {
    await expect(
      t.admin.query(
        `INSERT INTO platform.club (name, entry_regime, country) VALUES ('Club fictif Dakar', 'free', 'SN')`,
      ),
    ).rejects.toThrow(/MARKET_INACTIVE/);
    await expect(
      t.admin.query(
        `INSERT INTO platform.club (name, entry_regime, country) VALUES ('Club fictif inconnu', 'free', 'ZZ')`,
      ),
    ).rejects.toThrow();
  });
});

describe('D73 · sous-catégories facultatives', () => {
  it('classement validé : Baileys en Liqueurs / Crème, Martini Bianco en Vins / Vermouth, Malta en Softs', async () => {
    const r = await call(t, 'GET', '/platform/catalog/categories', { token: tokens.support });
    const subs = (r.body['subcategories'] as { category: string; name: string }[]).map(
      (x) => `${x.category}/${x.name}`,
    );
    expect(subs).toEqual(
      expect.arrayContaining(['Liqueurs/Crème', 'Vins/Vermouth', 'Vins/Mousseux']),
    );
    const items = await t.admin.query<{
      name: string;
      category: string;
      subcategory: string | null;
    }>(
      `SELECT name, category, subcategory FROM platform.catalog_item
        WHERE name IN ('Baileys Original 70 cl', 'Martini Bianco 1 l', 'Malta Guinness 33 cl') ORDER BY name`,
    );
    expect(items.rows).toEqual([
      { name: 'Baileys Original 70 cl', category: 'Liqueurs', subcategory: 'Crème' },
      { name: 'Malta Guinness 33 cl', category: 'Softs', subcategory: null },
      { name: 'Martini Bianco 1 l', category: 'Vins', subcategory: 'Vermouth' },
    ]);
  });

  it('création, renommage (les fiches suivent, nouvelle version), sommeil ; support en lecture seule', async () => {
    const name = `Rosé ${newId().slice(-6)}`;
    const body = { category: 'Vins', name, sort: 90, active: true };
    expect(
      (await call(t, 'POST', '/platform/catalog/subcategories', { token: tokens.support, body }))
        .status,
    ).toBe(403);
    expect(
      (await call(t, 'POST', '/platform/catalog/subcategories', { token: tokens.owner, body }))
        .status,
    ).toBe(200);
    // Fiche rattachée, puis renommage de la sous-catégorie.
    const item = await call(t, 'POST', '/platform/catalog', {
      token: tokens.owner,
      body: {
        name: `Vin test ${newId().slice(-6)}`,
        category: 'Vins',
        subcategory: name,
        stockUnit: 'bottle',
        volumeMl: 750,
        formatLabel: 'Bouteille',
        unitsOut: 1,
        active: true,
      },
    });
    expect(item.status).toBe(200);
    const id = String(item.body['id']);
    const v0 =
      (
        await t.admin.query<{ version: number }>(
          'SELECT version FROM platform.catalog_item WHERE id = $1',
          [id],
        )
      ).rows[0]?.version ?? 0;
    const renamed = `${name} sec`;
    const rn = await call(t, 'POST', '/platform/catalog/subcategories', {
      token: tokens.owner,
      body: { ...body, name: renamed, previousName: name },
    });
    expect(rn.status).toBe(200);
    const after = (
      await t.admin.query<{ subcategory: string; version: number }>(
        'SELECT subcategory, version FROM platform.catalog_item WHERE id = $1',
        [id],
      )
    ).rows[0];
    expect(after).toEqual({ subcategory: renamed, version: v0 + 1 });
    // Mise en sommeil : plus proposée sur une nouvelle fiche ; jamais supprimée.
    await call(t, 'POST', '/platform/catalog/subcategories', {
      token: tokens.owner,
      body: { ...body, name: renamed, active: false },
    });
    const refused = await call(t, 'POST', '/platform/catalog', {
      token: tokens.owner,
      body: {
        name: `Vin test ${newId().slice(-6)}`,
        category: 'Vins',
        subcategory: renamed,
        stockUnit: 'bottle',
        volumeMl: 750,
        formatLabel: 'Bouteille',
        unitsOut: 1,
        active: true,
      },
    });
    expect(refused.status).toBe(400);
    await expect(
      t.admin.query('DELETE FROM platform.catalog_subcategory WHERE name = $1', [renamed]),
    ).rejects.toThrow();
  });
});
