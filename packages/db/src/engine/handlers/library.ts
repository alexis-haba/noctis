// D66/D68 : bibliothèque centrale côté établissement (adoption, liaison, mise à jour), photos propres au club
// (proposées par un gérant, validées par un gestionnaire du catalogue) et propositions au catalogue central.
import { createHash } from 'node:crypto';
import { MAX_PHOTO_BYTES, webpChunks, webpMetadata, type Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

const CATALOG = 'd68.gerer_le_catalogue';
const PROPOSE_PHOTO = 'd68.proposer_une_photo';
const PROPOSE_CENTRAL = 'd68.proposer_au_catalogue_central';

interface Central {
  id: string;
  name: string;
  category: string;
  subcategory: string | null;
  stock_unit: string;
  volume_ml: number | null;
  format_label: string;
  units_out: number;
  version: number;
  barcode: string | null;
}
/** D69 : seules les fiches du pays de l'établissement sont proposées et adoptables. */
const IN_COUNTRY = `ci.countries @> ARRAY[(SELECT k.country FROM platform.club k WHERE k.id = club.current_club_id())]`;
const CENTRAL = `SELECT ci.id, ci.name, ci.category, ci.subcategory, ci.stock_unit, ci.volume_ml, ci.format_label, ci.units_out,
                        ci.version, (SELECT min(code) FROM platform.catalog_barcode b WHERE b.item_id = ci.id) AS barcode
                   FROM platform.catalog_item ci`;

/** Image d'un club ou d'une proposition : WebP bien formé, 60 Ko au plus, sans métadonnées personnelles. */
export function checkedWebp(data: string): Buffer {
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES || webpChunks(bytes) === null)
    fail('VALIDATION', 'Photo invalide : image WebP de 60 Ko au plus');
  if (webpMetadata(bytes).length > 0)
    fail('VALIDATION', 'Photo refusée : elle contient des métadonnées (appareil, position, date)');
  return bytes;
}

/**
 * D66/D67/D68 : adopte une ou plusieurs fiches centrales en une opération. Chaque fiche devient un produit lié,
 * avec son format proposé et son code-barres ; aucun prix, aucun stock n'est hérité.
 */
export async function catalogAdopt(
  ctx: OpContext,
  p: Payload<'catalog.adopt'>,
): Promise<HandlerResult> {
  await ctx.require(CATALOG, {});
  const ids = p.items.map((i) => i.catalogItemId);
  if (new Set(ids).size !== ids.length) fail('VALIDATION', 'Une fiche figure deux fois');
  const items = await ctx.q<Central>(
    `${CENTRAL} WHERE ci.id = ANY($1::uuid[]) AND ci.active AND ${IN_COUNTRY}`,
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
        : `Un produit porte déjà le nom « ${t?.name ?? ''} » : liez-le à la fiche`,
    );
  }
  // Convention du catalogue : le format unitaire porte le nom du produit ; un lot précise son format.
  const labelOf = (c: Central) => (c.units_out === 1 ? c.name : `${c.name} · ${c.format_label}`);
  const labels = await ctx.q<{ label: string }>(
    'SELECT label FROM club.sale_format WHERE club_id = $1 AND lower(label) = ANY($2::text[])',
    [ctx.clubId, items.map((c) => labelOf(c).toLowerCase())],
  );
  if (labels[0]) fail('VALIDATION', `Un format porte déjà le nom « ${labels[0].label} »`);
  const codes = items.flatMap((c) => (c.barcode ? [c.barcode] : []));
  const codeTaken = codes.length
    ? await ctx.q<{ barcode: string }>(
        'SELECT barcode FROM club.product WHERE club_id = $1 AND barcode = ANY($2::text[])',
        [ctx.clubId, codes],
      )
    : [];
  for (const it of p.items) {
    const c = items.find((x) => x.id === it.catalogItemId);
    if (!c) continue;
    const code = c.barcode && !codeTaken.some((t) => t.barcode === c.barcode) ? c.barcode : null;
    await ctx.c.query(
      `INSERT INTO club.product (club_id, id, name, category, stock_unit, volume_ml, active, catalog_item_id,
                                 catalog_version, barcode, subcategory)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10)`,
      [
        ctx.clubId,
        it.productId,
        c.name,
        c.category,
        c.stock_unit,
        c.volume_ml,
        c.id,
        c.version,
        code,
        c.subcategory,
      ],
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

/** D68 : lie un produit local à une fiche centrale (même unité et contenance) ; ses écarts restent personnalisés. */
export async function catalogLink(
  ctx: OpContext,
  p: Payload<'catalog.link'>,
): Promise<HandlerResult> {
  await ctx.require(CATALOG, {});
  const prod = await ctx.one<{
    name: string;
    category: string;
    stock_unit: string;
    volume_ml: number | null;
    catalog_item_id: string | null;
  }>(
    'SELECT name, category, stock_unit, volume_ml, catalog_item_id FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  if (prod.catalog_item_id) fail('VALIDATION', 'Ce produit est déjà lié à une fiche');
  const c =
    (
      await ctx.q<Central>(`${CENTRAL} WHERE ci.id = $1 AND ci.active AND ${IN_COUNTRY}`, [
        p.catalogItemId,
      ])
    )[0] ?? fail('NOT_FOUND', 'Fiche de la bibliothèque introuvable ou retirée');
  if (c.stock_unit !== prod.stock_unit || c.volume_ml !== prod.volume_ml)
    fail('VALIDATION', 'Unité ou contenance différente : ce n’est pas le même produit');
  const taken = await ctx.q(
    'SELECT 1 FROM club.product WHERE club_id = $1 AND catalog_item_id = $2',
    [ctx.clubId, c.id],
  );
  if (taken.length) fail('VALIDATION', 'Cette fiche est déjà adoptée');
  const overrides = [
    ...(prod.name !== c.name ? ['name'] : []),
    ...(prod.category !== c.category ? ['category'] : []),
  ];
  await ctx.c.query(
    `UPDATE club.product SET catalog_item_id = $3, catalog_version = $4, overrides = $5
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.productId, c.id, c.version, overrides],
  );
  await ctx.audit('catalog.link', 'product', p.productId, { catalogItemId: c.id, overrides });
  return { nightId: null, result: { productId: p.productId, overrides } };
}

/** D68 : applique la version courante de la fiche centrale aux champs non personnalisés. */
export async function catalogRefresh(
  ctx: OpContext,
  p: Payload<'catalog.refresh'>,
): Promise<HandlerResult> {
  await ctx.require(CATALOG, {});
  const prod = await ctx.one<{
    name: string;
    category: string;
    subcategory: string | null;
    overrides: string[];
    catalog_item_id: string | null;
  }>(
    'SELECT name, category, subcategory, overrides, catalog_item_id FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  if (!prod.catalog_item_id) fail('VALIDATION', 'Produit local : aucune fiche centrale');
  const c =
    (await ctx.q<Central>(`${CENTRAL} WHERE ci.id = $1`, [prod.catalog_item_id]))[0] ??
    fail('NOT_FOUND', 'Fiche introuvable');
  const name = prod.overrides.includes('name') ? prod.name : c.name;
  const keepCat = prod.overrides.includes('category');
  const category = keepCat ? prod.category : c.category;
  // D73 : la sous-catégorie suit la catégorie ; une catégorie personnalisée garde sa sous-catégorie locale.
  const subcategory = keepCat ? prod.subcategory : c.subcategory;
  if (name !== prod.name) {
    const dup = await ctx.q(
      'SELECT 1 FROM club.product WHERE club_id = $1 AND lower(name) = lower($2) AND id <> $3',
      [ctx.clubId, name, p.productId],
    );
    if (dup.length) fail('VALIDATION', `Un produit porte déjà le nom « ${name} »`);
  }
  await ctx.c.query(
    `UPDATE club.product SET name = $3, category = $4, catalog_version = $5, subcategory = $6
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.productId, name, category, c.version, subcategory],
  );
  await ctx.audit('catalog.refresh', 'product', p.productId, {
    version: c.version,
    kept: prod.overrides,
  });
  return {
    nightId: null,
    result: { productId: p.productId, name, category, subcategory, version: c.version },
  };
}

/**
 * D66/D68 : photo propre à l'établissement. Un gestionnaire du catalogue la met en place ; un gérant la propose
 * (en attente de validation). Sans `data`, un gestionnaire accepte une photo proposée. Sans `photo` : retour à
 * l'illustration par défaut.
 */
export async function productPhoto(
  ctx: OpContext,
  p: Payload<'product.photo'>,
): Promise<HandlerResult> {
  const manages = (await ctx.decide(CATALOG, {})).allowed;
  if (!manages) await ctx.require(PROPOSE_PHOTO, {});
  await ctx.one(
    'SELECT 1 FROM club.product WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.productId],
    'Produit',
  );
  const setCurrent = (photoId: string | null) =>
    ctx.c.query('UPDATE club.product SET photo_id = $3 WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      p.productId,
      photoId,
    ]);
  if (!p.photo) {
    if (!manages) await ctx.require(CATALOG, {});
    await setCurrent(null);
    await ctx.audit('product.photo', 'product', p.productId, { photo: null });
    return { nightId: null, result: { productId: p.productId, photoId: null } };
  }
  const photoId = p.photo.photoId;
  if (p.photo.data === undefined) {
    // Acceptation d'une photo proposée.
    if (!manages) await ctx.require(CATALOG, {});
    const proposed = await ctx.one<{ proposed: boolean; decided: boolean }>(
      `SELECT f.proposed, EXISTS (SELECT 1 FROM club.product_photo_decision d
                                   WHERE d.club_id = f.club_id AND d.photo_id = f.id) AS decided
         FROM club.product_photo f WHERE f.club_id = $1 AND f.id = $2 AND f.product_id = $3`,
      [ctx.clubId, photoId, p.productId],
      'Photo',
    );
    if (!proposed.proposed || proposed.decided) fail('ALREADY_DONE', 'Photo déjà traitée');
    await ctx.c.query(
      `INSERT INTO club.product_photo_decision (club_id, photo_id, decision, by_member_id, operation_id)
       VALUES ($1, $2, 'accepted', $3, $4)`,
      [ctx.clubId, photoId, ctx.actor, ctx.env.id],
    );
    await setCurrent(photoId);
    await ctx.audit('product.photo', 'product', p.productId, { photoId, accepted: true });
    return { nightId: null, result: { productId: p.productId, photoId, accepted: true } };
  }
  const bytes = checkedWebp(p.photo.data);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await ctx.c.query(
    `INSERT INTO club.product_photo (club_id, id, product_id, mime, bytes, sha256, author_member_id, operation_id, proposed)
     VALUES ($1, $2, $3, 'image/webp', $4, $5, $6, $7, $8)`,
    [ctx.clubId, photoId, p.productId, bytes, sha, ctx.actor, ctx.env.id, !manages],
  );
  if (manages) await setCurrent(photoId);
  await ctx.audit('product.photo', 'product', p.productId, {
    photoId,
    bytes: bytes.length,
    proposed: !manages,
  });
  return { nightId: null, result: { productId: p.productId, photoId, proposed: !manages } };
}

/** D68 : refus motivé d'une photo proposée. */
export async function productPhotoRefuse(
  ctx: OpContext,
  p: Payload<'product.photo_refuse'>,
): Promise<HandlerResult> {
  await ctx.require(CATALOG, {});
  const f = await ctx.one<{ proposed: boolean; product_id: string }>(
    'SELECT proposed, product_id FROM club.product_photo WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.photoId],
    'Photo',
  );
  if (!f.proposed) fail('VALIDATION', 'Cette photo n’est pas une proposition');
  await ctx.c.query(
    `INSERT INTO club.product_photo_decision (club_id, photo_id, decision, reason, by_member_id, operation_id)
     VALUES ($1, $2, 'refused', $3, $4, $5)`,
    [ctx.clubId, p.photoId, p.reason, ctx.actor, ctx.env.id],
  );
  await ctx.audit(
    'product.photo_refuse',
    'product',
    f.product_id,
    { photoId: p.photoId },
    p.reason,
  );
  return { nightId: null, result: { photoId: p.photoId, refused: true } };
}

/** D68 : proposition volontaire au catalogue central ; aucune donnée commerciale ne la compose. */
export async function catalogPropose(
  ctx: OpContext,
  p: Payload<'catalog.propose'>,
): Promise<HandlerResult> {
  await ctx.require(PROPOSE_CENTRAL, {});
  const image = p.image ? checkedWebp(p.image) : null;
  await ctx.c.query(
    `INSERT INTO platform.catalog_proposal (id, club_id, proposer_member_id, name, brand, category, stock_unit,
                                            volume_ml, packaging, barcode, image, note, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      p.proposalId,
      ctx.clubId,
      ctx.actor,
      p.name,
      p.brand ?? null,
      p.category,
      p.stockUnit,
      p.volumeMl ?? null,
      p.packaging ?? null,
      p.barcode ?? null,
      image,
      p.note || null,
      ctx.env.id,
    ],
  );
  await ctx.audit('catalog.propose', 'catalog_proposal', p.proposalId, { name: p.name });
  return { nightId: null, result: { proposalId: p.proposalId } };
}
