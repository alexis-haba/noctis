// D66 : adoption de fiches de la bibliothèque centrale et photos propres à l'établissement.
import { createHash } from 'node:crypto';
import { MAX_PHOTO_BYTES, type Payload } from '@noctis/domain';
import { fail } from '../errors.ts';
import type { OpContext } from '../context.ts';
import type { HandlerResult } from './types.ts';

const PRODUCTS = 's21.definir_les_doses_par_produit';

/**
 * D66/D67 : adopte une ou plusieurs fiches centrales en une opération. Chaque fiche devient un produit de
 * l'établissement (lié à la fiche) avec son format de vente proposé ; aucun prix, aucun stock n'est hérité.
 */
export async function catalogAdopt(
  ctx: OpContext,
  p: Payload<'catalog.adopt'>,
): Promise<HandlerResult> {
  await ctx.require(PRODUCTS, {});
  const ids = p.items.map((i) => i.catalogItemId);
  if (new Set(ids).size !== ids.length) fail('VALIDATION', 'Une fiche figure deux fois');
  const items = await ctx.q<{
    id: string;
    name: string;
    category: string;
    stock_unit: string;
    volume_ml: number | null;
    format_label: string;
    units_out: number;
  }>(
    `SELECT id, name, category, stock_unit, volume_ml, format_label, units_out
       FROM platform.catalog_item WHERE id = ANY($1::uuid[]) AND active`,
    [ids],
  );
  if (items.length !== ids.length)
    fail('NOT_FOUND', 'Fiche de la bibliothèque introuvable ou retirée');
  const taken = await ctx.q<{ name: string; catalog_item_id: string | null }>(
    `SELECT name, catalog_item_id FROM club.product
      WHERE club_id = $1 AND (catalog_item_id = ANY($2::uuid[]) OR lower(name) = ANY($3::text[]))`,
    [ctx.clubId, ids, items.map((i) => i.name.toLowerCase())],
  );
  if (taken.length > 0) {
    const t = taken[0];
    fail(
      'VALIDATION',
      t?.catalog_item_id && ids.includes(t.catalog_item_id)
        ? `« ${t.name} » est déjà dans votre catalogue`
        : `Un produit porte déjà le nom « ${t?.name ?? ''} »`,
    );
  }
  // Convention du catalogue : le format unitaire porte le nom du produit ; un lot précise son format.
  const labelOf = (c: (typeof items)[number]) =>
    c.units_out === 1 ? c.name : `${c.name} · ${c.format_label}`;
  const labels = await ctx.q<{ label: string }>(
    'SELECT label FROM club.sale_format WHERE club_id = $1 AND lower(label) = ANY($2::text[])',
    [ctx.clubId, items.map((c) => labelOf(c).toLowerCase())],
  );
  if (labels[0]) fail('VALIDATION', `Un format porte déjà le nom « ${labels[0].label} »`);
  for (const it of p.items) {
    const c = items.find((x) => x.id === it.catalogItemId);
    if (!c) continue;
    await ctx.c.query(
      `INSERT INTO club.product (club_id, id, name, category, stock_unit, volume_ml, active, catalog_item_id)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7)`,
      [ctx.clubId, it.productId, c.name, c.category, c.stock_unit, c.volume_ml, c.id],
    );
    await ctx.c.query(
      `INSERT INTO club.sale_format (club_id, id, product_id, label, kind, units_out, active)
       VALUES ($1, $2, $3, $4, 'unit', $5, true)`,
      [ctx.clubId, it.formatId, it.productId, labelOf(c), c.units_out],
    );
  }
  await ctx.audit('catalog.adopt', 'product', p.items[0]?.productId ?? ctx.env.id, {
    count: p.items.length,
    catalogItemIds: ids,
  });
  return { nightId: null, result: { adopted: p.items.length } };
}

/** WebP : en-tête RIFF....WEBP. */
const isWebp = (b: Buffer) =>
  b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';

/** D66 : photo propre à l'établissement (compressée sur l'appareil), ou retour à l'illustration par défaut. */
export async function productPhoto(
  ctx: OpContext,
  p: Payload<'product.photo'>,
): Promise<HandlerResult> {
  await ctx.require(PRODUCTS, {});
  await ctx.one(
    'SELECT 1 FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  if (!p.photo) {
    await ctx.c.query('UPDATE club.product SET photo_id = NULL WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      p.productId,
    ]);
    await ctx.audit('product.photo', 'product', p.productId, { photo: null });
    return { nightId: null, result: { productId: p.productId, photoId: null } };
  }
  const bytes = Buffer.from(p.photo.data, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES || !isWebp(bytes))
    fail('VALIDATION', 'Photo invalide : image WebP de 60 Ko au plus');
  const sha = createHash('sha256').update(bytes).digest('hex');
  await ctx.c.query(
    `INSERT INTO club.product_photo (club_id, id, product_id, mime, bytes, sha256, author_member_id, operation_id)
     VALUES ($1, $2, $3, 'image/webp', $4, $5, $6, $7)`,
    [ctx.clubId, p.photo.photoId, p.productId, bytes, sha, ctx.actor, ctx.env.id],
  );
  await ctx.c.query('UPDATE club.product SET photo_id = $3 WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    p.productId,
    p.photo.photoId,
  ]);
  await ctx.audit('product.photo', 'product', p.productId, {
    photoId: p.photo.photoId,
    bytes: bytes.length,
  });
  return { nightId: null, result: { productId: p.productId, photoId: p.photo.photoId } };
}
