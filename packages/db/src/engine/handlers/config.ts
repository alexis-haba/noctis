// D46 : espaces et tables (ordinaires et VIP). Création ou modification par le journal d'opérations ;
// rien n'est supprimé (des factures y renvoient) : on désactive. Une table qui porte une facture ouverte
// ne se désactive pas, ni l'espace qui la contient.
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
  const r = await ctx.c.query<{ created: boolean }>(
    `INSERT INTO club.area (club_id, id, name, sort, active) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (club_id, id) DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort, active = EXCLUDED.active
     RETURNING (xmax = 0) AS created`,
    [ctx.clubId, p.areaId, p.name, p.sort, p.active],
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
