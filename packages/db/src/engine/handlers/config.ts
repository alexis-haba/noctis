// D46 : espaces et tables (ordinaires et VIP). Création ou modification par le journal d'opérations ;
// rien n'est supprimé (des factures y renvoient) : on désactive. Une table qui porte une facture ouverte
// ne se désactive pas, ni l'espace qui la contient.
import { checkAuthorization } from './authorization.ts';
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

const KEY = 'd46.configurer_les_espaces_et_les_tables';

async function openTabsOn(ctx: OpContext, where: string, id: string): Promise<number> {
  const r = await ctx.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM club.tab t JOIN club.venue_table v ON v.club_id = t.club_id AND v.id = t.table_id
      WHERE t.club_id = $1 AND t.status = 'open' AND ${where} = $2`,
    [ctx.clubId, id],
    'Factures',
  );
  return r.n;
}

export async function areaSave(ctx: OpContext, p: Payload<'area.save'>): Promise<HandlerResult> {
  await ctx.require(KEY, {});
  const same = await ctx.q(
    'SELECT 1 FROM club.area WHERE club_id = $1 AND lower(name) = lower($2) AND id <> $3',
    [ctx.clubId, p.name, p.areaId],
  );
  if (same.length > 0) fail('VALIDATION', 'Un espace porte déjà ce nom');
  if (!p.active && (await openTabsOn(ctx, 'v.area_id', p.areaId)) > 0)
    fail('LINE_STATE', 'Des factures sont ouvertes dans cet espace : il reste actif');
  if (p.defaultCounterId) {
    const ct = await ctx.one<{ active: boolean }>(
      'SELECT active FROM club.counter WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.defaultCounterId],
      'Comptoir',
    );
    if (!ct.active)
      fail('VALIDATION', 'Comptoir désactivé : il ne peut pas être proposé par défaut');
  }
  const r = await ctx.c.query<{ created: boolean }>(
    `INSERT INTO club.area (club_id, id, name, sort, active, default_counter_id) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (club_id, id) DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort, active = EXCLUDED.active,
       default_counter_id = CASE WHEN $7 THEN EXCLUDED.default_counter_id ELSE club.area.default_counter_id END
     RETURNING (xmax = 0) AS created`,
    [
      ctx.clubId,
      p.areaId,
      p.name,
      p.sort,
      p.active,
      p.defaultCounterId ?? null,
      p.defaultCounterId !== undefined,
    ],
  );
  return { nightId: null, result: { areaId: p.areaId, created: r.rows[0]?.created ?? false } };
}

export async function tableSave(ctx: OpContext, p: Payload<'table.save'>): Promise<HandlerResult> {
  await ctx.require(KEY, {});
  const area = await ctx.one<{ name: string; active: boolean }>(
    'SELECT name, active FROM club.area WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.areaId],
    'Espace',
  );
  if (!area.active && p.active) fail('VALIDATION', 'Espace désactivé : réactivez-le d’abord');
  const same = await ctx.q(
    'SELECT 1 FROM club.venue_table WHERE club_id = $1 AND lower(label) = lower($2) AND id <> $3',
    [ctx.clubId, p.label, p.tableId],
  );
  if (same.length > 0) fail('VALIDATION', 'Une table porte déjà ce repère');
  if (!p.active && (await openTabsOn(ctx, 'v.id', p.tableId)) > 0)
    fail('LINE_STATE', 'Une facture est ouverte sur cette table : elle reste active');
  let vipSection: string | null = null;
  if (p.vip) {
    // Une table VIP appartient au carré VIP de son espace ; il est créé avec la première table VIP.
    const s = await ctx.q<{ id: string }>(
      'SELECT id FROM club.vip_section WHERE club_id = $1 AND area_id = $2 ORDER BY name LIMIT 1',
      [ctx.clubId, p.areaId],
    );
    vipSection = s[0]?.id ?? null;
    if (!vipSection) {
      vipSection = (
        await ctx.one<{ id: string }>(
          `INSERT INTO club.vip_section (club_id, area_id, name) VALUES ($1, $2, $3) RETURNING id`,
          [ctx.clubId, p.areaId, `VIP · ${area.name}`],
          'Carré VIP',
        )
      ).id;
      // D49 (proposition) : un nouveau carré VIP reprend le tarif VIP en vigueur dans l'établissement
      // (le plus récent par format), pour qu'une table VIP ne soit jamais vendue au tarif général par
      // oubli. Le tarif propre du carré se règle ensuite dans le catalogue (nouvelles lignes de prix).
      await ctx.c.query(
        `INSERT INTO club.price (club_id, sale_format_id, vip_section_id, price_fg, zero_reason, valid_from, set_by)
         SELECT DISTINCT ON (p.sale_format_id) p.club_id, p.sale_format_id, $2, p.price_fg, p.zero_reason, $3, $4
           FROM club.price p
          WHERE p.club_id = $1 AND p.vip_section_id IS NOT NULL AND p.vip_section_id <> $2
            AND p.valid_from <= $3
          ORDER BY p.sale_format_id, p.valid_from DESC, p.created_at DESC`,
        [ctx.clubId, vipSection, ctx.at, ctx.env.memberId],
      );
    }
  }
  const r = await ctx.c.query<{ created: boolean }>(
    `INSERT INTO club.venue_table (club_id, id, area_id, vip_section_id, label, capacity, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (club_id, id) DO UPDATE SET area_id = EXCLUDED.area_id, vip_section_id = EXCLUDED.vip_section_id,
       label = EXCLUDED.label, capacity = EXCLUDED.capacity, active = EXCLUDED.active
     RETURNING (xmax = 0) AS created`,
    [ctx.clubId, p.tableId, p.areaId, vipSection, p.label, p.capacity ?? null, p.active],
  );
  return { nightId: null, result: { tableId: p.tableId, created: r.rows[0]?.created ?? false } };
}

// ============================================================================ étape 1.7 : comptoirs, emplacements, catalogue
// Écritures du patron (« Sur accord » pour le gérant principal) par le journal d'opérations ; rien n'est
// supprimé : on désactive. Ce qui détermine les sorties de stock est figé après la création (D52).

const PLACES = 's10.creer_les_magasins_et_les_frigos';
/** D68 : patron et gérant principal ; gérant sur délégation explicite. */
const PRODUCTS = 'd68.gerer_le_catalogue';

/** D60 : favoris versionnés (append-only) ; la dernière version d'une portée fait foi. */
export async function favoriteSet(
  ctx: OpContext,
  p: Payload<'favorite.set'>,
): Promise<HandlerResult> {
  if (p.scope === 'counter') {
    // Le gérant qui tient ce comptoir personnalise ses favoris ; le gérant principal et le patron
    // (configuration de la salle, D46) administrent ceux de tous les comptoirs.
    const holds = await ctx.q(
      `SELECT 1 FROM club.shift s JOIN club.night n ON n.club_id = s.club_id AND n.id = s.night_id
        WHERE s.club_id = $1 AND s.counter_id = $2 AND s.holder_member_id = $3 AND s.closed_at IS NULL
          AND n.status = 'operating'`,
      [ctx.clubId, p.counterId, ctx.actor],
    );
    if (holds.length === 0) await ctx.require(KEY, {});
    await ctx.one(
      'SELECT 1 FROM club.counter WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.counterId],
      'Comptoir',
    );
  }
  const known = await ctx.q(
    'SELECT 1 FROM club.sale_format WHERE club_id = $1 AND id = ANY($2::uuid[])',
    [ctx.clubId, p.formatIds],
  );
  if (known.length !== p.formatIds.length) fail('VALIDATION', 'Produit inconnu dans les favoris');
  await ctx.c.query(
    `INSERT INTO club.favorite_list (club_id, id, scope, counter_id, member_id, format_ids, set_by, set_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx.clubId,
      p.listId,
      p.scope,
      p.scope === 'counter' ? p.counterId : null,
      p.scope === 'member' ? ctx.actor : null,
      p.formatIds,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return { nightId: null, result: { listId: p.listId, count: p.formatIds.length } };
}

async function nameTaken(
  ctx: OpContext,
  table: string,
  column: string,
  value: string,
  id: string,
): Promise<boolean> {
  const r = await ctx.q(
    `SELECT 1 FROM club.${table} WHERE club_id = $1 AND lower(${column}) = lower($2) AND id <> $3`,
    [ctx.clubId, value, id],
  );
  return r.length > 0;
}

export async function counterSave(
  ctx: OpContext,
  p: Payload<'counter.save'>,
): Promise<HandlerResult> {
  await ctx.require(PLACES, {});
  if (await nameTaken(ctx, 'counter', 'name', p.name, p.counterId))
    fail('VALIDATION', 'Un comptoir porte déjà ce nom');
  if (p.defaultAreaId)
    await ctx.one(
      'SELECT 1 FROM club.area WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.defaultAreaId],
      'Espace',
    );
  const existing = await ctx.q<{ id: string }>(
    'SELECT id FROM club.counter WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.counterId],
  );
  if (!p.active && existing.length > 0) {
    const open = await ctx.q(
      `SELECT 1 FROM club.shift WHERE club_id = $1 AND counter_id = $2 AND closed_at IS NULL`,
      [ctx.clubId, p.counterId],
    );
    if (open.length > 0)
      fail('LINE_STATE', 'Une caisse est ouverte à ce comptoir : il reste actif');
  }
  if (existing.length === 0 && !p.shelfId) fail('VALIDATION', 'Étagère du comptoir manquante');
  await ctx.c.query(
    `INSERT INTO club.counter (club_id, id, name, default_area_id, active) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (club_id, id) DO UPDATE SET name = EXCLUDED.name, default_area_id = EXCLUDED.default_area_id,
       active = EXCLUDED.active`,
    [ctx.clubId, p.counterId, p.name, p.defaultAreaId ?? null, p.active],
  );
  if (existing.length === 0 && p.shelfId) {
    await ctx.c.query(
      `INSERT INTO club.stock_location (club_id, id, kind, counter_id, name) VALUES ($1, $2, 'counter_shelf', $3, $4)`,
      [ctx.clubId, p.shelfId, p.counterId, `Étagère · ${p.name}`],
    );
  }
  await ctx.audit('counter.save', 'counter', p.counterId, { name: p.name, active: p.active });
  return { nightId: null, result: { counterId: p.counterId, created: existing.length === 0 } };
}

export async function locationSave(
  ctx: OpContext,
  p: Payload<'location.save'>,
): Promise<HandlerResult> {
  await ctx.require(PLACES, {});
  if (p.kind === 'fridge' && !p.counterId)
    fail('VALIDATION', 'Un frigo est rattaché à un comptoir');
  if (p.kind === 'storeroom' && p.counterId)
    fail('VALIDATION', 'Un magasin ne dépend d’aucun comptoir');
  if (p.counterId)
    await ctx.one(
      'SELECT 1 FROM club.counter WHERE club_id = $1 AND id = $2',
      [ctx.clubId, p.counterId],
      'Comptoir',
    );
  if (await nameTaken(ctx, 'stock_location', 'name', p.name, p.locationId))
    fail('VALIDATION', 'Un emplacement porte déjà ce nom');
  const before = await ctx.q<{ kind: string; counter_id: string | null }>(
    'SELECT kind, counter_id FROM club.stock_location WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.locationId],
  );
  const old = before[0];
  if (old && (old.kind !== p.kind || (old.counter_id ?? undefined) !== p.counterId))
    fail('VALIDATION', 'Le type et le comptoir d’un emplacement ne changent pas');
  if (old && !p.active) {
    const held = await ctx.q(
      `SELECT 1 FROM club.ledger_account a JOIN club.ledger_balance b ON b.club_id = a.club_id AND b.account_id = a.id
        WHERE a.club_id = $1 AND a.location_id = $2 AND b.balance <> 0`,
      [ctx.clubId, p.locationId],
    );
    if (held.length > 0) fail('LINE_STATE', 'Cet emplacement contient du stock : il reste actif');
  }
  await ctx.c.query(
    `INSERT INTO club.stock_location (club_id, id, kind, counter_id, name, active) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (club_id, id) DO UPDATE SET name = EXCLUDED.name, active = EXCLUDED.active`,
    [ctx.clubId, p.locationId, p.kind, p.counterId ?? null, p.name, p.active],
  );
  await ctx.audit('location.save', 'stock_location', p.locationId, { kind: p.kind, name: p.name });
  return { nightId: null, result: { locationId: p.locationId, created: !old } };
}

export async function productSave(
  ctx: OpContext,
  p: Payload<'product.save'>,
): Promise<HandlerResult> {
  await ctx.require(PRODUCTS, {});
  if (await nameTaken(ctx, 'product', 'name', p.name, p.productId))
    fail('VALIDATION', 'Un produit porte déjà ce nom');
  const before = await ctx.q<{
    stock_unit: string;
    volume_ml: number | null;
    overrides: string[];
    central_name: string | null;
    central_category: string | null;
    central_subcategory: string | null;
  }>(
    `SELECT p.stock_unit, p.volume_ml, p.overrides, ci.name AS central_name, ci.category AS central_category,
            ci.subcategory AS central_subcategory
       FROM club.product p LEFT JOIN platform.catalog_item ci ON ci.id = p.catalog_item_id
      WHERE p.club_id = $1 AND p.id = $2`,
    [ctx.clubId, p.productId],
  );
  const old = before[0];
  if (old && (old.stock_unit !== p.stockUnit || (old.volume_ml ?? undefined) !== p.volumeMl))
    fail('VALIDATION', 'Unité de stock et volume sont figés : créez un nouveau produit');
  if (p.barcode) {
    const dup = await ctx.q<{ name: string }>(
      'SELECT name FROM club.product WHERE club_id = $1 AND barcode = $2 AND id <> $3',
      [ctx.clubId, p.barcode, p.productId],
    );
    if (dup[0]) fail('VALIDATION', `Ce code-barres désigne déjà « ${dup[0].name} »`);
  }
  // D68 : un champ qui s'écarte de la fiche centrale devient personnalisé et n'est plus jamais écrasé.
  const overrides = new Set(old?.overrides ?? []);
  const centralName = old?.central_name ?? null;
  const centralCategory = old?.central_category ?? null;
  if (centralName !== null && p.name !== centralName) overrides.add('name');
  if (centralCategory !== null && p.category !== centralCategory) overrides.add('category');
  if (
    centralCategory !== null &&
    p.subcategory !== undefined &&
    p.subcategory !== (old?.central_subcategory ?? null)
  )
    overrides.add('category');
  await ctx.c.query(
    `INSERT INTO club.product (club_id, id, name, category, stock_unit, volume_ml, active, barcode, subcategory)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $11)
     ON CONFLICT (club_id, id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category,
       active = EXCLUDED.active, overrides = $9,
       barcode = CASE WHEN $10 THEN EXCLUDED.barcode ELSE club.product.barcode END,
       subcategory = CASE WHEN $12 THEN EXCLUDED.subcategory ELSE club.product.subcategory END`,
    [
      ctx.clubId,
      p.productId,
      p.name,
      p.category,
      p.stockUnit,
      p.volumeMl ?? null,
      p.active,
      p.barcode ?? null,
      [...overrides],
      p.barcode !== undefined,
      p.subcategory ?? null,
      p.subcategory !== undefined,
    ],
  );
  await ctx.audit('product.save', 'product', p.productId, { name: p.name, active: p.active });
  return { nightId: null, result: { productId: p.productId, created: !old } };
}

export async function formatSave(
  ctx: OpContext,
  p: Payload<'format.save'>,
): Promise<HandlerResult> {
  await ctx.require(PRODUCTS, {});
  const product = await ctx.one<{ active: boolean; volume_ml: number | null }>(
    'SELECT active, volume_ml FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  if ((p.unitsOut === undefined) === (p.doseMl === undefined))
    fail('VALIDATION', 'Format : soit des unités sorties, soit une dose en ml', {
      field: 'doseMl',
    });
  if (p.doseMl !== undefined) {
    // 3.4 (S21) : définir une dose relève du patron (gérant principal sur accord) ; la bouteille a un volume connu.
    await checkAuthorization(
      ctx,
      's21.definir_les_doses_par_produit',
      p.authorization ?? { mode: 'own', by: ctx.actor },
      {},
    );
    if (product.volume_ml === null)
      fail('VALIDATION', 'Définir d’abord le volume de la bouteille (ml)', { field: 'doseMl' });
    if (p.doseMl > (product.volume_ml ?? 0))
      fail('VALIDATION', 'Dose supérieure au volume de la bouteille', { field: 'doseMl' });
  }
  if (!product.active && p.active) fail('VALIDATION', 'Produit désactivé : réactivez-le d’abord');
  if (await nameTaken(ctx, 'sale_format', 'label', p.label, p.formatId))
    fail('VALIDATION', 'Un format porte déjà ce nom');
  const before = await ctx.q<{
    product_id: string;
    units_out: number | null;
    dose_ml: number | null;
  }>('SELECT product_id, units_out, dose_ml FROM club.sale_format WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    p.formatId,
  ]);
  const old = before[0];
  if (
    old &&
    (old.product_id !== p.productId ||
      old.units_out !== (p.unitsOut ?? null) ||
      old.dose_ml !== (p.doseMl ?? null))
  )
    fail('VALIDATION', 'Produit, unités sorties et dose sont figés : créez un nouveau format');
  const kind = p.doseMl === undefined ? 'unit' : (p.kind ?? 'custom');
  await ctx.c.query(
    `INSERT INTO club.sale_format (club_id, id, product_id, label, kind, units_out, dose_ml, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (club_id, id) DO UPDATE SET label = EXCLUDED.label, active = EXCLUDED.active`,
    [
      ctx.clubId,
      p.formatId,
      p.productId,
      p.label,
      kind,
      p.unitsOut ?? null,
      p.doseMl ?? null,
      p.active,
    ],
  );
  await ctx.audit('format.save', 'sale_format', p.formatId, { label: p.label, active: p.active });
  return { nightId: null, result: { formatId: p.formatId, created: !old } };
}
