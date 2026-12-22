// D70 : catégories officielles du catalogue central (ordre, ajout, mise en sommeil ; jamais supprimées).
// D71 : configuration par pays, versionnée (devise, fuseau par défaut, format monétaire, tarifs par rôle
// et par formule). Une version est publiée avec un motif et n'est jamais modifiée ; un établissement
// existant garde sa propre configuration. L'ouverture d'un pays reste une décision du fondateur.
import type pg from 'pg';
import { z } from 'zod';
import { ApiError, notFound, parse } from './errors.ts';

const PLANS = ['standard', 'pro'] as const;
const ITEMS = ['owner', 'partner', 'head_manager', 'manager', 'waiter', 'dormant'] as const;

async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

const audit = (
  c: pg.PoolClient,
  accountId: string,
  action: string,
  type: string,
  id: string,
  after: unknown,
  reason?: string,
) =>
  c.query(
    `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, after, reason)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [accountId, action, type, id, after, reason ?? null],
  );

// ------------------------------------------------------------------ catégories (D70)
export async function listCategories(pool: pg.Pool) {
  const r = await pool.query<{ name: string; sort: number; active: boolean }>(
    'SELECT name, sort, active FROM platform.catalog_category ORDER BY sort, name',
  );
  return r.rows;
}

const categorySchema = z.object({
  name: z.string().trim().min(1).max(40),
  sort: z.number().int().min(0).max(10_000),
  active: z.boolean(),
});

export async function saveCategory(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(categorySchema, body);
  return tx(pool, async (c) => {
    const before = (
      await c.query<{ sort: number; active: boolean }>(
        'SELECT sort, active FROM platform.catalog_category WHERE name = $1 FOR UPDATE',
        [b.name],
      )
    ).rows[0];
    await c.query(
      `INSERT INTO platform.catalog_category (name, sort, active) VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE SET sort = EXCLUDED.sort, active = EXCLUDED.active, updated_at = now()`,
      [b.name, b.sort, b.active],
    );
    await audit(
      c,
      accountId,
      before ? 'catalog.category.update' : 'catalog.category.create',
      'catalog_category',
      b.name,
      { before: before ?? null, after: { sort: b.sort, active: b.active } },
    );
    return { name: b.name, sort: b.sort, active: b.active };
  });
}

// ------------------------------------------------------------------ sous-catégories (D73)
export async function listSubcategories(pool: pg.Pool) {
  const r = await pool.query<{ category: string; name: string; sort: number; active: boolean }>(
    'SELECT category, name, sort, active FROM platform.catalog_subcategory ORDER BY category, sort, name',
  );
  return r.rows;
}

const subcategorySchema = z.object({
  category: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(40),
  /** Renommage : nom actuel ; les fiches centrales concernées changent de version. */
  previousName: z.string().trim().min(1).max(40).optional(),
  sort: z.number().int().min(0).max(10_000),
  active: z.boolean(),
});

export async function saveSubcategory(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(subcategorySchema, body);
  return tx(pool, async (c) => {
    const cat = await c.query('SELECT 1 FROM platform.catalog_category WHERE name = $1', [
      b.category,
    ]);
    if (!cat.rowCount) throw new ApiError(400, 'VALIDATION', 'Catégorie inconnue');
    const key = b.previousName ?? b.name;
    const before = (
      await c.query<{ sort: number; active: boolean }>(
        'SELECT sort, active FROM platform.catalog_subcategory WHERE category = $1 AND name = $2 FOR UPDATE',
        [b.category, key],
      )
    ).rows[0];
    if (b.previousName && !before) throw notFound();
    if (b.previousName && b.previousName !== b.name) {
      const clash = await c.query(
        'SELECT 1 FROM platform.catalog_subcategory WHERE category = $1 AND name = $2',
        [b.category, b.name],
      );
      if (clash.rowCount)
        throw new ApiError(400, 'VALIDATION', `« ${b.name} » existe déjà dans ${b.category}`);
      await c.query(
        `UPDATE platform.catalog_subcategory SET name = $3, sort = $4, active = $5, updated_at = now()
          WHERE category = $1 AND name = $2`,
        [b.category, b.previousName, b.name, b.sort, b.active],
      );
      await c.query(
        `UPDATE platform.catalog_item SET subcategory = $3, version = version + 1, updated_at = now()
          WHERE category = $1 AND subcategory = $2`,
        [b.category, b.previousName, b.name],
      );
    } else {
      await c.query(
        `INSERT INTO platform.catalog_subcategory (category, name, sort, active) VALUES ($1, $2, $3, $4)
         ON CONFLICT (category, name) DO UPDATE SET sort = EXCLUDED.sort, active = EXCLUDED.active,
           updated_at = now()`,
        [b.category, b.name, b.sort, b.active],
      );
    }
    await audit(
      c,
      accountId,
      before ? 'catalog.subcategory.update' : 'catalog.subcategory.create',
      'catalog_subcategory',
      `${b.category}/${b.name}`,
      {
        before: before ? { name: key, ...before } : null,
        after: { name: b.name, sort: b.sort, active: b.active },
      },
    );
    return { category: b.category, name: b.name, sort: b.sort, active: b.active };
  });
}

// ------------------------------------------------------------------ pays (D71)
interface VersionRow {
  id: string;
  country: string;
  version: number;
  currency: string;
  currency_label: string;
  minor_digits: number;
  locale: string;
  timezone: string;
  effective_from: Date;
  reason: string;
  created_at: Date;
}

export async function listMarkets(pool: pg.Pool, accountId: string) {
  const markets = await pool.query<{ country: string; name: string; active: boolean }>(
    'SELECT country, name, active FROM platform.market ORDER BY active DESC, name',
  );
  // Décompte par fonction dédiée (RLS de platform.club, profil revérifié en base).
  const counts = await pool.query<{ country: string; clubs: string }>(
    'SELECT country, clubs FROM platform.market_club_counts($1)',
    [accountId],
  );
  const clubsOf = (country: string) =>
    Number(counts.rows.find((x) => x.country === country)?.clubs ?? 0);
  const versions = await pool.query<VersionRow>(
    `SELECT id, country, version, currency, currency_label, minor_digits, locale, timezone, effective_from,
            reason, created_at
       FROM platform.market_version ORDER BY country, version DESC`,
  );
  const tariffs = await pool.query<{
    market_version_id: string;
    plan: string;
    item: string;
    amount: string | null;
  }>('SELECT market_version_id, plan, item, amount FROM platform.market_tariff');
  const view = (v: VersionRow) => ({
    id: v.id,
    version: v.version,
    currency: v.currency,
    currencyLabel: v.currency_label,
    minorDigits: v.minor_digits,
    locale: v.locale,
    timezone: v.timezone,
    effectiveFrom: v.effective_from.toISOString(),
    reason: v.reason,
    createdAt: v.created_at.toISOString(),
    // Montants en entiers de la devise ; NULL = indisponible ; liste vide = grille à définir.
    tariffs: tariffs.rows
      .filter((t) => t.market_version_id === v.id)
      .map((t) => ({
        plan: t.plan,
        item: t.item,
        amount: t.amount === null ? null : Number(t.amount),
      })),
  });
  return markets.rows.map((m) => {
    const all = versions.rows.filter((v) => v.country === m.country);
    return {
      country: m.country,
      name: m.name,
      active: m.active,
      clubs: clubsOf(m.country),
      current: all[0] ? view(all[0]) : null,
      history: all.map((v) => ({
        version: v.version,
        createdAt: v.created_at.toISOString(),
        reason: v.reason,
      })),
    };
  });
}

const versionSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  currencyLabel: z.string().trim().min(1).max(8),
  minorDigits: z.number().int().min(0).max(3),
  locale: z.string().regex(/^[a-z]{2}-[A-Z]{2}$/),
  timezone: z.string().min(3).max(60),
  reason: z.string().trim().min(3).max(500),
  tariffs: z
    .array(
      z.object({
        plan: z.enum(PLANS),
        item: z.enum(ITEMS),
        amount: z.number().int().min(0).max(1_000_000_000_000).nullable(),
      }),
    )
    .max(PLANS.length * ITEMS.length),
});

export async function publishMarketVersion(
  pool: pg.Pool,
  accountId: string,
  country: string,
  body: unknown,
) {
  const b = parse(versionSchema, body);
  if (!Intl.supportedValuesOf('timeZone').includes(b.timezone))
    throw new ApiError(400, 'INVALID_TIMEZONE', 'Fuseau horaire inconnu');
  const keys = new Set(b.tariffs.map((t) => `${t.plan}:${t.item}`));
  if (keys.size !== b.tariffs.length)
    throw new ApiError(400, 'DUPLICATE_TARIFF', 'Un tarif est saisi deux fois');
  return tx(pool, async (c) => {
    const m = (
      await c.query<{ country: string }>('SELECT country FROM platform.market WHERE country = $1', [
        country,
      ])
    ).rows[0];
    if (!m) throw notFound();
    // Numérotation sérialisée par pays : deux publications simultanées ne prennent pas le même numéro.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`market:${country}`]);
    const next =
      (
        await c.query<{ v: number }>(
          'SELECT coalesce(max(version), 0) + 1 AS v FROM platform.market_version WHERE country = $1',
          [country],
        )
      ).rows[0]?.v ?? 1;
    const id = (
      await c.query<{ id: string }>(
        `INSERT INTO platform.market_version (country, version, currency, currency_label, minor_digits, locale,
                                              timezone, reason, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          country,
          next,
          b.currency,
          b.currencyLabel,
          b.minorDigits,
          b.locale,
          b.timezone,
          b.reason,
          accountId,
        ],
      )
    ).rows[0]?.id;
    if (!id) throw notFound();
    for (const t of b.tariffs)
      await c.query(
        'INSERT INTO platform.market_tariff (market_version_id, plan, item, amount) VALUES ($1, $2, $3, $4)',
        [id, t.plan, t.item, t.amount],
      );
    await audit(
      c,
      accountId,
      'market.version',
      'market',
      country,
      { version: next, ...b, reason: undefined },
      b.reason,
    );
    return { country, version: next };
  });
}
