// D66 : bibliothèque centrale de produits (Super Admin) et images servies aux appareils (cache hors ligne).
// La bibliothèque ne porte ni prix, ni coût, ni stock : ils restent propres à chaque établissement.
import { createHash } from 'node:crypto';
import { withClub } from '@noctis/db';
import { MAX_PHOTO_BYTES } from '@noctis/domain';
import type pg from 'pg';
import { z } from 'zod';
import { ApiError, notFound, parse } from './errors.ts';

export interface LibraryItem {
  id: string;
  name: string;
  category: string;
  stockUnit: 'bottle' | 'can' | 'unit';
  volumeMl: number | null;
  formatLabel: string;
  unitsOut: number;
  imageId: string | null;
  active: boolean;
}

const SELECT = `SELECT id, name, category, stock_unit, volume_ml, format_label, units_out, image_id, active
                  FROM platform.catalog_item`;
type Row = {
  id: string;
  name: string;
  category: string;
  stock_unit: LibraryItem['stockUnit'];
  volume_ml: number | null;
  format_label: string;
  units_out: number;
  image_id: string | null;
  active: boolean;
};
const view = (x: Row): LibraryItem => ({
  id: x.id,
  name: x.name,
  category: x.category,
  stockUnit: x.stock_unit,
  volumeMl: x.volume_ml,
  formatLabel: x.format_label,
  unitsOut: x.units_out,
  imageId: x.image_id,
  active: x.active,
});

export async function listLibrary(pool: pg.Pool, activeOnly: boolean): Promise<LibraryItem[]> {
  const r = await pool.query<Row>(
    `${SELECT} ${activeOnly ? 'WHERE active' : ''} ORDER BY category, lower(name), volume_ml`,
  );
  return r.rows.map(view);
}

const itemSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  stockUnit: z.enum(['bottle', 'can', 'unit']),
  volumeMl: z.number().int().min(1).max(20_000).optional(),
  formatLabel: z.string().trim().min(1).max(80),
  unitsOut: z.number().int().min(1).max(48),
  imageId: z.uuid().nullable().optional(),
  active: z.boolean(),
});

/** Création ou modification d'une fiche (unité, contenance et unités sorties figées), journalisée. */
export async function saveLibraryItem(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(itemSchema, body);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    let id = b.id ?? '';
    if (b.id) {
      const old = await c.query<Row>(`${SELECT} WHERE id = $1 FOR UPDATE`, [b.id]);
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
      await c.query(
        `UPDATE platform.catalog_item SET name = $2, category = $3, format_label = $4, image_id = $5,
                active = $6, updated_at = now() WHERE id = $1`,
        [b.id, b.name, b.category, b.formatLabel, b.imageId ?? null, b.active],
      );
    } else {
      const r = await c.query<{ id: string }>(
        `INSERT INTO platform.catalog_item (name, category, stock_unit, volume_ml, format_label, units_out, image_id, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          b.name,
          b.category,
          b.stockUnit,
          b.volumeMl ?? null,
          b.formatLabel,
          b.unitsOut,
          b.imageId ?? null,
          b.active,
        ],
      );
      id = r.rows[0]?.id ?? '';
    }
    await c.query(
      `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, after)
       VALUES ($1, $2, 'catalog_item', $3, $4)`,
      [
        accountId,
        b.id ? 'catalog.update' : 'catalog.create',
        id,
        { name: b.name, active: b.active },
      ],
    );
    await c.query('COMMIT');
    return { id };
  } catch (e) {
    await c.query('ROLLBACK');
    if ((e as { code?: string }).code === '23505')
      throw new ApiError(409, 'CONFLICT', 'Une fiche porte déjà ce nom et cette contenance');
    throw e;
  } finally {
    c.release();
  }
}

/** WebP compressé sur l'appareil : en-tête RIFF/WEBP, 60 Ko au plus. */
export function webpBytes(data: string): Buffer {
  const bytes = Buffer.from(data, 'base64');
  if (
    bytes.length < 13 ||
    bytes.length > MAX_PHOTO_BYTES ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WEBP'
  )
    throw new ApiError(400, 'VALIDATION', 'Image WebP de 60 Ko au plus attendue');
  return bytes;
}

export async function uploadLibraryImage(pool: pg.Pool, accountId: string, body: unknown) {
  const b = parse(z.object({ data: z.string().max(Math.ceil(MAX_PHOTO_BYTES / 3) * 4) }), body);
  const bytes = webpBytes(b.data);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO platform.catalog_image (mime, bytes, sha256, author_account_id)
     VALUES ('image/webp', $1, $2, $3) RETURNING id`,
    [bytes, createHash('sha256').update(bytes).digest('hex'), accountId],
  );
  return { id: r.rows[0]?.id ?? '' };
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

/** Fiches actives proposées à l'établissement, avec celles qu'il a déjà adoptées. */
export async function clubLibrary(pool: pg.Pool, clubId: string) {
  const items = await listLibrary(pool, true);
  const adopted = await withClub(pool, clubId, async (c) => {
    const r = await c.query<{ catalog_item_id: string }>(
      'SELECT catalog_item_id FROM club.product WHERE club_id = $1 AND catalog_item_id IS NOT NULL',
      [clubId],
    );
    return r.rows.map((x) => x.catalog_item_id);
  });
  return { items, adopted };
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
