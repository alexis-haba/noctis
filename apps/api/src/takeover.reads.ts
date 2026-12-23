// D99 : écran « Reprise du stock » ; D100 : espace « Règles de gestion ». Le serveur fait foi : le plan de contrôle
// est calculé ici, avec les mêmes règles que le moteur. Un comptage exigé est à l'aveugle : aucune quantité théorique
// n'est renvoyée tant que la reprise n'est pas faite, sauf en reprise automatique (rien à recompter).
import type pg from 'pg';
import { RULES, takeoverPlan, type RuleScope, type RuleValue } from '@noctis/domain';
import { roleAt, ruleAt, takeoverFacts, takeoverRules, withClub } from '@noctis/db';
import { ApiError } from './errors.ts';
import type { ClubContext } from './club.service.ts';

export interface TakeoverLocation {
  id: string;
  name: string;
  kind: string;
  counterName: string | null;
  mode: 'auto' | 'smart' | 'strict';
  lastCount: { at: string; by: string | null } | null;
  previousHolder: string | null;
  references: number;
  bottles: number;
  openBottles: {
    id: string;
    number: number;
    product: string;
    ml: number | null;
    volumeMl: number | null;
    lastMeasureAt: string | null;
  }[];
  incidents: number;
  /** Données possiblement anciennes : dernier comptage hors délai ou synchronisation tardive. */
  stale: boolean;
  plan: { required: 'none' | 'targeted' | 'full'; reasons: string[]; products: string[] };
  /** Quantités au registre : seulement en reprise automatique (aucun contrôle exigé). */
  detail: { productId: string; qty: number }[] | null;
  done: { status: string; at: string; by: string } | null;
}

export interface TakeoverView {
  nightId: string | null;
  locations: TakeoverLocation[];
  products: { id: string; name: string; category: string }[];
}

async function myLocations(
  c: pg.PoolClient,
  clubId: string,
  me: string,
  at: string,
  wide: boolean,
): Promise<{ id: string; name: string; kind: string; counter_name: string | null }[]> {
  return (
    await c.query<{ id: string; name: string; kind: string; counter_name: string | null }>(
      `SELECT l.id, l.name, l.kind, ct.name AS counter_name FROM club.stock_location l
         LEFT JOIN club.counter ct ON ct.club_id = l.club_id AND ct.id = l.counter_id
        WHERE l.club_id = $1 AND l.active AND l.kind IN ('storeroom', 'fridge', 'counter_shelf')
          AND ($4 OR EXISTS (SELECT 1 FROM club.shift s WHERE s.club_id = l.club_id AND s.counter_id = l.counter_id
                               AND s.holder_member_id = $2 AND s.closed_at IS NULL)
               OR EXISTS (SELECT 1 FROM club.stock_assignment a WHERE a.club_id = l.club_id AND a.location_id = l.id
                            AND a.member_id = $2 AND a.valid @> $3::timestamptz
                            AND (a.ended_at IS NULL OR a.ended_at > $3::timestamptz)))
        ORDER BY (l.kind = 'storeroom') DESC, ct.name NULLS FIRST, l.name`,
      [clubId, me, at, wide],
    )
  ).rows;
}

export async function takeoverView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
): Promise<TakeoverView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    if (role === null) throw new ApiError(403, 'RIGHT_DENIED', 'Accès refusé');
    const wide = role === 'owner' || role === 'partner' || role === 'head_manager';
    const night = (
      await c.query<{ id: string }>(
        "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating' ORDER BY opened_at DESC LIMIT 1",
        [clubId],
      )
    ).rows[0];
    const names = new Map(
      (
        await c.query<{ id: string; name: string }>(
          'SELECT id, display_name AS name FROM club.member WHERE club_id = $1',
          [clubId],
        )
      ).rows.map((m) => [m.id, m.name]),
    );
    const products = (
      await c.query<{ id: string; name: string; category: string }>(
        `SELECT id, name, category FROM club.product WHERE club_id = $1 AND active ORDER BY category, name`,
        [clubId],
      )
    ).rows;
    const locations: TakeoverLocation[] = [];
    for (const l of await myLocations(c, clubId, ctx.memberId, at, wide)) {
      const rules = await takeoverRules(c, clubId, l.id, at);
      const facts = await takeoverFacts(c, clubId, l.id, ctx.memberId, at);
      const plan = takeoverPlan(rules, facts.situation);
      const done = night
        ? (
            await c.query<{ status: string; at: Date; taken_by: string }>(
              `SELECT status, at, taken_by FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2
                  AND location_id = $3 ORDER BY at DESC LIMIT 1`,
              [clubId, night.id, l.id],
            )
          ).rows[0]
        : undefined;
      const bottles = (
        await c.query<{
          id: string;
          number: number;
          product: string;
          volume_ml: number | null;
          ml: number | null;
          last: Date | null;
        }>(
          `SELECT b.id, b.number, p.name AS product, p.volume_ml,
                  (SELECT sum(e.ml)::int FROM club.bottle_event e WHERE e.club_id = b.club_id AND e.bottle_id = b.id) AS ml,
                  (SELECT max(e.at) FROM club.bottle_event e WHERE e.club_id = b.club_id AND e.bottle_id = b.id
                      AND e.kind = 'measure') AS last
             FROM club.open_bottle b JOIN club.product p ON p.club_id = b.club_id AND p.id = b.product_id
            WHERE b.club_id = $1 AND b.location_id = $2 AND b.status = 'open' ORDER BY b.number`,
          [clubId, l.id],
        )
      ).rows;
      const blind = plan.required !== 'none';
      const expired =
        facts.situation.lastCount !== null &&
        Date.parse(at) - Date.parse(facts.situation.lastCount.at) >
          rules.countValidityHours * 3_600_000;
      locations.push({
        id: l.id,
        name: l.name,
        kind: l.kind,
        counterName: l.counter_name,
        mode: rules.mode,
        lastCount: facts.situation.lastCount
          ? {
              at: facts.situation.lastCount.at,
              by: names.get(facts.situation.lastCount.by) ?? null,
            }
          : null,
        previousHolder: facts.situation.previousHolder
          ? (names.get(facts.situation.previousHolder) ?? null)
          : null,
        references: facts.expected.size,
        bottles: [...facts.expected.values()].reduce((a, b) => a + b, 0),
        openBottles: bottles.map((b) => ({
          id: b.id,
          number: b.number,
          product: b.product,
          // Contenu théorique masqué si le contrôle est exigé (mesure à l'aveugle).
          ml: blind ? null : b.ml,
          volumeMl: b.volume_ml,
          lastMeasureAt: b.last?.toISOString() ?? null,
        })),
        incidents: facts.incidents.length,
        stale: expired || facts.situation.late.length > 0,
        plan: {
          required: plan.required,
          reasons: plan.reasons.map((r) => r.label),
          products: plan.products,
        },
        detail: blind ? null : [...facts.expected].map(([productId, qty]) => ({ productId, qty })),
        done: done
          ? { status: done.status, at: done.at.toISOString(), by: names.get(done.taken_by) ?? '' }
          : null,
      });
    }
    // Totaux masqués en contrôle exigé : le nombre de bouteilles théoriques reste inconnu du compteur.
    for (const l of locations) if (l.plan.required !== 'none' && !l.done) l.bottles = -1;
    return { nightId: night?.id ?? null, locations, products };
  });
}

export interface RulesView {
  canEdit: boolean;
  defs: typeof RULES;
  scopes: { scope: RuleScope; id: string | null; name: string; parentName: string | null }[];
  /** Valeur applicable par règle et par portée, avec son origine. */
  values: { key: string; scope: RuleScope; id: string | null; value: RuleValue; source: string }[];
  history: {
    key: string;
    scope: RuleScope;
    scopeName: string;
    value: RuleValue | null;
    previous: RuleValue | null;
    by: string;
    at: string;
    reason: string | null;
  }[];
}

export async function rulesView(pool: pg.Pool, ctx: ClubContext, at: string): Promise<RulesView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    if (role !== 'owner' && role !== 'partner' && role !== 'head_manager')
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé au patron et au gérant principal');
    const rows = async (sql: string) =>
      (await c.query<{ id: string; name: string; parent: string | null }>(sql, [clubId])).rows;
    const areas = await rows(
      'SELECT id, name, NULL AS parent FROM club.area WHERE club_id = $1 ORDER BY sort, name',
    );
    const counters = await rows(
      `SELECT ct.id, ct.name, a.name AS parent FROM club.counter ct
         LEFT JOIN club.area a ON a.club_id = ct.club_id AND a.id = ct.default_area_id
        WHERE ct.club_id = $1 AND ct.active ORDER BY ct.name`,
    );
    const locs = await rows(
      `SELECT l.id, l.name, ct.name AS parent FROM club.stock_location l
         LEFT JOIN club.counter ct ON ct.club_id = l.club_id AND ct.id = l.counter_id
        WHERE l.club_id = $1 AND l.active AND l.kind IN ('storeroom', 'fridge', 'counter_shelf')
        ORDER BY ct.name NULLS FIRST, l.name`,
    );
    const scopes: RulesView['scopes'] = [
      { scope: 'club', id: null, name: 'Établissement', parentName: null },
      ...areas.map((x) => ({ scope: 'area' as const, id: x.id, name: x.name, parentName: null })),
      ...counters.map((x) => ({
        scope: 'counter' as const,
        id: x.id,
        name: x.name,
        parentName: x.parent,
      })),
      ...locs.map((x) => ({
        scope: 'location' as const,
        id: x.id,
        name: x.name,
        parentName: x.parent,
      })),
    ];
    const values: RulesView['values'] = [];
    for (const def of RULES)
      for (const s of scopes) {
        if (!def.scopes.includes(s.scope)) continue;
        const place =
          s.scope === 'location'
            ? { locationId: s.id }
            : s.scope === 'counter'
              ? { counterId: s.id }
              : s.scope === 'area'
                ? { areaId: s.id }
                : {};
        const r = await ruleAt(c, clubId, def.key, place, at);
        values.push({ key: def.key, scope: s.scope, id: s.id, value: r.value, source: r.source });
      }
    const nameOf = new Map(scopes.map((s) => [s.id ?? 'club', s.name]));
    const history = (
      await c.query<{
        key: string;
        scope: RuleScope;
        scope_id: string | null;
        value: RuleValue | null;
        previous_value: RuleValue | null;
        by: string;
        valid_from: Date;
        reason: string | null;
      }>(
        `SELECT r.key, r.scope, r.scope_id, r.value, r.previous_value, m.display_name AS by, r.valid_from, r.reason
           FROM club.business_rule r JOIN club.member m ON m.club_id = r.club_id AND m.id = r.set_by
          WHERE r.club_id = $1 ORDER BY r.valid_from DESC, r.id DESC LIMIT 200`,
        [clubId],
      )
    ).rows.map((h) => ({
      key: h.key,
      scope: h.scope,
      scopeName: nameOf.get(h.scope_id ?? 'club') ?? 'Portée retirée',
      value: h.value,
      previous: h.previous_value,
      by: h.by,
      at: h.valid_from.toISOString(),
      reason: h.reason,
    }));
    return {
      canEdit: role === 'owner' || role === 'partner',
      defs: RULES,
      scopes,
      values,
      history,
    };
  });
}

export interface OpenBottleView {
  id: string;
  number: number;
  productId: string;
  product: string;
  volumeMl: number;
  /** Contenu théorique libre (ml), hors doses réservées pour des commandes en cours. */
  ml: number;
  locationId: string;
  openedAt: string;
  lastMeasure: { at: string; measuredMl: number; deltaMl: number } | null;
}

/** 3.4 (S21) : bouteilles entamées des emplacements que je vois, avec contenu théorique et dernière mesure. */
export async function bottlesView(pool: pg.Pool, ctx: ClubContext, at: string) {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    if (role === null || role === 'waiter') throw new ApiError(403, 'RIGHT_DENIED', 'Accès refusé');
    const wide = role === 'owner' || role === 'partner' || role === 'head_manager';
    const locations = (await myLocations(c, clubId, ctx.memberId, at, wide)).filter(
      (l) => l.kind !== 'storeroom',
    );
    const ids = locations.map((l) => l.id);
    const rows = (
      await c.query<{
        id: string;
        number: number;
        product_id: string;
        product: string;
        initial_ml: number;
        location_id: string;
        opened_at: Date;
        ml: string | null;
        m_at: Date | null;
        m_ml: number | null;
        m_delta: number | null;
      }>(
        `SELECT b.id, b.number, b.product_id, p.name AS product, b.initial_ml, b.location_id, b.opened_at,
                (SELECT sum(bal.balance)::bigint FROM club.ledger_account a
                   JOIN club.account_balance bal ON bal.club_id = a.club_id AND bal.account_id = a.id
                  WHERE a.club_id = b.club_id AND a.kind = 'open_bottle' AND a.product_id = b.product_id
                    AND a.dim_key = 'location=' || b.location_id || ';ref=' || b.id || ';unit=ml') AS ml,
                m.at AS m_at, m.measured_ml AS m_ml, m.ml AS m_delta
           FROM club.open_bottle b JOIN club.product p ON p.club_id = b.club_id AND p.id = b.product_id
           LEFT JOIN LATERAL (SELECT e.at, e.measured_ml, e.ml FROM club.bottle_event e
                               WHERE e.club_id = b.club_id AND e.bottle_id = b.id AND e.kind = 'measure'
                               ORDER BY e.at DESC LIMIT 1) m ON true
          WHERE b.club_id = $1 AND b.status = 'open' AND b.location_id = ANY($2::uuid[])
          ORDER BY p.name, b.number`,
        [clubId, ids],
      )
    ).rows;
    const products = (
      await c.query<{ id: string; name: string; volume_ml: number }>(
        `SELECT p.id, p.name, p.volume_ml FROM club.product p
          WHERE p.club_id = $1 AND p.active AND p.volume_ml IS NOT NULL
            AND EXISTS (SELECT 1 FROM club.sale_format f WHERE f.club_id = p.club_id AND f.product_id = p.id
                          AND f.active AND f.dose_ml IS NOT NULL)
          ORDER BY p.name`,
        [clubId],
      )
    ).rows;
    const bottles: OpenBottleView[] = rows.map((b) => ({
      id: b.id,
      number: b.number,
      productId: b.product_id,
      product: b.product,
      volumeMl: b.initial_ml,
      ml: Number(b.ml ?? 0),
      locationId: b.location_id,
      openedAt: b.opened_at.toISOString(),
      lastMeasure:
        b.m_at && b.m_ml !== null
          ? { at: b.m_at.toISOString(), measuredMl: b.m_ml, deltaMl: b.m_delta ?? 0 }
          : null,
    }));
    return {
      canHandle: role === 'manager' || role === 'head_manager',
      locations: locations.map((l) => ({
        id: l.id,
        name: l.counter_name ? `${l.counter_name} · ${l.name}` : l.name,
      })),
      products: products.map((p) => ({ id: p.id, name: p.name, volumeMl: p.volume_ml })),
      bottles,
    };
  });
}
