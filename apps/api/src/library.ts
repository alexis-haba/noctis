// D66/D68 : bibliothèque centrale de produits (Super Admin), sources externes autorisées, propositions des
// établissements, recherche par code-barres et suggestions de photos (confirmation humaine, rien d'automatique).
// La bibliothèque ne porte ni prix, ni coût, ni stock : ils restent propres à chaque établissement.
import { createHash } from 'node:crypto';
import { decideFor, withClub } from '@noctis/db';
import { MAX_PHOTO_BYTES, webpChunks, webpMetadata } from '@noctis/domain';
import type pg from 'pg';
import { z } from 'zod';
import { ApiError, forbidden, notFound, parse } from './errors.ts';

export interface LibraryItem {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  subcategory: string | null;
  stockUnit: 'bottle' | 'can' | 'unit';
  volumeMl: number | null;
  packaging: string | null;
  formatLabel: string;
  unitsOut: number;
  imageId: string | null;
  barcodes: string[];
  countries: string[];
  version: number;
  active: boolean;
}

const SELECT = `SELECT ci.id, ci.name, ci.brand, ci.category, ci.subcategory, ci.stock_unit, ci.volume_ml, ci.packaging, ci.format_label,
                       ci.units_out, ci.image_id, ci.version, ci.active, ci.countries,
                       coalesce((SELECT array_agg(code ORDER BY code) FROM platform.catalog_barcode b WHERE b.item_id = ci.id), '{}') AS barcodes
                  FROM platform.catalog_item ci`;
interface Row {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  subcategory: string | null;
  stock_unit: LibraryItem['stockUnit'];
  volume_ml: number | null;
  packaging: string | null;
  format_label: string;
  units_out: number;
  image_id: string | null;
  version: number;
  active: boolean;
  barcodes: string[];
  countries: string[];
}
const view = (x: Row): LibraryItem => ({
  id: x.id,
  name: x.name,
  brand: x.brand,
  category: x.category,
  subcategory: x.subcategory,
  stockUnit: x.stock_unit,
  volumeMl: x.volume_ml,
  packaging: x.packaging,
  formatLabel: x.format_label,
  unitsOut: x.units_out,
  imageId: x.image_id,
  barcodes: x.barcodes,
  countries: x.countries,
  version: x.version,
  active: x.active,
});

/** Super Admin : toutes les fiches ; établissement : fiches actives de son pays seulement (D69). */
export async function listLibrary(
  pool: pg.Pool,
  activeOnly: boolean,
  country?: string,
): Promise<LibraryItem[]> {
  const r = await pool.query<Row>(
    `${SELECT} ${activeOnly ? `WHERE ci.active${country ? ' AND ci.countries @> ARRAY[$1]' : ''}` : ''}
      ORDER BY ci.category, lower(ci.name), ci.volume_ml`,
    activeOnly && country ? [country] : [],
  );
  return r.rows.map(view);
}

const barcode = z.string().regex(/^[0-9]{8,14}$/);
const itemSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  brand: z.string().trim().min(1).max(60).nullable().optional(),
  category: z.string().trim().min(1).max(40),
  subcategory: z.string().trim().min(1).max(40).nullable().optional(),
  stockUnit: z.enum(['bottle', 'can', 'unit']),
  volumeMl: z.number().int().min(1).max(20_000).optional(),
  packaging: z.string().trim().min(1).max(60).nullable().optional(),
  formatLabel: z.string().trim().min(1).max(80),
  unitsOut: z.number().int().min(1).max(48),
  imageId: z.uuid().nullable().optional(),
  barcodes: z.array(barcode).max(10).optional(),
  countries: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .min(1)
    .max(30)
    .optional(),
  active: z.boolean(),
});
type ItemInput = z.infer<typeof itemSchema>;

/** D73 : une sous-catégorie est facultative, mais doit exister, active, sous la catégorie de la fiche. */
export async function checkSubcategory(c: pg.PoolClient, category: string, sub: string | null) {
  if (sub === null) return;
  const r = await c.query(
    'SELECT 1 FROM platform.catalog_subcategory WHERE category = $1 AND name = $2 AND active',
    [category, sub],
  );
  if (!r.rowCount)
    throw new ApiError(400, 'VALIDATION', `Sous-catégorie « ${sub} » inconnue pour ${category}`);
}

/** Création ou modification d'une fiche (unité, contenance, unités sorties figées), dans une transaction. */
async function writeItem(c: pg.PoolClient, b: ItemInput): Promise<string> {
  let id = b.id ?? '';
  await checkSubcategory(c, b.category, b.subcategory ?? null);
  if (b.id) {
    const old = await c.query<Row>(`${SELECT} WHERE ci.id = $1 FOR UPDATE OF ci`, [b.id]);
    const o = old.rows[0];
    if (!o) throw notFound();
    if (
      o.stock_unit !== b.stockUnit ||
      o.volume_ml !== (b.volumeMl ?? null) ||
      o.units_out !== b.unitsOut
    )
      throw new ApiError(
        400,
        'VALIDATION',
        'Unité, contenance et unités sorties sont figées : créez une nouvelle fiche',
      );
    const removed = o.barcodes.filter((x) => !(b.barcodes ?? o.barcodes).includes(x));
    if (removed.length)
      throw new ApiError(400, 'VALIDATION', 'Un code-barres enregistré ne se retire pas');
    // Nouvelle version si l'identité visible change : les établissements se voient proposer la mise à jour.
    const changed =
      o.name !== b.name ||
      o.category !== b.category ||
      o.subcategory !== (b.subcategory ?? null) ||
      o.brand !== (b.brand ?? null) ||
      o.packaging !== (b.packaging ?? null) ||
      o.format_label !== b.formatLabel ||
      o.image_id !== (b.imageId ?? null);
    await c.query(
      `UPDATE platform.catalog_item SET name = $2, brand = $3, category = $4, packaging = $5, format_label = $6,
              image_id = $7, active = $8, version = version + $9, countries = coalesce($10, countries),
              subcategory = $11, updated_at = now() WHERE id = $1`,
      [
        b.id,
        b.name,
        b.brand ?? null,
        b.category,
        b.packaging ?? null,
        b.formatLabel,
        b.imageId ?? null,
        b.active,
        changed ? 1 : 0,
        b.countries ? [...new Set(b.countries)] : null,
        b.subcategory ?? null,
      ],
    );
  } else {
    const r = await c.query<{ id: string }>(
      `INSERT INTO platform.catalog_item (name, brand, category, stock_unit, volume_ml, packaging, format_label,
                                          units_out, image_id, active, countries, subcategory)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, coalesce($11, ARRAY['GN']), $12) RETURNING id`,
      [
        b.name,
        b.brand ?? null,
        b.category,
        b.stockUnit,
        b.volumeMl ?? null,
        b.packaging ?? null,
        b.formatLabel,
        b.unitsOut,
        b.imageId ?? null,
        b.active,
        b.countries ? [...new Set(b.countries)] : null,
        b.subcategory ?? null,
      ],
    );
    id = r.rows[0]?.id ?? '';
  }
  for (const code of b.barcodes ?? [])
    await c.query(
      `INSERT INTO platform.catalog_barcode (code, item_id) VALUES ($1, $2)
       ON CONFLICT (code) DO NOTHING`,
      [code, id],
    );
  const owners = await c.query<{ code: string }>(
    'SELECT code FROM platform.catalog_barcode WHERE code = ANY($1::text[]) AND item_id <> $2',
    [b.barcodes ?? [], id],
  );
  if (owners.rows[0])
    throw new ApiError(
      409,
      'CONFLICT',
      `Le code-barres ${owners.rows[0].code} désigne déjà une autre fiche`,
    );
  return id;
}

/** Pays de l'établissement (D69), lu sous son isolation. */
export async function clubCountry(pool: pg.Pool, clubId: string): Promise<string> {
  return withClub(
    pool,
    clubId,
    async (c) =>
      (
        await c.query<{ country: string }>('SELECT country FROM platform.club WHERE id = $1', [
          clubId,
        ])
      ).rows[0]?.country ?? 'GN',
  );
}

async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    if ((e as { code?: string }).code === '23505')
      throw new ApiError(409, 'CONFLICT', 'Une fiche porte déjà ce nom et cette contenance');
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

export async function saveLibraryItem(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(itemSchema, body);
  return tx(pool, async (c) => {
    const id = await writeItem(c, b);
    await audit(c, accountId, b.id ? 'catalog.update' : 'catalog.create', 'catalog_item', id, {
      name: b.name,
      active: b.active,
    });
    return { id };
  });
}

/** WebP bien formé, 60 Ko au plus, sans métadonnées personnelles (EXIF, XMP). */
export function webpBytes(data: string): Buffer {
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES || webpChunks(bytes) === null)
    throw new ApiError(400, 'VALIDATION', 'Image WebP de 60 Ko au plus attendue');
  if (webpMetadata(bytes).length > 0)
    throw new ApiError(400, 'VALIDATION', 'Image refusée : elle contient des métadonnées');
  return bytes;
}

const insertImage = async (c: pg.Pool | pg.PoolClient, bytes: Buffer, accountId: string) =>
  (
    await c.query<{ id: string }>(
      `INSERT INTO platform.catalog_image (mime, bytes, sha256, author_account_id)
       VALUES ('image/webp', $1, $2, $3) RETURNING id`,
      [bytes, createHash('sha256').update(bytes).digest('hex'), accountId],
    )
  ).rows[0]?.id ?? '';

export async function uploadLibraryImage(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(z.object({ data: z.string().max(Math.ceil(MAX_PHOTO_BYTES / 3) * 4) }), body);
  return { id: await insertImage(pool, webpBytes(b.data), accountId) };
}

export async function libraryImage(pool: pg.Pool, id: string): Promise<Buffer> {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const r = await pool.query<{ bytes: Buffer }>(
    'SELECT bytes FROM platform.catalog_image WHERE id = $1',
    [id],
  );
  const b = r.rows[0]?.bytes;
  if (!b) throw notFound();
  return b;
}

/** Photo propre à l'établissement : lue sous l'isolation du club (RLS). */
export async function clubPhoto(pool: pg.Pool, clubId: string, id: string): Promise<Buffer> {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const b = await withClub(pool, clubId, async (c) => {
    const r = await c.query<{ bytes: Buffer }>(
      'SELECT bytes FROM club.product_photo WHERE club_id = $1 AND id = $2',
      [clubId, id],
    );
    return r.rows[0]?.bytes;
  });
  if (!b) throw notFound();
  return b;
}

/** Droit d'un membre (matrice, ajustements, formule) ; refus explicite sinon. */
export async function requireRight(
  pool: pg.Pool,
  clubId: string,
  memberId: string,
  key: string,
): Promise<void> {
  const d = await withClub(pool, clubId, (c) =>
    decideFor(c, { clubId, memberId, at: new Date().toISOString() }, key, {}),
  );
  if (!d.allowed) throw forbidden('RIGHT_DENIED', d.reason);
}

export async function rightsOf(pool: pg.Pool, clubId: string, memberId: string) {
  const keys = {
    catalog: 'd68.gerer_le_catalogue',
    prices: 's34.modifier_les_prix_par_espace',
    proposePhoto: 'd68.proposer_une_photo',
    proposeCentral: 'd68.proposer_au_catalogue_central',
    barcode: 'd68.rechercher_par_code_barres',
    externalPhotos: 'd68.suggestions_de_photos_externes',
    schedulePrices: 's34.programmer_des_prix_horaires',
  } as const;
  return withClub(pool, clubId, async (c) => {
    const at = new Date().toISOString();
    const out = {} as Record<keyof typeof keys, boolean>;
    for (const [k, key] of Object.entries(keys) as [keyof typeof keys, string][])
      out[k] = (await decideFor(c, { clubId, memberId, at }, key, {})).allowed;
    return out;
  });
}

/**
 * Fiches actives proposées à l'établissement, celles qu'il a adoptées, et les doublons possibles (produit local
 * de même nom ou de même code-barres, non lié) : on lie au lieu de recréer.
 */
export async function clubLibrary(pool: pg.Pool, clubId: string) {
  const items = await listLibrary(pool, true, await clubCountry(pool, clubId));
  const local = await withClub(pool, clubId, async (c) => {
    const r = await c.query<{
      id: string;
      name: string;
      barcode: string | null;
      catalog_item_id: string | null;
    }>('SELECT id, name, barcode, catalog_item_id FROM club.product WHERE club_id = $1', [clubId]);
    return r.rows;
  });
  const adopted = local.flatMap((x) => (x.catalog_item_id ? [x.catalog_item_id] : []));
  const duplicates: Record<string, { productId: string; name: string }> = {};
  for (const i of items) {
    if (adopted.includes(i.id)) continue;
    const d = local.find(
      (x) =>
        !x.catalog_item_id &&
        (x.name.toLowerCase() === i.name.toLowerCase() ||
          (x.barcode !== null && i.barcodes.includes(x.barcode))),
    );
    if (d) duplicates[i.id] = { productId: d.id, name: d.name };
  }
  return { items, adopted, duplicates };
}

// ---------------------------------------------------------------------- sources externes (Super Admin)

interface Source {
  id: string;
  name: string;
  provider: 'openfoodfacts';
  base_url: string;
  image_hosts: string[];
  licence: string;
  barcode: boolean;
  images: boolean;
  enabled: boolean;
}
const sourceSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  provider: z.literal('openfoodfacts'),
  baseUrl: z.url().max(200),
  imageHosts: z.array(z.string().regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/i)).max(10),
  licence: z.string().trim().min(3).max(200),
  barcode: z.boolean(),
  images: z.boolean(),
  enabled: z.boolean(),
});

export async function listSources(pool: pg.Pool) {
  const r = await pool.query<Source>(
    'SELECT id, name, provider, base_url, image_hosts, licence, barcode, images, enabled FROM platform.catalog_source ORDER BY name',
  );
  return r.rows.map((s) => ({
    id: s.id,
    name: s.name,
    provider: s.provider,
    baseUrl: s.base_url,
    imageHosts: s.image_hosts,
    licence: s.licence,
    barcode: s.barcode,
    images: s.images,
    enabled: s.enabled,
  }));
}

export async function saveSource(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(sourceSchema, body);
  return tx(pool, async (c) => {
    const params = [
      b.name,
      b.provider,
      b.baseUrl.replace(/\/+$/, ''),
      b.imageHosts.map((h) => h.toLowerCase()),
      b.licence,
      b.barcode,
      b.images,
      b.enabled,
    ];
    const id = b.id
      ? ((
          await c.query<{ id: string }>(
            `UPDATE platform.catalog_source SET name = $2, provider = $3, base_url = $4, image_hosts = $5,
                    licence = $6, barcode = $7, images = $8, enabled = $9, updated_at = now()
              WHERE id = $1 RETURNING id`,
            [b.id, ...params],
          )
        ).rows[0]?.id ?? '')
      : ((
          await c.query<{ id: string }>(
            `INSERT INTO platform.catalog_source (name, provider, base_url, image_hosts, licence, barcode, images, enabled)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            params,
          )
        ).rows[0]?.id ?? '');
    if (!id) throw notFound();
    await audit(
      c,
      accountId,
      b.id ? 'catalog.source.update' : 'catalog.source.create',
      'catalog_source',
      id,
      {
        name: b.name,
        enabled: b.enabled,
        licence: b.licence,
      },
    );
    return { id };
  });
}

const enabledSources = async (pool: pg.Pool, kind: 'barcode' | 'images') =>
  (
    await pool.query<Source>(
      `SELECT id, name, provider, base_url, image_hosts, licence, barcode, images, enabled
         FROM platform.catalog_source WHERE enabled AND ${kind === 'barcode' ? 'barcode' : 'images'}`,
    )
  ).rows;

/** Appel d'une source : délai court, agent générique (aucune donnée de l'établissement ni de personne). */
async function getJson(url: string): Promise<unknown> {
  try {
    const r = await fetch(url, {
      headers: { 'user-agent': 'NOCTIS-catalogue/1.0', accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

/** « 65 cl », « 330 ml », « 1,5 l » → millilitres entiers (null si illisible). */
export function quantityMl(q: string | undefined): number | null {
  const m = /([0-9]+(?:[.,][0-9]+)?)\s*(ml|cl|l)\b/i.exec(q ?? '');
  if (!m?.[1] || !m[2]) return null;
  const v = Number(m[1].replace(',', '.'));
  const unit = m[2].toLowerCase();
  const ml = Math.round(unit === 'l' ? v * 1000 : unit === 'cl' ? v * 10 : v);
  return ml > 0 && ml <= 20_000 ? ml : null;
}

const offProduct = z.object({
  status: z.number(),
  product: z
    .object({
      product_name: z.string().optional(),
      brands: z.string().optional(),
      quantity: z.string().optional(),
      image_front_url: z.string().optional(),
    })
    .optional(),
});
const offSearch = z.object({
  products: z
    .array(
      z.object({
        product_name: z.string().optional(),
        image_front_small_url: z.string().optional(),
      }),
    )
    .optional(),
});

const allowedImage = (s: Source, url: string | undefined): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') &&
      s.image_hosts.includes(u.host.toLowerCase())
      ? u.toString()
      : null;
  } catch {
    return null;
  }
};

/**
 * D68 : recherche par code-barres (Pro). Ordre : produit du club, fiche centrale, puis sources externes
 * autorisées. Le résultat préremplit seulement : l'utilisateur confirme avant toute saisie.
 */
export async function barcodeLookup(pool: pg.Pool, clubId: string, code: string) {
  if (!/^[0-9]{8,14}$/.test(code))
    throw new ApiError(400, 'VALIDATION', 'Code-barres de 8 à 14 chiffres');
  const local = await withClub(
    pool,
    clubId,
    async (c) =>
      (
        await c.query<{ id: string; name: string }>(
          'SELECT id, name FROM club.product WHERE club_id = $1 AND barcode = $2',
          [clubId, code],
        )
      ).rows[0],
  );
  if (local) return { match: 'local' as const, productId: local.id, name: local.name };
  const central = await pool.query<Row>(
    `${SELECT} WHERE ci.active AND ci.countries @> ARRAY[$2]
        AND ci.id = (SELECT item_id FROM platform.catalog_barcode WHERE code = $1)`,
    [code, await clubCountry(pool, clubId)],
  );
  if (central.rows[0]) return { match: 'central' as const, item: view(central.rows[0]) };
  for (const s of await enabledSources(pool, 'barcode')) {
    const parsed = offProduct.safeParse(
      await getJson(
        `${s.base_url}/api/v2/product/${code}.json?fields=product_name,brands,quantity,image_front_url`,
      ),
    );
    const p = parsed.success && parsed.data.status === 1 ? parsed.data.product : undefined;
    if (!p?.product_name) continue;
    return {
      match: 'external' as const,
      source: { name: s.name, licence: s.licence },
      prefill: {
        name: p.product_name.slice(0, 80),
        brand: p.brands?.split(',')[0]?.trim().slice(0, 60) ?? null,
        volumeMl: quantityMl(p.quantity),
        barcode: code,
        imageUrl: allowedImage(s, p.image_front_url),
      },
    };
  }
  return { match: 'none' as const };
}

/** D68 : suggestions de photos ; bibliothèque centrale toujours, sources externes seulement si autorisé (Pro). */
export async function photoSuggestions(pool: pg.Pool, q: string, external: boolean) {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return { suggestions: [] };
  const words = term
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 4);
  const lib = await pool.query<{ image_id: string; name: string }>(
    `SELECT image_id, name FROM platform.catalog_item
      WHERE active AND image_id IS NOT NULL AND ${words.map((_, i) => `(name ILIKE $${String(i + 1)} OR brand ILIKE $${String(i + 1)})`).join(' AND ')}
      ORDER BY lower(name) LIMIT 6`,
    words.map((w) => `%${w.replace(/[%_\\]/g, '')}%`),
  );
  const suggestions: (
    | { kind: 'library'; id: string; label: string }
    | { kind: 'external'; url: string; label: string; source: string; licence: string }
  )[] = lib.rows.map((r) => ({ kind: 'library', id: r.image_id, label: r.name }));
  if (external)
    for (const s of await enabledSources(pool, 'images')) {
      const parsed = offSearch.safeParse(
        await getJson(
          `${s.base_url}/cgi/search.pl?search_terms=${encodeURIComponent(term)}&search_simple=1&json=1&page_size=6&fields=product_name,image_front_small_url`,
        ),
      );
      for (const p of parsed.success ? (parsed.data.products ?? []) : []) {
        const url = allowedImage(s, p.image_front_small_url);
        if (url)
          suggestions.push({
            kind: 'external',
            url,
            label: (p.product_name ?? term).slice(0, 80),
            source: s.name,
            licence: s.licence,
          });
      }
    }
  return { suggestions: suggestions.slice(0, 12) };
}

/**
 * D68 : image d'une source autorisée, relayée par le serveur (liste blanche d'hôtes : pas de requête arbitraire).
 * L'appareil la recompresse ensuite (ce qui retire toute métadonnée) avant confirmation par l'utilisateur.
 */
export async function externalImage(
  pool: pg.Pool,
  url: string,
): Promise<{ type: string; bytes: Buffer }> {
  const sources = await enabledSources(pool, 'images');
  const barcodeSources = await enabledSources(pool, 'barcode');
  const ok = [...sources, ...barcodeSources].some((s) => allowedImage(s, url) !== null);
  if (!ok) throw forbidden('RIGHT_DENIED', 'Source d’image non autorisée');
  try {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
    const type = r.headers.get('content-type') ?? '';
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error('type');
    const bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.length > 2_000_000) throw new Error('taille');
    return { type, bytes };
  } catch {
    throw new ApiError(502, 'SOURCE_UNAVAILABLE', 'Image indisponible auprès de la source');
  }
}

// ---------------------------------------------------------------------- propositions au catalogue central

interface ProposalRow {
  id: string;
  club_id: string;
  name: string;
  brand: string | null;
  category: string;
  stock_unit: 'bottle' | 'can' | 'unit';
  volume_ml: number | null;
  packaging: string | null;
  barcode: string | null;
  has_image: boolean;
  note: string | null;
  created_at: Date;
  decision: 'accepted' | 'rejected' | null;
  reason: string | null;
  item_id: string | null;
}
const PROPOSALS = `SELECT p.id, p.club_id, p.name, p.brand, p.category, p.stock_unit, p.volume_ml, p.packaging, p.barcode,
                          p.image IS NOT NULL AS has_image, p.note, p.created_at, d.decision, d.reason, d.item_id
                     FROM platform.catalog_proposal p
                     LEFT JOIN platform.catalog_proposal_decision d ON d.proposal_id = p.id`;
const proposalView = (x: ProposalRow) => ({
  id: x.id,
  name: x.name,
  brand: x.brand,
  category: x.category,
  stockUnit: x.stock_unit,
  volumeMl: x.volume_ml,
  packaging: x.packaging,
  barcode: x.barcode,
  hasImage: x.has_image,
  note: x.note,
  createdAt: x.created_at.toISOString(),
  status: x.decision ?? 'pending',
  reason: x.reason,
  itemId: x.item_id,
});

/** Côté club : ses propres propositions et leur sort. */
export async function clubProposals(pool: pg.Pool, clubId: string) {
  const r = await pool.query<ProposalRow>(
    `${PROPOSALS} WHERE p.club_id = $1 ORDER BY p.created_at DESC LIMIT 50`,
    [clubId],
  );
  return { proposals: r.rows.map(proposalView) };
}

/** Super Admin : file de modération (en attente d'abord), sans le nom ni les données de l'établissement. */
export async function listProposals(pool: pg.Pool) {
  const r = await pool.query<ProposalRow>(
    `${PROPOSALS} ORDER BY (d.decision IS NULL) DESC, p.created_at DESC LIMIT 100`,
  );
  return { proposals: r.rows.map(proposalView) };
}

export async function proposalImage(pool: pg.Pool, id: string): Promise<Buffer> {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const r = await pool.query<{ image: Buffer | null }>(
    'SELECT image FROM platform.catalog_proposal WHERE id = $1',
    [id],
  );
  const b = r.rows[0]?.image;
  if (!b) throw notFound();
  return b;
}

/** Acceptation (fiche créée, retouchable) ou refus motivé ; une seule décision, journalisée. */
export async function decideProposal(pool: pg.Pool, accountId: string, id: string, body: unknown) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const b = parse(
    z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('rejected'), reason: z.string().trim().min(3).max(500) }),
      z.object({
        decision: z.literal('accepted'),
        item: itemSchema.omit({ id: true, imageId: true }).partial().optional(),
      }),
    ]),
    body,
  );
  return tx(pool, async (c) => {
    // Table immuable (pas de droit UPDATE, donc pas de FOR UPDATE) : verrou consultatif ; la clé primaire de la
    // décision garantit de toute façon une seule décision.
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`proposal:${id}`]);
    const p = (
      await c.query<ProposalRow & { image: Buffer | null }>(
        `${PROPOSALS.replace('p.image IS NOT NULL AS has_image', 'p.image IS NOT NULL AS has_image, p.image')}
          WHERE p.id = $1`,
        [id],
      )
    ).rows[0];
    if (!p) throw notFound();
    if (p.decision) throw new ApiError(409, 'ALREADY_DONE', 'Proposition déjà traitée');
    let itemId: string | null = null;
    if (b.decision === 'accepted') {
      const imageId = p.image ? await insertImage(c, p.image, accountId) : null;
      const base: ItemInput = {
        name: p.name,
        brand: p.brand,
        category: p.category,
        stockUnit: p.stock_unit,
        ...(p.volume_ml ? { volumeMl: p.volume_ml } : {}),
        packaging: p.packaging,
        formatLabel: p.stock_unit === 'can' ? 'Canette' : 'Bouteille',
        unitsOut: 1,
        imageId,
        barcodes: p.barcode ? [p.barcode] : [],
        active: true,
      };
      itemId = await writeItem(c, { ...base, ...(b.item ?? {}) } as ItemInput);
    }
    await c.query(
      `INSERT INTO platform.catalog_proposal_decision (proposal_id, decision, reason, item_id, author_account_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, b.decision, b.decision === 'rejected' ? b.reason : null, itemId, accountId],
    );
    await audit(
      c,
      accountId,
      `catalog.proposal.${b.decision}`,
      'catalog_proposal',
      id,
      { itemId },
      b.decision === 'rejected' ? b.reason : undefined,
    );
    return { id, decision: b.decision, itemId };
  });
}

/** D66 : photo du club, sinon illustration de la bibliothèque, sinon vignette typographique (null). */
export function photoRef(
  photoId: string | null,
  imageId: string | null,
): { kind: 'club' | 'library'; id: string } | null {
  if (photoId) return { kind: 'club', id: photoId };
  if (imageId) return { kind: 'library', id: imageId };
  return null;
}

// ------------------------------------------------------------------- D68 · import en masse (CSV ou Excel)

const UNIT_WORDS: Record<string, LibraryItem['stockUnit']> = {
  bouteille: 'bottle',
  bottle: 'bottle',
  canette: 'can',
  can: 'can',
  unite: 'unit',
  unité: 'unit',
  unit: 'unit',
};
const importSchema = z.object({
  dryRun: z.boolean(),
  rows: z
    .array(z.record(z.string(), z.string().max(400)))
    .min(1)
    .max(2_000),
});
type ImportAction = 'create' | 'update' | 'error';
interface ImportLine {
  line: number;
  action: ImportAction;
  name: string;
  itemId: string | null;
  messages: string[];
}

/**
 * Import de fiches par le Super Admin. Prévisualisation (dryRun) puis application dans une seule transaction :
 * une fiche nouvelle est créée ; une fiche déjà connue (même code-barres, ou même nom et contenance) n'est jamais
 * écrasée : on lui ajoute seulement les codes-barres et pays manquants. Les lignes en erreur sont ignorées et
 * rapportées. Colonnes : nom, marque, categorie, unite, contenance_ml, conditionnement, format, unites_sorties,
 * codes_barres, pays ; sous_categorie facultative (D73).
 */
export async function importLibrary(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(importSchema, body);
  const all = await pool.query<Row>(SELECT);
  const subs = new Set(
    (
      await pool.query<{ k: string }>(
        "SELECT category || '|' || name AS k FROM platform.catalog_subcategory WHERE active",
      )
    ).rows.map((r) => r.k),
  );
  const byKey = new Map(all.rows.map((r) => [`${r.name.toLowerCase()}|${String(r.volume_ml)}`, r]));
  const byCode = new Map(all.rows.flatMap((r) => r.barcodes.map((c) => [c, r] as const)));
  const seenKeys = new Set<string>();
  const seenCodes = new Set<string>();
  const plan: { line: ImportLine; input?: ItemInput; existing?: Row }[] = [];
  b.rows.forEach((raw, i) => {
    const get = (k: string) => (raw[k] ?? '').trim();
    const messages: string[] = [];
    const name = get('nom');
    const category = get('categorie');
    if (!name || name.length > 80) messages.push('Nom obligatoire (80 caractères au plus)');
    if (!category || category.length > 40)
      messages.push('Catégorie obligatoire (40 caractères au plus)');
    const subcategory = get('sous_categorie') || null;
    if (subcategory && !subs.has(`${category}|${subcategory}`))
      messages.push(`Sous-catégorie « ${subcategory} » inconnue pour ${category}`);
    const unitWord = get('unite').toLowerCase() || 'bouteille';
    const stockUnit = UNIT_WORDS[unitWord];
    if (!stockUnit) messages.push(`Unité inconnue « ${unitWord} » (bouteille, canette ou unité)`);
    const volText = get('contenance_ml').replace(/\s/g, '');
    const volumeMl = volText ? Number(volText) : undefined;
    if (
      volumeMl !== undefined &&
      !(Number.isInteger(volumeMl) && volumeMl >= 1 && volumeMl <= 20_000)
    )
      messages.push('Contenance en ml entière, entre 1 et 20 000');
    const unitsText = get('unites_sorties');
    const unitsOut = unitsText ? Number(unitsText) : 1;
    if (!(Number.isInteger(unitsOut) && unitsOut >= 1 && unitsOut <= 48))
      messages.push('Unités sorties : entier entre 1 et 48');
    const barcodes = [
      ...new Set(
        get('codes_barres')
          .split(/[\s,;]+/)
          .filter(Boolean),
      ),
    ];
    for (const c of barcodes)
      if (!/^[0-9]{8,14}$/.test(c)) messages.push(`Code-barres invalide « ${c} »`);
    const countries = [
      ...new Set(
        (get('pays') || 'GN')
          .toUpperCase()
          .split(/[\s,;]+/)
          .filter(Boolean),
      ),
    ];
    for (const c of countries)
      if (!/^[A-Z]{2}$/.test(c)) messages.push(`Pays invalide « ${c} » (ex. GN, SN)`);
    const brand = get('marque') || null;
    const packaging = get('conditionnement') || null;
    if ((brand?.length ?? 0) > 60) messages.push('Marque : 60 caractères au plus');
    if ((packaging?.length ?? 0) > 60) messages.push('Conditionnement : 60 caractères au plus');
    const key = `${name.toLowerCase()}|${String(volumeMl ?? null)}`;
    if (name && seenKeys.has(key))
      messages.push('Doublon dans le fichier (même nom et contenance)');
    for (const c of barcodes)
      if (seenCodes.has(c)) messages.push(`Code-barres ${c} répété dans le fichier`);
    seenKeys.add(key);
    for (const c of barcodes) seenCodes.add(c);
    const owners = [...new Set(barcodes.flatMap((c) => byCode.get(c) ?? []))];
    const named = byKey.get(key);
    if (owners.length > 1) messages.push('Codes-barres appartenant à plusieurs fiches existantes');
    const existing = owners[0] ?? named;
    if (owners[0] && named && owners[0].id !== named.id)
      messages.push(`Code-barres déjà attribué à « ${owners[0].name} »`);
    if (
      existing &&
      stockUnit &&
      (existing.stock_unit !== stockUnit || existing.volume_ml !== (volumeMl ?? null))
    )
      messages.push(`Fiche existante « ${existing.name} » : unité ou contenance différente`);
    const line: ImportLine = {
      line: i + 2, // ligne 1 : en-têtes
      action: messages.length ? 'error' : existing ? 'update' : 'create',
      name,
      itemId: existing?.id ?? null,
      messages,
    };
    if (line.action === 'error' || !stockUnit) {
      plan.push({ line });
      return;
    }
    plan.push({
      line,
      ...(existing ? { existing } : {}),
      input: {
        name,
        brand,
        category,
        subcategory,
        stockUnit,
        ...(volumeMl !== undefined ? { volumeMl } : {}),
        packaging,
        formatLabel:
          get('format') ||
          (stockUnit === 'can' ? 'Canette' : stockUnit === 'unit' ? 'Unité' : 'Bouteille'),
        unitsOut,
        imageId: null,
        barcodes,
        countries,
        active: true,
      },
    });
  });
  const summary = {
    create: plan.filter((p) => p.line.action === 'create').length,
    update: plan.filter((p) => p.line.action === 'update').length,
    error: plan.filter((p) => p.line.action === 'error').length,
  };
  if (!b.dryRun)
    await tx(pool, async (c) => {
      for (const p of plan) {
        if (!p.input) continue;
        if (p.existing) {
          await c.query(
            `UPDATE platform.catalog_item
                SET countries = ARRAY(SELECT DISTINCT unnest(countries || $2::text[]) ORDER BY 1), updated_at = now()
              WHERE id = $1`,
            [p.existing.id, p.input.countries],
          );
          for (const code of p.input.barcodes ?? [])
            await c.query(
              'INSERT INTO platform.catalog_barcode (code, item_id) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING',
              [code, p.existing.id],
            );
        } else p.line.itemId = await writeItem(c, p.input);
      }
      await audit(c, accountId, 'catalog.import', 'catalog_item', accountId, summary);
    });
  return { applied: !b.dryRun, summary, rows: plan.map((p) => p.line) };
}
