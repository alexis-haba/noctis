// Lot 1 : lectures de service d'une soirée (téléphone du serveur, comptoir, supervision), dans une seule
// transaction sous RLS. Le club vient de la session. Les droits sont revérifiés à chaque écriture par le moteur :
// ces lectures ne font que montrer ce que la personne peut voir (détail des factures : titulaire, comptoir,
// supervision) et masquer les actions qu'elle ne peut pas faire.
import { photoRef } from './library.ts';
import { decideFor, roleAt, ruleAt, withClub } from '@noctis/db';
import { moneyPosition, tabTotals, type BillLine, type LineStatus } from '@noctis/domain';
import { APPROVAL_KEYS } from '@noctis/sync/service';
import type {
  ApprovalStatus,
  ApprovalView,
  CatalogItem,
  PriceRule,
  Role,
  ServiceCaps,
  ServiceLine,
  ServiceNight,
  ServiceSnapshot,
  ServiceTab,
  Supervision,
} from '@noctis/sync/service';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';

type Client = pg.PoolClient;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const n = (v: unknown) => Number(v ?? 0);

/** Tampon de version : change à chaque écriture du club (journal des changements). */
export async function serviceStamp(pool: pg.Pool, clubId: string): Promise<string> {
  return withClub(pool, clubId, async (c) => {
    const r = await c.query<{ n: number; m: string | null }>(
      'SELECT count(*)::int AS n, max(seq)::text AS m FROM club.change_log WHERE club_id = $1',
      [clubId],
    );
    return `${String(r.rows[0]?.n ?? 0)}.${r.rows[0]?.m ?? '0'}`;
  });
}

async function balances(
  c: Client,
  clubId: string,
  nightId: string,
): Promise<
  {
    kind: string;
    member_id: string | null;
    shift_id: string | null;
    counter_id: string | null;
    s: number;
  }[]
> {
  const r = await c.query<{
    kind: string;
    member_id: string | null;
    shift_id: string | null;
    counter_id: string | null;
    s: string;
  }>(
    `SELECT a.kind, a.member_id, a.shift_id, a.counter_id, sum(b.balance)::bigint AS s
       FROM club.ledger_account a JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
      WHERE a.club_id = $1 AND a.unit = 'FG'
        AND (a.night_id = $2 OR a.shift_id IN (SELECT id FROM club.shift WHERE club_id = $1 AND night_id = $2))
      GROUP BY a.kind, a.member_id, a.shift_id, a.counter_id`,
    [clubId, nightId],
  );
  return r.rows.map((x) => ({ ...x, s: n(x.s) }));
}

export async function serviceSnapshot(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
): Promise<ServiceSnapshot> {
  const stamp = await serviceStamp(pool, ctx.clubId);
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const me = ctx.memberId;
    const role = await roleAt(c, { clubId, memberId: me, at });
    const meRow = await c.query<{ display_name: string }>(
      'SELECT display_name FROM club.member WHERE club_id = $1 AND id = $2',
      [clubId, me],
    );
    const missions = await c.query<{
      kind: string;
      night_id: string | null;
      counter_id: string | null;
    }>(
      `SELECT kind, night_id, counter_id FROM club.mission WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz
         AND (ended_at IS NULL OR ended_at > $3::timestamptz)`,
      [clubId, me, at],
    );
    const nightRow = await c.query<{
      id: string;
      label: string;
      business_date: string;
      status: ServiceNight['status'];
      opened_at: Date;
      opened_by_name: string;
      opening_mode: 'manager' | 'designated_waiter' | 'exceptional';
      planned_end_at: Date | null;
    }>(
      `SELECT n.id, n.label, n.business_date::text, n.status, n.opened_at, m.display_name AS opened_by_name, n.opening_mode,
              n.planned_end_at
         FROM club.night n JOIN club.member m ON m.club_id = n.club_id AND m.id = n.opened_by
        WHERE n.club_id = $1 AND n.status IN ('operating', 'service_ended', 'closed_provisional')
        ORDER BY (n.status = 'operating') DESC, n.opened_at DESC LIMIT 1`,
      [clubId],
    );
    const nr = nightRow.rows[0];
    const nightId = nr?.id ?? null;
    // Après la fin du service, la soirée reste suivie jusqu'à la clôture définitive : remises, encaissements,
    // remises d'argent et comptages se terminent ; aucune nouvelle commande (refusée aussi par le moteur).
    const operating = nr?.status === 'operating';
    const missionKinds = missions.rows
      .filter((m) => m.night_id === null || m.night_id === nightId)
      .map((m) => m.kind);
    // D78 : comptoirs où la mission de caisse provisoire permet d'ouvrir une caisse.
    const tillCounterIds = missions.rows
      .filter(
        (m) => m.kind === 'provisional_till' && (m.night_id === null || m.night_id === nightId),
      )
      .map((m) => m.counter_id)
      .filter((x): x is string => x !== null);

    // ------------------------------------------------------------------ capacités (masquage seulement)
    const scope = { clubId, memberId: me, at, ...(nightId ? { nightId } : {}) };
    const allowed = async (key: string, facts: Record<string, unknown>) =>
      (await decideFor(c, scope, key, facts)).allowed;
    const counters = await c.query<{
      id: string;
      name: string;
      shift_id: string | null;
      holder_id: string | null;
      holder_name: string | null;
      opened_at: Date | null;
    }>(
      `SELECT ct.id, ct.name, s.id AS shift_id, s.holder_member_id AS holder_id, m.display_name AS holder_name, s.opened_at
         FROM club.counter ct
         LEFT JOIN club.shift s ON s.club_id = ct.club_id AND s.counter_id = ct.id AND s.night_id = $2 AND s.closed_at IS NULL
         LEFT JOIN club.member m ON m.club_id = s.club_id AND m.id = s.holder_member_id
        WHERE ct.club_id = $1 AND ct.active AND ct.kind = 'bar' ORDER BY ct.name`,
      [clubId, nightId],
    );
    const mine = counters.rows.find((x) => x.holder_id === me && x.shift_id);
    const supervise = role === 'owner' || role === 'partner' || role === 'head_manager';
    const caps: ServiceCaps = {
      openNight:
        !operating &&
        (await allowed('s31.ouvrir_la_soiree', {
          assigned: true,
          missionCovers: missionKinds.includes('opening'),
        })),
      openShift:
        operating &&
        !mine &&
        (role === 'manager' || role === 'head_manager') &&
        (await allowed('s31.ouvrir_la_soiree', {
          assigned: true,
          missionCovers: missionKinds.includes('opening'),
        })),
      takeOrders:
        operating &&
        (await allowed('s36.presenter_une_commande_par_qr', {
          ownRecord: true,
          assigned: mine !== undefined,
        })),
      counter: mine !== undefined,
      // S32 : serveur désigné sous mission de vente : peut ouvrir une caisse provisoire.
      openTill:
        operating &&
        !mine &&
        role === 'waiter' &&
        missionKinds.includes('provisional_till') &&
        (await allowed('s32.vendre_avant_la_releve', { missionCovers: true })),
      supervise,
      configure: await allowed('d46.configurer_les_espaces_et_les_tables', {}),
      shareTabs: nightId !== null && (await allowed('s66.demander_un_ajout_chez_un_collegue', {})),
    };

    // ------------------------------------------------------------------ salle et catalogue
    const areas = await c.query<{
      id: string;
      name: string;
      sort: number;
      active: boolean;
      defaultCounterId: string | null;
    }>(
      'SELECT id, name, sort, active, default_counter_id AS "defaultCounterId" FROM club.area WHERE club_id = $1 ORDER BY sort, name',
      [clubId],
    );
    const tables = await c.query<{
      id: string;
      label: string;
      area_id: string;
      vip_section_id: string | null;
      capacity: number | null;
      active: boolean;
    }>(
      `SELECT id, label, area_id, vip_section_id, capacity, active FROM club.venue_table WHERE club_id = $1
        ORDER BY length(label), label`,
      [clubId],
    );
    const formats = await c.query<{
      format_id: string;
      product_id: string;
      name: string;
      category: string;
      subcategory: string | null;
      format: string;
      units_out: number | null;
      dose_ml: number | null;
      volume_ml: number | null;
      photo_id: string | null;
      image_id: string | null;
    }>(
      `SELECT f.id AS format_id, p.id AS product_id, p.name, p.category, p.subcategory, f.label AS format, f.units_out,
              f.dose_ml, p.volume_ml, p.photo_id, ci.image_id
         FROM club.sale_format f JOIN club.product p ON p.club_id = f.club_id AND p.id = f.product_id
         LEFT JOIN platform.catalog_item ci ON ci.id = p.catalog_item_id
        WHERE f.club_id = $1 AND f.active AND p.active AND (f.units_out IS NOT NULL OR (f.dose_ml IS NOT NULL AND p.volume_ml IS NOT NULL))
        ORDER BY p.category, p.name, f.dose_ml NULLS FIRST`,
      [clubId],
    );
    const prices = await c.query<{
      sale_format_id: string;
      area_id: string | null;
      vip_section_id: string | null;
      price_fg: string;
    }>(
      `SELECT DISTINCT ON (sale_format_id, area_id, vip_section_id) sale_format_id, area_id, vip_section_id, price_fg
         FROM club.price WHERE club_id = $1 AND valid_from <= $2::timestamptz
        ORDER BY sale_format_id, area_id, vip_section_id, valid_from DESC`,
      [clubId, at],
    );
    const counterId = mine?.id ?? counters.rows[0]?.id ?? null;
    // Stock libre de chaque comptoir (étagère et frigo) : le serveur voit la rupture au comptoir choisi.
    const stockAll = await c.query<{
      counter_id: string;
      product_id: string;
      kind: 'stock_free' | 'stock_reserved';
      s: string;
    }>(
      `SELECT l.counter_id, a.product_id, a.kind, sum(b.balance)::bigint AS s
         FROM club.stock_location l
         JOIN club.ledger_account a ON a.club_id = l.club_id AND a.location_id = l.id
                                   AND a.unit = 'unit' AND a.kind IN ('stock_free', 'stock_reserved')
         JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
        WHERE l.club_id = $1 AND l.counter_id IS NOT NULL AND l.active AND l.kind IN ('counter_shelf', 'fridge')
        GROUP BY l.counter_id, a.product_id, a.kind`,
      [clubId],
    );
    const stock = { rows: stockAll.rows.filter((r) => r.kind === 'stock_free') };
    // Planche 04 : physique, réservé et libre au comptoir du gérant (unités de stock), avant/après remise.
    const reservedAt = (ct: string, product: string) =>
      stockAll.rows
        .filter(
          (r) => r.kind === 'stock_reserved' && r.counter_id === ct && r.product_id === product,
        )
        .reduce((a, r) => a + n(r.s), 0);
    const freeAt = (ct: string | null, product: string) =>
      stock.rows
        .filter((r) => r.counter_id === ct && r.product_id === product)
        .reduce((a, r) => a + n(r.s), 0);
    // 3.4 (S21) : contenu libre des bouteilles entamées de chaque comptoir, en ml.
    const openMl = await c.query<{ counter_id: string; product_id: string; ml: string }>(
      `SELECT l.counter_id, a.product_id, sum(b.balance)::bigint AS ml
         FROM club.stock_location l
         JOIN club.ledger_account a ON a.club_id = l.club_id AND a.location_id = l.id
                                   AND a.unit = 'ml' AND a.kind = 'open_bottle'
         JOIN club.account_balance b ON b.club_id = a.club_id AND b.account_id = a.id
        WHERE l.club_id = $1 AND l.counter_id IS NOT NULL AND l.active
        GROUP BY l.counter_id, a.product_id`,
      [clubId],
    );
    const mlAt = (ct: string, product: string) =>
      openMl.rows
        .filter((r) => r.counter_id === ct && r.product_id === product)
        .reduce((a, r) => a + n(r.ml), 0);
    const available = (ct: string, f: (typeof formats.rows)[number]) =>
      f.dose_ml !== null && f.volume_ml !== null
        ? Math.floor((mlAt(ct, f.product_id) + freeAt(ct, f.product_id) * f.volume_ml) / f.dose_ml)
        : Math.floor(freeAt(ct, f.product_id) / (f.units_out ?? 1));
    const byFormat = new Map<string, PriceRule[]>();
    for (const p of prices.rows) {
      const rule: PriceRule = p.vip_section_id
        ? { scope: 'vip', scopeId: p.vip_section_id, priceFg: n(p.price_fg) }
        : p.area_id
          ? { scope: 'area', scopeId: p.area_id, priceFg: n(p.price_fg) }
          : { scope: 'general', scopeId: null, priceFg: n(p.price_fg) };
      byFormat.set(p.sale_format_id, [...(byFormat.get(p.sale_format_id) ?? []), rule]);
    }
    const catalog: CatalogItem[] = formats.rows.map((f) => ({
      formatId: f.format_id,
      productId: f.product_id,
      name: f.name,
      category: f.category,
      ...(f.subcategory ? { subcategory: f.subcategory } : {}),
      format: f.format,
      unitsOut: f.units_out ?? 1,
      ...(f.dose_ml !== null ? { doseMl: f.dose_ml } : {}),
      photo: photoRef(f.photo_id, f.image_id),
      prices: byFormat.get(f.format_id) ?? [],
      freeUnits: counterId ? available(counterId, f) : null,
      ...(mine
        ? {
            stockHere: {
              free: freeAt(mine.id, f.product_id),
              reserved: reservedAt(mine.id, f.product_id),
            },
          }
        : {}),
      freeByCounter: Object.fromEntries(counters.rows.map((ct) => [ct.id, available(ct.id, f)])),
    }));

    const base: ServiceSnapshot = {
      stamp,
      serverTime: at,
      me: {
        memberId: me,
        name: meRow.rows[0]?.display_name ?? '',
        role,
        missions: missionKinds,
        tillCounterIds,
      },
      caps,
      night: null,
      myShift: mine?.shift_id ? { id: mine.shift_id, counterId: mine.id } : null,
      counters: counters.rows.map((x) => ({
        id: x.id,
        name: x.name,
        shift:
          x.shift_id && x.holder_id && x.opened_at
            ? {
                id: x.shift_id,
                holderId: x.holder_id,
                holderName: x.holder_name ?? '',
                openedAt: x.opened_at.toISOString(),
              }
            : null,
      })),
      areas: areas.rows,
      tables: tables.rows.map((t) => ({
        id: t.id,
        label: t.label,
        areaId: t.area_id,
        vipSectionId: t.vip_section_id,
        capacity: t.capacity,
        active: t.active,
      })),
      catalog,
      favorites: await favoritesOf(c, clubId, me),
      tabs: [],
      orders: [],
      lines: [],
      cancelRequests: [],
      tabShares: [],
      rescueDeclarations: [],
      transfers: [],
      payments: [],
      position: null,
      supervision: null,
      myCounter: null,
      staff: [],
    };
    if (supervise || mine) {
      const st = await c.query<{ id: string; display_name: string; role: Role | null }>(
        `SELECT m.id, m.display_name, club.role_at(m.club_id, m.id, $2::timestamptz) AS role
           FROM club.member m WHERE m.club_id = $1 AND m.status = 'active' ORDER BY m.display_name`,
        [clubId, at],
      );
      base.staff = st.rows.flatMap((x) =>
        x.role ? [{ memberId: x.id, name: x.display_name, role: x.role }] : [],
      );
    }
    // ------------------------------------------------------------------ D34 : accords à distance
    base.approvals = await approvalsOf(c, clubId, me, at);
    if (role && role !== 'waiter') {
      const cand = await c.query<{ id: string; display_name: string; role: Role | null }>(
        `SELECT m.id, m.display_name, club.role_at(m.club_id, m.id, $2::timestamptz) AS role
           FROM club.member m WHERE m.club_id = $1 AND m.status = 'active'`,
        [clubId, at],
      );
      const approvers: NonNullable<ServiceSnapshot['approvers']> = {};
      for (const key of Object.keys(APPROVAL_KEYS)) {
        const list: { memberId: string; name: string; role: Role }[] = [];
        for (const m of cand.rows) {
          if (!m.role || m.role === 'waiter') continue;
          const d = await decideFor(
            c,
            { clubId, memberId: m.id, at, ...(nightId ? { nightId } : {}) },
            key,
            {},
          );
          if (d.allowed) list.push({ memberId: m.id, name: m.display_name, role: m.role });
        }
        const rank = { owner: 0, partner: 1, head_manager: 2, manager: 3, waiter: 4 } as const;
        approvers[key] = list.sort((a, b) => rank[a.role] - rank[b.role]);
      }
      base.approvers = approvers;
    }
    if (!nr || !nightId) return base;
    base.night = {
      id: nr.id,
      label: nr.label,
      businessDate: nr.business_date,
      status: nr.status,
      openedAt: nr.opened_at.toISOString(),
      openedByName: nr.opened_by_name,
      openingMode: nr.opening_mode,
      plannedEndAt: nr.planned_end_at?.toISOString() ?? null,
    };

    // ------------------------------------------------------------------ factures, commandes, lignes
    // Serveur : ses factures en détail ; celles des collègues seulement pour l'occupation des tables.
    const seeAll = caps.counter || supervise || role === 'manager';
    const tabs = await c.query<{
      id: string;
      number: number;
      table_id: string | null;
      customer_label: string | null;
      holder_member_id: string;
      holder_name: string;
      status: 'open' | 'closed';
      opened_at: Date;
    }>(
      `SELECT t.id, t.number, t.table_id, t.customer_label, t.holder_member_id, m.display_name AS holder_name, t.status, t.opened_at
         FROM club.tab t JOIN club.member m ON m.club_id = t.club_id AND m.id = t.holder_member_id
        WHERE t.club_id = $1 AND t.night_id = $2 ORDER BY t.number`,
      [clubId, nightId],
    );
    const orders = await c.query<{
      id: string;
      number: number;
      kind: 'table' | 'direct';
      tab_id: string | null;
      counter_id: string;
      waiter_member_id: string;
      waiter_name: string;
      occurred_at: Date;
      captured_offline: boolean;
      source: 'app' | 'qr' | 'paper_backup' | 'server';
    }>(
      `SELECT o.id, o.number, o.kind, o.tab_id, o.counter_id, o.waiter_member_id, m.display_name AS waiter_name,
              o.occurred_at, o.captured_offline, op.source
         FROM club.service_order o
         JOIN club.member m ON m.club_id = o.club_id AND m.id = o.waiter_member_id
         JOIN club.operation op ON op.club_id = o.club_id AND op.id = o.operation_id
        WHERE o.club_id = $1 AND o.night_id = $2 ORDER BY o.number`,
      [clubId, nightId],
    );
    const lines = await c.query<{
      id: string;
      order_id: string;
      tab_id: string | null;
      counter_id: string;
      product_id: string;
      sale_format_id: string;
      name: string;
      qty: number;
      unit_price_fg: string;
      unit_discount_fg: string;
      status: LineStatus;
      reserved_qty: number;
      delivered_qty: number;
      cancelled_qty: number;
      refused_qty: number;
      paid_fg: string;
      refunded_fg: string;
      credited_fg: string;
      credit_released_fg: string;
      refuse_reason: string | null;
      decided_by: string | null;
      decided_by_name: string | null;
    }>(
      `SELECT l.id, l.order_id, l.tab_id, l.counter_id, l.product_id, l.sale_format_id, p.name, l.qty, l.unit_price_fg,
              l.unit_discount_fg, l.status, l.reserved_qty, l.delivered_qty, l.cancelled_qty, l.refused_qty, l.paid_fg, l.refunded_fg,
              l.credited_fg, l.credit_released_fg, l.refuse_reason, l.decided_by, d.display_name AS decided_by_name
         FROM club.order_line l
         JOIN club.product p ON p.club_id = l.club_id AND p.id = l.product_id
         LEFT JOIN club.member d ON d.club_id = l.club_id AND d.id = l.decided_by
        WHERE l.club_id = $1 AND l.night_id = $2 ORDER BY l.id`,
      [clubId, nightId],
    );
    const allLines: ServiceLine[] = lines.rows.map((l) => ({
      lineId: l.id,
      orderId: l.order_id,
      tabId: l.tab_id,
      counterId: l.counter_id,
      productId: l.product_id,
      formatId: l.sale_format_id,
      name: l.name,
      qty: l.qty,
      unitPriceFg: n(l.unit_price_fg),
      unitDiscountFg: n(l.unit_discount_fg),
      status: l.status,
      reservedQty: l.reserved_qty,
      deliveredQty: l.delivered_qty,
      cancelledQty: l.cancelled_qty,
      refusedQty: l.refused_qty,
      // D58 : payé net des remboursements.
      paidFg: n(l.paid_fg) - n(l.refunded_fg),
      creditedFg: n(l.credited_fg) - n(l.credit_released_fg),
      refuseReason: l.refuse_reason,
      decidedBy: l.decided_by,
      decidedByName: l.decided_by_name,
    }));
    const linesByTab = new Map<string, BillLine[]>();
    for (const l of allLines)
      if (l.tabId) linesByTab.set(l.tabId, [...(linesByTab.get(l.tabId) ?? []), l]);
    // D50 : demandes d'ajout ; un serveur dont la demande est accordée voit la facture partagée en détail.
    const shares = await c.query<{
      id: string;
      tab_id: string;
      tab_number: number;
      holder_id: string;
      holder_name: string;
      requested_by: string;
      requested_by_name: string;
      requested_at: Date;
      note: string | null;
      status: 'pending' | 'accepted' | 'declined' | 'withdrawn';
      decided_at: Date | null;
      decline_reason: string | null;
      recorded_by_name: string | null;
      withdrawn_at: Date | null;
      withdrawn_by_name: string | null;
      withdraw_reason: string | null;
    }>(
      `SELECT s.id, s.tab_id, t.number AS tab_number, t.holder_member_id AS holder_id, h.display_name AS holder_name,
              s.requested_by, r.display_name AS requested_by_name, s.requested_at, s.note, s.status, s.decided_at,
              s.decline_reason, rb.display_name AS recorded_by_name, s.withdrawn_at,
              wb.display_name AS withdrawn_by_name, s.withdraw_reason
         FROM club.tab_share s
         LEFT JOIN club.member rb ON rb.club_id = s.club_id AND rb.id = s.recorded_by
         LEFT JOIN club.member wb ON wb.club_id = s.club_id AND wb.id = s.withdrawn_by
         JOIN club.tab t ON t.club_id = s.club_id AND t.id = s.tab_id
         JOIN club.member h ON h.club_id = t.club_id AND h.id = t.holder_member_id
         JOIN club.member r ON r.club_id = s.club_id AND r.id = s.requested_by
        WHERE s.club_id = $1 AND s.night_id = $2 ORDER BY s.requested_at`,
      [clubId, nightId],
    );
    base.tabShares = shares.rows
      .filter((x) => seeAll || x.requested_by === me || x.holder_id === me)
      .map((x) => ({
        id: x.id,
        tabId: x.tab_id,
        tabNumber: x.tab_number,
        holderId: x.holder_id,
        holderName: x.holder_name,
        requestedBy: x.requested_by,
        requestedByName: x.requested_by_name,
        requestedAt: x.requested_at.toISOString(),
        note: x.note,
        status: x.status,
        decidedAt: iso(x.decided_at),
        declineReason: x.decline_reason,
        recordedByName: x.recorded_by_name,
        withdrawnAt: iso(x.withdrawn_at),
        withdrawnByName: x.withdrawn_by_name,
        withdrawReason: x.withdraw_reason,
      }));
    const sharedWithMe = new Set(
      shares.rows
        .filter((x) => x.requested_by === me && x.status === 'accepted')
        .map((x) => x.tab_id),
    );
    const visibleTab = new Set<string>();
    base.tabs = tabs.rows.map((t): ServiceTab => {
      const detail = seeAll || t.holder_member_id === me || sharedWithMe.has(t.id);
      if (detail) visibleTab.add(t.id);
      const tot = tabTotals(linesByTab.get(t.id) ?? []);
      return {
        id: t.id,
        number: t.number,
        tableId: t.table_id,
        customerLabel: t.customer_label,
        holderId: t.holder_member_id,
        holderName: t.holder_name,
        status: t.status,
        openedAt: t.opened_at.toISOString(),
        detail,
        billedFg: detail ? tot.billedFg : 0,
        pendingFg: detail ? tot.pendingFg : 0,
        paidFg: detail ? tot.paidFg : 0,
        dueFg: detail ? tot.dueFg : 0,
      };
    });
    const visibleOrder = new Set(
      orders.rows
        .filter(
          (o) => seeAll || o.waiter_member_id === me || (o.tab_id && visibleTab.has(o.tab_id)),
        )
        .map((o) => o.id),
    );
    base.orders = orders.rows
      .filter((o) => visibleOrder.has(o.id))
      .map((o) => ({
        id: o.id,
        number: o.number,
        kind: o.kind,
        tabId: o.tab_id,
        counterId: o.counter_id,
        waiterId: o.waiter_member_id,
        waiterName: o.waiter_name,
        occurredAt: o.occurred_at.toISOString(),
        capturedOffline: o.captured_offline,
        source: o.source,
      }));
    base.lines = allLines.filter((l) => visibleOrder.has(l.orderId));
    const visibleLine = new Set(base.lines.map((l) => l.lineId));

    const reqs = await c.query<{
      id: string;
      line_id: string;
      qty: number;
      reason: string;
      requested_by: string;
      requested_by_name: string;
      requested_at: Date;
      status: 'pending' | 'approved' | 'declined';
      decided_by_name: string | null;
      decline_reason: string | null;
    }>(
      `SELECT r.id, r.line_id, r.qty, r.reason, r.requested_by, a.display_name AS requested_by_name, r.requested_at, r.status,
              d.display_name AS decided_by_name, r.decline_reason
         FROM club.cancel_request r
         JOIN club.member a ON a.club_id = r.club_id AND a.id = r.requested_by
         LEFT JOIN club.member d ON d.club_id = r.club_id AND d.id = r.decided_by
        WHERE r.club_id = $1 AND r.night_id = $2 ORDER BY r.requested_at`,
      [clubId, nightId],
    );
    base.cancelRequests = reqs.rows
      .filter((r) => visibleLine.has(r.line_id))
      .map((r) => ({
        id: r.id,
        lineId: r.line_id,
        qty: r.qty,
        reason: r.reason,
        requestedBy: r.requested_by,
        requestedByName: r.requested_by_name,
        requestedAt: r.requested_at.toISOString(),
        status: r.status,
        decidedByName: r.decided_by_name,
        declineReason: r.decline_reason,
      }));

    // D45/D51 : déclarations par code de secours (le déclarant, le comptoir et la supervision les voient).
    const decl = await c.query<{
      id: string;
      code: string;
      kind: 'order' | 'payment' | 'cash_handover' | 'other';
      amount_fg: string | null;
      note: string | null;
      declared_by: string;
      declared_by_name: string;
      declared_at: Date;
      status: 'pending' | 'matched' | 'to_review';
      review_reason: 'kind_mismatch' | 'amount_mismatch' | 'night_mismatch' | 'missing' | null;
      matched_type: string | null;
      matched_by_name: string | null;
    }>(
      `SELECT d.id, d.code, d.kind, d.amount_fg, d.note, d.declared_by, a.display_name AS declared_by_name, d.declared_at,
              d.status, d.review_reason, o.type AS matched_type, om.display_name AS matched_by_name
         FROM club.rescue_declaration d
         JOIN club.member a ON a.club_id = d.club_id AND a.id = d.declared_by
         LEFT JOIN club.operation o ON o.club_id = d.club_id AND o.id = d.matched_operation_id
         LEFT JOIN club.member om ON om.club_id = o.club_id AND om.id = o.member_id
        WHERE d.club_id = $1 AND d.night_id = $2 ORDER BY d.declared_at`,
      [clubId, nightId],
    );
    base.rescueDeclarations = decl.rows
      .filter((d) => seeAll || d.declared_by === me)
      .map((d) => ({
        id: d.id,
        code: d.code,
        kind: d.kind,
        amountFg: d.amount_fg === null ? null : n(d.amount_fg),
        note: d.note,
        declaredBy: d.declared_by,
        declaredByName: d.declared_by_name,
        declaredAt: d.declared_at.toISOString(),
        status: d.status,
        reviewReason: d.review_reason,
        matchedType: d.matched_type,
        matchedByName: d.matched_by_name,
      }));

    // ------------------------------------------------------------------ argent
    const transfers = await c.query<{
      id: string;
      kind: 'cash_handover' | 'safe_deposit' | 'shift_handover';
      declared_by: string;
      declared_by_name: string;
      to_shift_id: string | null;
      amount_declared_fg: string;
      amount_received_fg: string | null;
      variance_fg: string | null;
      status: 'declared' | 'received' | 'to_review';
      declared_at: Date;
      received_at: Date | null;
      received_by_name: string | null;
      note: string | null;
    }>(
      `SELECT t.id, t.kind, t.declared_by, a.display_name AS declared_by_name, acc.shift_id AS to_shift_id,
              t.amount_declared_fg, t.amount_received_fg, t.variance_fg, t.status, t.declared_at, t.received_at,
              r.display_name AS received_by_name, t.note
         FROM club.money_transfer t
         JOIN club.member a ON a.club_id = t.club_id AND a.id = t.declared_by
         JOIN club.ledger_account acc ON acc.club_id = t.club_id AND acc.id = t.to_account_id
         LEFT JOIN club.member r ON r.club_id = t.club_id AND r.id = t.received_by
        WHERE t.club_id = $1 AND t.night_id = $2 AND t.status <> 'rerouted' ORDER BY t.declared_at`,
      [clubId, nightId],
    );
    base.transfers = transfers.rows
      .filter(
        (t) =>
          seeAll ||
          t.declared_by === me ||
          (mine?.shift_id !== null && t.to_shift_id === mine?.shift_id),
      )
      .map((t) => {
        // D74 : relève à double comptage indépendant : le montant du sortant reste caché à tous tant que
        // l'entrant n'a pas validé le sien (révélé ensuite, avec les trois écarts).
        const blind = t.kind === 'shift_handover' && t.status === 'declared';
        return {
          id: t.id,
          kind: t.kind,
          blind,
          declaredBy: t.declared_by,
          declaredByName: t.declared_by_name,
          toShiftId: t.to_shift_id,
          amountDeclaredFg: blind ? 0 : n(t.amount_declared_fg),
          amountReceivedFg: t.amount_received_fg === null ? null : n(t.amount_received_fg),
          varianceFg: t.variance_fg === null ? null : n(t.variance_fg),
          status: t.status,
          declaredAt: t.declared_at.toISOString(),
          receivedAt: iso(t.received_at),
          receivedByName: t.received_by_name,
          note: t.note,
        };
      });
    // Planche 08 : emplacements du comptoir tenu, magasins, réceptions en attente (transferts envoyés).
    if (mine) {
      const locs = await c.query<{
        id: string;
        name: string;
        kind: string;
        counter_id: string | null;
      }>(
        `SELECT id, name, kind, counter_id FROM club.stock_location
          WHERE club_id = $1 AND active AND (counter_id = $2 OR kind = 'storeroom') ORDER BY kind, name`,
        [clubId, mine.id],
      );
      const here = locs.rows.filter((l) => l.counter_id === mine.id);
      const incoming = await c.query<{
        id: string;
        product_id: string;
        name: string;
        qty_sent: number;
        from_name: string;
        to_location_id: string;
        sent_by: string;
        sent_by_name: string;
        sent_at: Date;
      }>(
        `SELECT t.id, t.product_id, p.name, t.qty_sent, f.name AS from_name, t.to_location_id, t.sent_by,
                m.display_name AS sent_by_name, t.sent_at
           FROM club.stock_transfer t
           JOIN club.product p ON p.club_id = t.club_id AND p.id = t.product_id
           JOIN club.stock_location f ON f.club_id = t.club_id AND f.id = t.from_location_id
           JOIN club.member m ON m.club_id = t.club_id AND m.id = t.sent_by
          WHERE t.club_id = $1 AND t.status = 'sent' AND t.to_location_id = ANY($2::uuid[])
          ORDER BY t.sent_at`,
        [clubId, here.map((l) => l.id)],
      );
      const supply = (await ruleAt(c, clubId, 'stock.supply_mode', {}, new Date(at).toISOString()))
        .value;
      base.counterStock = {
        storeroomMode: supply === 'simple' ? 'simple' : 'dual',
        locations: here.map((l) => ({ id: l.id, name: l.name, kind: l.kind })),
        storerooms: locs.rows
          .filter((l) => l.kind === 'storeroom')
          .map((l) => ({ id: l.id, name: l.name })),
        incoming: incoming.rows.map((t) => ({
          transferId: t.id,
          productId: t.product_id,
          productName: t.name,
          qty: t.qty_sent,
          fromName: t.from_name,
          toLocationId: t.to_location_id,
          sentBy: t.sent_by,
          sentByName: t.sent_by_name,
          sentAt: t.sent_at.toISOString(),
        })),
      };
    }
    // Planche 09 : journal des relèves de la soirée (sortant, entrant, deux comptages, écart).
    if (supervise || mine) {
      const hs = await c.query<{
        id: string;
        counter_id: string;
        kind: 'normal' | 'provisional' | 'forced';
        reason: string | null;
        expected_cash_fg: string;
        counted_cash_fg: string;
        out_name: string;
        in_name: string;
        incoming_member_id: string;
        declared_at: Date;
        received: string | null;
        status: string | null;
        absent_names: string[];
        out_id: string;
      }>(
        // D79 : la dernière reprise (entrant absent) fait foi pour l'entrant et le transfert à recompter.
        `SELECT h.id, h.counter_id, h.kind, h.reason, h.expected_cash_fg, h.counted_cash_fg,
                o.display_name AS out_name, h.outgoing_member_id AS out_id, i.display_name AS in_name, i.id AS incoming_member_id, h.declared_at,
                t.amount_received_fg AS received, t.status,
                coalesce((SELECT array_agg(am.display_name ORDER BY rr.created_at) FROM club.handover_reroute rr
                            JOIN club.member am ON am.club_id = rr.club_id AND am.id = rr.absent_member_id
                           WHERE rr.club_id = h.club_id AND rr.handover_id = h.id), '{}') AS absent_names
           FROM club.shift_handover h
           LEFT JOIN LATERAL (SELECT rr.incoming_member_id, rr.new_transfer_id FROM club.handover_reroute rr
                               WHERE rr.club_id = h.club_id AND rr.handover_id = h.id
                               ORDER BY rr.created_at DESC, rr.id DESC LIMIT 1) r ON true
           JOIN club.member o ON o.club_id = h.club_id AND o.id = h.outgoing_member_id
           JOIN club.member i ON i.club_id = h.club_id AND i.id = coalesce(r.incoming_member_id, h.incoming_member_id)
           LEFT JOIN club.money_transfer t ON t.club_id = h.club_id
                 AND t.id = CASE WHEN r.incoming_member_id IS NULL THEN h.transfer_id ELSE r.new_transfer_id END
          WHERE h.club_id = $1 AND h.night_id = $2 ORDER BY h.declared_at`,
        [clubId, nightId],
      );
      base.handovers = hs.rows.map((h) => ({
        id: h.id,
        counterId: h.counter_id,
        kind: h.kind,
        reason: h.reason,
        outgoingName: h.out_name,
        outgoingId: h.out_id,
        incomingName: h.in_name,
        incomingId: h.incoming_member_id,
        // D74 : résultats révélés seulement après les deux validations.
        blind: h.status === 'declared',
        expectedFg: h.status === 'declared' ? 0 : n(h.expected_cash_fg),
        outgoingCountFg: h.status === 'declared' ? 0 : n(h.counted_cash_fg),
        incomingCountFg: h.received === null ? null : n(h.received),
        status: h.status ?? 'received',
        at: h.declared_at.toISOString(),
        absentNames: h.absent_names,
      }));
    }
    const pays = await c.query<{
      id: string;
      tab_id: string | null;
      order_id: string | null;
      method: string;
      amount_fg: string;
      received_by: string;
      received_by_name: string;
      shift_id: string | null;
      status: string;
      occurred_at: Date;
    }>(
      `SELECT p.id, p.tab_id, p.order_id, p.method, p.amount_fg, p.received_by, m.display_name AS received_by_name,
              p.shift_id, p.status, p.occurred_at
         FROM club.payment p JOIN club.member m ON m.club_id = p.club_id AND m.id = p.received_by
        WHERE p.club_id = $1 AND p.night_id = $2 ORDER BY p.occurred_at`,
      [clubId, nightId],
    );
    // D58 : imputations par ligne et déjà remboursé, pour répartir un remboursement par moyen de paiement.
    const allocs = await c.query<{
      payment_id: string;
      line_id: string;
      amount_fg: string;
      refunded_fg: string;
    }>(
      `SELECT a.payment_id, a.line_id, a.amount_fg,
              coalesce((SELECT sum(r.amount_fg) FROM club.refund r WHERE r.club_id = a.club_id
                          AND r.payment_id = a.payment_id AND r.line_id = a.line_id), 0) AS refunded_fg
         FROM club.payment_allocation a JOIN club.payment p ON p.club_id = a.club_id AND p.id = a.payment_id
        WHERE a.club_id = $1 AND p.night_id = $2`,
      [clubId, nightId],
    );
    const allocOf = (id: string) =>
      allocs.rows
        .filter((a) => a.payment_id === id)
        .map((a) => ({
          lineId: a.line_id,
          amountFg: n(a.amount_fg),
          refundedFg: n(a.refunded_fg),
        }));
    base.payments = pays.rows
      .filter(
        (p) =>
          seeAll ||
          p.received_by === me ||
          (p.tab_id !== null && visibleTab.has(p.tab_id)) ||
          (p.order_id !== null && visibleOrder.has(p.order_id)),
      )
      .map((p) => ({
        id: p.id,
        tabId: p.tab_id,
        orderId: p.order_id,
        method: p.method,
        amountFg: n(p.amount_fg),
        receivedBy: p.received_by,
        receivedByName: p.received_by_name,
        shiftId: p.shift_id,
        status: p.status,
        occurredAt: p.occurred_at.toISOString(),
        allocations: allocOf(p.id),
      }));

    const bal = await balances(c, clubId, nightId);
    const total = (kind: string, member?: string) =>
      bal
        .filter((b) => b.kind === kind && (member === undefined || b.member_id === member))
        .reduce((s, b) => s + b.s, 0);
    base.position = { heldFg: total('waiter_cash', me), inTransitFg: total('transit', me) };
    if (mine?.shift_id) {
      // Comptoir du gérant (maquette 091) : ventes du comptoir, espèces de sa caisse, reste à encaisser.
      const minePos = moneyPosition(allLines.filter((l) => l.counterId === mine.id));
      base.myCounter = {
        salesFg: -bal
          .filter((b) => b.kind === 'sales' && b.counter_id === mine.id)
          .reduce((a, b) => a + b.s, 0),
        drawerFg: bal
          .filter((b) => b.kind === 'drawer' && b.shift_id === mine.shift_id)
          .reduce((a, b) => a + b.s, 0),
        // Reste à encaisser sur le servi de ce comptoir ; l'accepté non remis reste prévisionnel.
        toCollectFg: minePos.servedDueFg,
        reservedFg: minePos.reservedFg,
      };
      base.refundsDue = (
        await c.query<{
          id: string;
          amount_fg: number;
          product: string;
          counter_name: string;
          reason: string;
        }>(
          `SELECT d.id, d.amount_fg, p.name AS product, ct.name AS counter_name, lc.reason
             FROM club.refund_due d
             JOIN club.line_cancellation lc ON lc.club_id = d.club_id AND lc.id = d.cancellation_id
             JOIN club.order_line l ON l.club_id = lc.club_id AND l.id = lc.line_id
             JOIN club.product p ON p.club_id = l.club_id AND p.id = l.product_id
             JOIN club.counter ct ON ct.club_id = l.club_id AND ct.id = l.counter_id
            WHERE d.club_id = $1 AND d.shift_id = $2
              AND NOT EXISTS (SELECT 1 FROM club.refund_payout x WHERE x.club_id = d.club_id AND x.refund_due_id = d.id)
            ORDER BY d.at`,
          [clubId, mine.shift_id],
        )
      ).rows.map((r) => ({
        id: r.id,
        amountFg: r.amount_fg,
        product: r.product,
        counterName: r.counter_name,
        reason: r.reason,
      }));
    }
    if (supervise) {
      // Étape 1.8 : synthèse provisoire (lecture seule) tant que la soirée n'est pas clôturée (Lot 3).
      // Ventes d'un serveur : les boissons de SES commandes (serveur de la commande, D50), pas celles des
      // factures dont il est titulaire ; les ventes directes du comptoir ne sont attribuées à aucun serveur.
      const tableOrders = orders.rows.filter((o) => o.kind === 'table');
      const waiterOf = new Map(tableOrders.map((o) => [o.id, o.waiter_member_id]));
      const nameOf = new Map(orders.rows.map((o) => [o.waiter_member_id, o.waiter_name]));
      const cashHolders = await c.query<{ id: string; display_name: string }>(
        `SELECT DISTINCT m.id, m.display_name FROM club.member m
           JOIN club.ledger_account a ON a.club_id = m.club_id AND a.member_id = m.id
          WHERE m.club_id = $1 AND a.night_id = $2 AND a.kind IN ('waiter_cash', 'transit')`,
        [clubId, nightId],
      );
      for (const h of cashHolders.rows) nameOf.set(h.id, h.display_name);
      const waiterIds = new Set([
        ...tableOrders.map((o) => o.waiter_member_id),
        ...cashHolders.rows.map((h) => h.id),
      ]);
      const linesOf = (pred: (l: ServiceLine) => boolean) => allLines.filter(pred);
      const openTabs = base.tabs.filter((t) => t.status === 'open');
      const units = (ls: ServiceLine[]) => ls.reduce((a, l) => a + l.cancelledQty, 0);
      const pos = moneyPosition(allLines);
      // D73 : rapport par catégorie et sous-catégorie (servi seulement), produits désactivés compris.
      const cats = await c.query<{ id: string; category: string; subcategory: string | null }>(
        'SELECT id, category, subcategory FROM club.product WHERE club_id = $1',
        [clubId],
      );
      const catOf = new Map(cats.rows.map((p) => [p.id, p]));
      const groups = new Map<string, ServiceLine[]>();
      for (const l of allLines) {
        const p = catOf.get(l.productId);
        const key = `${p?.category ?? '—'}\u0000${p?.subcategory ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), l]);
      }
      const byCategory = [...groups.entries()]
        .map(([key, ls]) => {
          const [category = '', sub = ''] = key.split('\u0000');
          return {
            category,
            subcategory: sub || null,
            servedFg: moneyPosition(ls).servedFg,
            units: ls.reduce((a, l) => a + l.deliveredQty, 0),
          };
        })
        .filter((g) => g.servedFg > 0 || g.units > 0)
        .sort((a, b) => b.servedFg - a.servedFg);
      const sup: Supervision = {
        byCategory,
        salesFg: -total('sales'),
        servedFg: pos.servedFg,
        servedDueFg: pos.servedDueFg,
        reservedFg: pos.reservedFg,
        pendingFg: pos.pendingFg,
        creditedFg: pos.creditedFg,
        drawersFg: total('drawer'),
        heldByWaitersFg: total('waiter_cash'),
        inTransitFg: total('transit'),
        cashVarianceFg: -total('cash_variance'),
        pendingLines: allLines.filter((l) => l.status === 'pending').length,
        toDeliverLines: allLines.filter((l) => l.status === 'accepted' && l.reservedQty > 0).length,
        openTabs: openTabs.length,
        occupiedTables: new Set(openTabs.map((t) => t.tableId).filter(Boolean)).size,
        waiters: [...waiterIds]
          .map((id) => {
            const mine = linesOf((l) => waiterOf.get(l.orderId) === id);
            return {
              memberId: id,
              name: nameOf.get(id) ?? '',
              billedFg: tabTotals(mine).billedFg,
              orders: tableOrders.filter((o) => o.waiter_member_id === id).length,
              heldFg: total('waiter_cash', id),
              inTransitFg: total('transit', id),
            };
          })
          .sort((x, y) => y.billedFg - x.billedFg || x.name.localeCompare(y.name)),
        counters: counters.rows.map((ct) => {
          const ls = linesOf((l) => l.counterId === ct.id);
          const p = moneyPosition(ls);
          return {
            counterId: ct.id,
            name: ct.name,
            holderName: ct.holder_name,
            open: ct.shift_id !== null,
            salesFg: -bal
              .filter((b) => b.kind === 'sales' && b.counter_id === ct.id)
              .reduce((a, b) => a + b.s, 0),
            drawerFg: bal
              .filter(
                (b) => b.kind === 'drawer' && ct.shift_id !== null && b.shift_id === ct.shift_id,
              )
              .reduce((a, b) => a + b.s, 0),
            dueFg: tabTotals(ls).dueFg,
            servedDueFg: p.servedDueFg,
            reservedFg: p.reservedFg,
            pendingFg: p.pendingFg,
            pendingLines: ls.filter((l) => l.status === 'pending').length,
            refusedLines: ls.filter((l) => l.status === 'refused').length,
            cancelledUnits: units(ls),
          };
        }),
        refusedLines: allLines.filter((l) => l.status === 'refused').length,
        cancelledUnits: units(allLines),
        transfersPending: base.transfers.filter((t) => t.status === 'declared').length,
        transfersToReview: base.transfers.filter((t) => t.status === 'to_review').length,
      };
      base.supervision = sup;
    }
    return base;
  });
}

/** D60 : dernière version des favoris (comptoirs, personnels) et produits les plus remis sur 30 jours. */
/** D34 : demandes reçues ou envoyées depuis 24 h, avec leur décision et le sort de l'opération autorisée. */
async function approvalsOf(
  c: Client,
  clubId: string,
  me: string,
  at: string,
): Promise<ApprovalView[]> {
  const r = await c.query<{
    id: string;
    permission_key: string;
    requester_member_id: string;
    requester_name: string;
    approver_member_id: string;
    approver_name: string;
    target_operation_id: string;
    target_type: string;
    target_envelope: { payload?: Record<string, unknown> };
    amount_fg: number | null;
    note: string | null;
    created_at: Date;
    expires_at: Date;
    decision: 'granted' | 'refused' | 'cancelled' | null;
    decided_at: Date | null;
    reason: string | null;
    used_at: Date | null;
    op_status: string | null;
    op_error: string | null;
    line_name: string | null;
    line_unit_fg: number | null;
    match_summary: string | null;
    recount_summary: string | null;
  }>(
    `SELECT r.id, r.permission_key, r.requester_member_id, q.display_name AS requester_name,
            r.approver_member_id, a.display_name AS approver_name, r.target_operation_id, r.target_type,
            r.target_envelope, r.amount_fg, r.note, r.created_at, r.expires_at,
            d.decision, d.at AS decided_at, d.reason, ap.used_at, o.status AS op_status, o.error_code AS op_error,
            lp.name AS line_name, (ol.unit_price_fg - ol.unit_discount_fg) AS line_unit_fg,
            (SELECT mp.name || ' : +' || vp.qty || ' à ' || mlp.name || ', ' || vn.qty || ' à ' || mln.name
               FROM club.stock_variance vp
               JOIN club.stock_variance vn ON vn.club_id = vp.club_id
                AND vn.id::text = r.target_envelope->'payload'->>'minusVarianceId'
               JOIN club.product mp ON mp.club_id = vp.club_id AND mp.id = vp.product_id
               JOIN club.stock_location mlp ON mlp.club_id = vp.club_id AND mlp.id = vp.location_id
               JOIN club.stock_location mln ON mln.club_id = vn.club_id AND mln.id = vn.location_id
              WHERE vp.club_id = r.club_id AND r.target_type = 'stock.variance_match'
                AND vp.id::text = r.target_envelope->'payload'->>'plusVarianceId') AS match_summary,
            (SELECT rp.name || ' · ' || rl.name || ' : saisi ' || cl.counted_qty || ', corrigé ' ||
                    (r.target_envelope->'payload'->'lines'->0->>'countedQty')
               FROM club.stock_count rc
               JOIN club.stock_location rl ON rl.club_id = rc.club_id AND rl.id = rc.location_id
               JOIN club.product rp ON rp.club_id = rc.club_id
                AND rp.id::text = r.target_envelope->'payload'->'lines'->0->>'productId'
               JOIN club.stock_count_line cl ON cl.club_id = rc.club_id AND cl.count_id = rc.id AND cl.product_id = rp.id
              WHERE rc.club_id = r.club_id AND r.target_type = 'stock.recount'
                AND rc.id::text = r.target_envelope->'payload'->>'countId') AS recount_summary
       FROM club.approval_request r
       JOIN club.member q ON q.club_id = r.club_id AND q.id = r.requester_member_id
       JOIN club.member a ON a.club_id = r.club_id AND a.id = r.approver_member_id
       LEFT JOIN club.approval_decision d ON d.club_id = r.club_id AND d.request_id = r.id
       LEFT JOIN club.approval ap ON ap.club_id = r.club_id AND ap.id = d.approval_id
       LEFT JOIN club.operation o ON o.club_id = r.club_id AND o.id = r.target_operation_id
       LEFT JOIN club.order_line ol ON ol.club_id = r.club_id
            AND ol.id::text = r.target_envelope->'payload'->>'lineId'
       LEFT JOIN club.product lp ON lp.club_id = ol.club_id AND lp.id = ol.product_id
      WHERE r.club_id = $1 AND (r.requester_member_id = $2 OR r.approver_member_id = $2)
        AND r.created_at > $3::timestamptz - interval '24 hours'
      ORDER BY r.created_at DESC LIMIT 100`,
    [clubId, me, at],
  );
  const now = new Date(at).getTime();
  return r.rows.map((x) => {
    const status: ApprovalStatus = x.decision
      ? x.decision === 'granted'
        ? x.used_at
          ? 'used'
          : x.expires_at.getTime() < now
            ? 'expired'
            : 'granted'
        : x.decision
      : x.expires_at.getTime() < now
        ? 'expired'
        : 'pending';
    return {
      id: x.id,
      permissionKey: x.permission_key,
      requesterId: x.requester_member_id,
      requesterName: x.requester_name,
      approverId: x.approver_member_id,
      approverName: x.approver_name,
      targetOperationId: x.target_operation_id,
      targetType: x.target_type,
      targetPayload: x.target_envelope.payload ?? {},
      amountFg: x.amount_fg,
      note: x.note,
      createdAt: x.created_at.toISOString(),
      expiresAt: x.expires_at.toISOString(),
      status,
      decidedAt: iso(x.decided_at),
      reason: x.reason,
      targetResult: x.op_status ? { status: x.op_status, errorCode: x.op_error } : null,
      ...(x.line_name !== null && x.line_unit_fg !== null
        ? { targetLine: { name: x.line_name, unitFg: x.line_unit_fg } }
        : {}),
      ...(x.match_summary ? { targetSummary: [x.match_summary] } : {}),
      ...(x.recount_summary ? { targetSummary: [x.recount_summary] } : {}),
    };
  });
}

async function favoritesOf(
  c: pg.PoolClient,
  clubId: string,
  memberId: string,
): Promise<{
  counter: Record<string, string[]>;
  mine: string[];
  frequent: Record<string, string[]>;
}> {
  const lists = await c.query<{ scope: string; counter_id: string | null; format_ids: string[] }>(
    `SELECT DISTINCT ON (scope, counter_id, member_id) scope, counter_id, format_ids
       FROM club.favorite_list WHERE club_id = $1 AND (scope = 'counter' OR member_id = $2)
      ORDER BY scope, counter_id, member_id, set_at DESC, id DESC`,
    [clubId, memberId],
  );
  const counter: Record<string, string[]> = {};
  let mine: string[] = [];
  for (const l of lists.rows)
    if (l.scope === 'counter' && l.counter_id) counter[l.counter_id] = l.format_ids;
    else mine = l.format_ids;
  // Remis sur 30 jours, nets des annulations et retours après remise.
  const sold = await c.query<{ counter_id: string; sale_format_id: string }>(
    `WITH d AS (
       SELECT l.counter_id, l.sale_format_id, sum(d.qty) AS q FROM club.line_delivery d
         JOIN club.order_line l ON l.club_id = d.club_id AND l.id = d.line_id
        WHERE d.club_id = $1 AND d.delivered_at > now() - interval '30 days' GROUP BY 1, 2),
     x AS (
       SELECT l.counter_id, l.sale_format_id, sum(x.qty) AS q FROM club.line_cancellation x
         JOIN club.order_line l ON l.club_id = x.club_id AND l.id = x.line_id
        WHERE x.club_id = $1 AND x.after_delivery AND x.at > now() - interval '30 days' GROUP BY 1, 2)
     SELECT d.counter_id, d.sale_format_id FROM d LEFT JOIN x USING (counter_id, sale_format_id)
      WHERE d.q - coalesce(x.q, 0) > 0 ORDER BY d.counter_id, d.q - coalesce(x.q, 0) DESC`,
    [clubId],
  );
  const frequent: Record<string, string[]> = {};
  for (const r of sold.rows) {
    const list = (frequent[r.counter_id] ??= []);
    if (list.length < 8) list.push(r.sale_format_id);
  }
  return { counter, mine, frequent };
}
