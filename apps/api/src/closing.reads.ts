// Planche Indigo 10 : clôture provisoire. Lecture de la dernière soirée non clôturée définitivement, même
// après la fin du service (la vue de service ne porte que la soirée en exploitation) : comptoirs, comptages
// de caisse (attendu, compté, écart), contrôles et exceptions. Lecture seule ; les écritures passent par
// night.end_service, shift.close et night.close_provisional (applyOperation).
import {
  decideFor,
  duplicatesIn,
  lateCashOf,
  roleAt,
  unqualifiedDueOf,
  withClub,
  heldCashOf,
  type HeldCash,
} from '@noctis/db';
import { purchasesOfNight } from './supply.reads.ts';
import { REGULARIZABLE_TYPES, type OperationType } from '@noctis/domain';
import type pg from 'pg';
import type { ClubContext } from './club.service.ts';
import { ApiError } from './errors.ts';

export interface ClosingView {
  night: { id: string; label: string; businessDate: string; status: string } | null;
  counters: {
    id: string;
    name: string;
    holderName: string | null;
    holderId: string | null;
    shiftId: string | null;
    open: boolean;
    count: {
      expectedFg: number;
      countedFg: number;
      varianceFg: number;
      /** L'écart de ce comptage reste à examiner (non arbitré). */
      toReview: boolean;
      by: string;
      at: string;
    } | null;
  }[];
  controls: {
    linesOpen: number;
    transfersInTransit: number;
    stockInTransit: number;
    paymentsToConfirm: number;
    variances: number;
    variancesFg: number;
    lateCash: number;
    lateCashFg: number;
  };
  /** D74 : écarts de la soirée et leur examen (contestation, recomptage, arbitrage). */
  variances: {
    id: string;
    kind: 'cash' | 'stock';
    amount: number;
    unit: 'FG' | 'unités';
    label: string;
    responsibleId: string | null;
    responsibleName: string | null;
    status: 'to_review' | 'explained';
    explanation: string | null;
    /** Recomptage possible : poste ouvert qui a reçu la caisse (seul son titulaire recompte). */
    recountHolderId: string | null;
    involved: string[];
    reviews: { action: string; note: string; by: string; at: string; recountFg: number | null }[];
    /** D75 : responsable du traitement (dernière affectation) et historique des affectations. */
    assigneeId: string | null;
    assigneeName: string | null;
    assignments: { to: string; by: string; at: string; note: string | null }[];
  }[];
  /**
   * Argent arrivé après comptage dans un tiroir clos : son ancien titulaire le remet. Après la définitive (D77),
   * aussi les espèces d'un encaissement régularisé détenues par un serveur (shiftId null) : dépôt au coffre seul.
   */
  late: {
    shiftId: string | null;
    counterName: string;
    holderId: string;
    holderName: string;
    amountFg: number;
    /** Caisse ouverte qui recevra l'argent (même comptoir d'abord), sinon null. */
    toShiftId: string | null;
    toCounterName: string | null;
  }[];
  /** D77 : coffre de l'établissement (dépôt des espèces tardives quand aucune caisse ne les reçoit). */
  safeId: string | null;
  /** Dépôts au coffre déclarés, à compter et confirmer par le gérant principal (jamais par l'émetteur). */
  safeDeposits: {
    transferId: string;
    declaredBy: string;
    declaredByName: string;
    amountFg: number;
  }[];
  /** Lignes encore ouvertes, par comptoir (en attente de décision, acceptées non remises). */
  lines: { counterId: string; pending: number; accepted: number }[];
  /** Lignes en attente à un comptoir sans caisse ouverte : refusées avec motif par qui consolide (D74). */
  orphanLines: { lineId: string; productName: string; counterName: string; qty: number }[];
  /** Saisies hors ligne en quarantaine pour la soirée : refus motivé et nommé. */
  quarantine: {
    operationId: string;
    type: string;
    authorName: string | null;
    occurredAt: string;
    reasonCode: string;
    /** Saisie légitime reçue après la clôture définitive : régularisable (rapport complémentaire, D76). */
    regularizable: boolean;
    /** Saisies déjà appliquées de même auteur et de même contenu : doublon possible à écarter ou confirmer. */
    possibleDuplicates: number;
  }[];
  /** Reste dû des factures (D83) : à encaisser ou à qualifier avant la définitive ; impayés déjà qualifiés, à suivre. */
  unpaid: {
    tabId: string;
    number: number;
    customerLabel: string | null;
    holderName: string;
    dueFg: number;
    qualifiedFg: number;
    /** Reste dû réel : 0 quand un impayé qualifié a été recouvré depuis (régularisation). */
    remainingFg: number;
    reason: string | null;
    /** D83 : auteurs réels du crédit et responsable(s) du recouvrement (distincts du titulaire). */
    creditAuthors: string[];
    recoveryNames: string[];
  }[];
  /** D101 : achats de la soirée (réceptions, factures, paiements fournisseurs), distincts des ventes et dépenses. */
  purchases: Awaited<ReturnType<typeof purchasesOfNight>>;
  /** Clôture définitive : blocages restants (aucun ne se lève sans action tracée). */
  blockers: Record<string, number>;
  caps: {
    endService: boolean;
    closeProvisional: boolean;
    closeFinal: boolean;
    arbitrate: boolean;
    /** Refus motivé des saisies arrivées après fermeture (gérant principal, s41). */
    consolidate: boolean;
    /** D77 : compter et confirmer un dépôt au coffre (s23). */
    collectSafe: boolean;
  };
}

const n = (v: string | number | null) => Number(v ?? 0);

export async function closingView(
  pool: pg.Pool,
  ctx: ClubContext,
  at: string,
  nightId?: string,
): Promise<ClosingView> {
  return withClub(pool, ctx.clubId, async (c) => {
    const clubId = ctx.clubId;
    const role = await roleAt(c, { clubId, memberId: ctx.memberId, at });
    // Le gérant consulte la clôture pour ses propres écarts (contestation, recomptage) ; aucune action globale.
    if (!['owner', 'partner', 'head_manager', 'manager'].includes(role ?? ''))
      throw new ApiError(403, 'RIGHT_DENIED', 'Réservé aux gérants et au patron');
    const night = (
      await c.query<{ id: string; label: string; business_date: string; status: string }>(
        `SELECT id, label, business_date::text, status FROM club.night
          WHERE club_id = $1
            -- D82 : soirée choisie dans la liste des interventions ; sinon la plus récente à clôturer.
            AND ($2::uuid IS NULL OR id = $2)
            AND ($2::uuid IS NOT NULL OR status <> 'closed_final'
                 -- Soirée verrouillée gardée à l'écran tant qu'une saisie arrivée après reste en quarantaine.
                 OR EXISTS (SELECT 1 FROM club.quarantine_item q
                              JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
                             WHERE q.club_id = night.club_id AND o.night_id = night.id AND q.status = 'open')
                 -- D77 : espèces régularisées encore détenues par un serveur, ou dépôt au coffre à confirmer.
                 OR EXISTS (SELECT 1 FROM club.money_transfer t
                             WHERE t.club_id = night.club_id AND t.night_id = night.id AND t.status = 'declared')
                 OR EXISTS (SELECT 1 FROM club.account_balance b
                              JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                             WHERE a.club_id = night.club_id AND a.night_id = night.id AND a.kind = 'waiter_cash'
                               AND b.balance > 0))
          ORDER BY opened_at DESC LIMIT 1`,
        [clubId, nightId ?? null],
      )
    ).rows[0];
    const empty = {
      linesOpen: 0,
      transfersInTransit: 0,
      stockInTransit: 0,
      paymentsToConfirm: 0,
      variances: 0,
      variancesFg: 0,
      lateCash: 0,
      lateCashFg: 0,
    };
    if (!night)
      return {
        night: null,
        counters: [],
        controls: empty,
        variances: [],
        late: [],
        lines: [],
        orphanLines: [],
        quarantine: [],
        unpaid: [],
        purchases: {
          receipts: 0,
          receivedFg: 0,
          pendingCost: 0,
          invoices: 0,
          invoicedFg: 0,
          payments: 0,
          paidFg: 0,
          withoutInvoice: 0,
        },
        safeId: null,
        safeDeposits: [],
        blockers: {},
        caps: {
          endService: false,
          closeProvisional: false,
          closeFinal: false,
          arbitrate: false,
          consolidate: false,
          collectSafe: false,
        },
      };
    // Dernier poste de chaque comptoir de la soirée et son dernier comptage (relève ou clôture).
    const rows = await c.query<{
      id: string;
      name: string;
      shift_id: string | null;
      holder_id: string | null;
      holder_name: string | null;
      closed: boolean | null;
      expected_fg: string | null;
      counted_fg: string | null;
      counted_by: string | null;
      counted_at: Date | null;
      to_review: boolean;
    }>(
      `SELECT ct.id, ct.name, s.id AS shift_id, s.holder_member_id AS holder_id, m.display_name AS holder_name,
              s.closed_at IS NOT NULL AS closed, cc.expected_fg, cc.counted_fg, cb.display_name AS counted_by,
              cc.counted_at,
              EXISTS (SELECT 1 FROM club.cash_variance v WHERE v.club_id = cc.club_id AND v.source = 'count'
                         AND v.source_id = cc.id AND v.status = 'to_review') AS to_review
         FROM club.counter ct
         LEFT JOIN LATERAL (SELECT * FROM club.shift x WHERE x.club_id = ct.club_id AND x.counter_id = ct.id
                              AND x.night_id = $2 ORDER BY x.opened_at DESC LIMIT 1) s ON true
         LEFT JOIN club.member m ON m.club_id = s.club_id AND m.id = s.holder_member_id
         LEFT JOIN club.cash_count cc ON cc.club_id = s.club_id AND cc.shift_id = s.id
         LEFT JOIN club.member cb ON cb.club_id = cc.club_id AND cb.id = cc.counted_by
        WHERE ct.club_id = $1 AND ct.active AND ct.kind = 'bar' ORDER BY ct.name`,
      [clubId, night.id],
    );
    const k = (
      await c.query<Record<keyof typeof empty, string>>(
        `SELECT
           (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status IN ('pending', 'accepted')) AS "linesOpen",
           (SELECT count(*) FROM club.money_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "transfersInTransit",
           (SELECT count(*) FROM club.stock_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'sent') AS "stockInTransit",
           (SELECT count(*) FROM club.payment WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "paymentsToConfirm",
           (SELECT count(*) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review')
             + (SELECT count(*) FROM club.stock_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review') AS variances,
           (SELECT coalesce(sum(amount_fg), 0) FROM club.cash_variance WHERE club_id = $1 AND night_id = $2 AND status = 'to_review') AS "variancesFg"`,
        [clubId, night.id],
      )
    ).rows[0];
    const scope = { clubId, memberId: ctx.memberId, at, nightId: night.id };
    const can = async (key: string) => (await decideFor(c, scope, key, {})).allowed;
    const lock = await can('s41.consolider_et_verrouiller_la_soiree');
    const collectSafe = await can('s23.collecter_les_especes_disponibles');
    // D77 : même calcul que le moteur (ordre de réception, sorties après clôture déduites).
    const lateCash = await lateCashOf(c, clubId, night.id);
    // Reste dû non qualifié (calcul du moteur) et impayés déjà qualifiés : un seul tableau, par facture.
    const due = await unqualifiedDueOf(c, clubId, night.id);
    const cases = (
      await c.query<{
        tab_id: string;
        s: number;
        reason: string;
        authors: string[] | null;
        recovery: string[] | null;
      }>(
        `SELECT u.tab_id, sum(u.amount_fg)::bigint AS s, string_agg(u.reason, ' · ' ORDER BY u.declared_at) AS reason,
                (SELECT array_agg(DISTINCT m.display_name) FROM club.unpaid_case x
                   CROSS JOIN LATERAL unnest(x.credit_author_ids) a(id)
                   JOIN club.member m ON m.club_id = x.club_id AND m.id = a.id
                  WHERE x.club_id = u.club_id AND x.tab_id = u.tab_id) AS authors,
                array_agg(DISTINCT r.display_name) FILTER (WHERE r.id IS NOT NULL) AS recovery
           FROM club.unpaid_case u
           LEFT JOIN club.member r ON r.club_id = u.club_id AND r.id = u.recovery_member_id
          WHERE u.club_id = $1 AND u.night_id = $2 GROUP BY u.club_id, u.tab_id`,
        [clubId, night.id],
      )
    ).rows;
    const tabIds = [...new Set([...due.map((d) => d.tabId), ...cases.map((k) => k.tab_id)])];
    const tabs = (
      await c.query<{ id: string; number: number; customer_label: string | null; holder: string }>(
        `SELECT t.id, t.number, t.customer_label, m.display_name AS holder
           FROM club.tab t JOIN club.member m ON m.club_id = t.club_id AND m.id = t.holder_member_id
          WHERE t.club_id = $1 AND t.id = ANY($2::uuid[]) ORDER BY t.number`,
        [clubId, tabIds],
      )
    ).rows;
    const unpaid = tabs.map((t) => {
      const k = cases.find((x) => x.tab_id === t.id);
      return {
        tabId: t.id,
        number: t.number,
        customerLabel: t.customer_label,
        holderName: t.holder,
        dueFg: due.find((d) => d.tabId === t.id)?.dueFg ?? 0,
        remainingFg: due.find((d) => d.tabId === t.id)?.remainingFg ?? 0,
        qualifiedFg: n(k?.s ?? 0),
        reason: k?.reason ?? null,
        creditAuthors: k?.authors ?? [],
        recoveryNames: k?.recovery ?? [],
      };
    });
    return {
      night: {
        id: night.id,
        label: night.label,
        businessDate: night.business_date,
        status: night.status,
      },
      counters: rows.rows.map((r) => ({
        id: r.id,
        name: r.name,
        holderName: r.holder_name,
        holderId: r.holder_id,
        shiftId: r.shift_id,
        open: r.shift_id !== null && r.closed === false,
        count:
          r.counted_fg === null || r.counted_at === null
            ? null
            : {
                expectedFg: n(r.expected_fg),
                countedFg: n(r.counted_fg),
                varianceFg: n(r.counted_fg) - n(r.expected_fg),
                toReview: r.to_review,
                by: r.counted_by ?? '',
                at: r.counted_at.toISOString(),
              },
      })),
      controls: {
        linesOpen: n(k?.linesOpen ?? 0),
        transfersInTransit: n(k?.transfersInTransit ?? 0),
        stockInTransit: n(k?.stockInTransit ?? 0),
        paymentsToConfirm: n(k?.paymentsToConfirm ?? 0),
        variances: n(k?.variances ?? 0),
        variancesFg: n(k?.variancesFg ?? 0),
        lateCash: lateCash.length,
        lateCashFg: lateCash.reduce((a, l) => a + l.amountFg, 0),
      },
      variances: (await variancesOf(c, clubId, night.id)).filter(
        (v) =>
          role !== 'manager' ||
          v.involved.includes(ctx.memberId) ||
          v.recountHolderId === ctx.memberId,
      ),
      late: await lateRows(
        c,
        clubId,
        night.id,
        night.status === 'closed_final' ? await heldCashOf(c, clubId, night.id) : lateCash,
      ),
      safeId:
        (
          await c.query<{ id: string }>(
            "SELECT id FROM club.money_account WHERE club_id = $1 AND kind = 'safe' AND active ORDER BY label LIMIT 1",
            [clubId],
          )
        ).rows[0]?.id ?? null,
      safeDeposits: (
        await c.query<{ id: string; declared_by: string; name: string; amount: number }>(
          `SELECT t.id, t.declared_by, m.display_name AS name, t.amount_declared_fg AS amount
             FROM club.money_transfer t JOIN club.member m ON m.club_id = t.club_id AND m.id = t.declared_by
            WHERE t.club_id = $1 AND t.night_id = $2 AND t.kind = 'safe_deposit' AND t.status = 'declared'
            ORDER BY t.declared_at`,
          [clubId, night.id],
        )
      ).rows.map((r) => ({
        transferId: r.id,
        declaredBy: r.declared_by,
        declaredByName: r.name,
        amountFg: r.amount,
      })),
      lines: (
        await c.query<{ counter_id: string; pending: string; accepted: string }>(
          `SELECT counter_id, count(*) FILTER (WHERE status = 'pending') AS pending,
                  count(*) FILTER (WHERE status = 'accepted') AS accepted
             FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status IN ('pending', 'accepted')
            GROUP BY counter_id`,
          [clubId, night.id],
        )
      ).rows.map((r) => ({
        counterId: r.counter_id,
        pending: n(r.pending),
        accepted: n(r.accepted),
      })),
      orphanLines: (
        await c.query<{ id: string; product: string; counter: string; qty: number }>(
          `SELECT l.id, p.name AS product, ct.name AS counter, l.qty - l.cancelled_qty AS qty
             FROM club.order_line l
             JOIN club.product p ON p.club_id = l.club_id AND p.id = l.product_id
             JOIN club.counter ct ON ct.club_id = l.club_id AND ct.id = l.counter_id
            WHERE l.club_id = $1 AND l.night_id = $2 AND l.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM club.shift s WHERE s.club_id = l.club_id AND s.night_id = l.night_id
                                AND s.counter_id = l.counter_id AND s.closed_at IS NULL)
            ORDER BY ct.name, p.name`,
          [clubId, night.id],
        )
      ).rows.map((r) => ({
        lineId: r.id,
        productName: r.product,
        counterName: r.counter,
        qty: n(r.qty),
      })),
      quarantine: await Promise.all(
        (
          await c.query<{
            id: string;
            type: string;
            author: string | null;
            occurred_at: Date;
            reason_code: string;
            member_id: string | null;
            payload: unknown;
          }>(
            `SELECT o.id, o.type, m.display_name AS author, o.occurred_at, q.reason_code, o.member_id, o.payload
             FROM club.quarantine_item q
             JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
             LEFT JOIN club.member m ON m.club_id = o.club_id AND m.id = o.member_id
            WHERE q.club_id = $1 AND o.night_id = $2 AND q.status = 'open'
            ORDER BY o.occurred_at`,
            [clubId, night.id],
          )
        ).rows.map(async (r) => ({
          operationId: r.id,
          type: r.type,
          authorName: r.author,
          occurredAt: r.occurred_at.toISOString(),
          reasonCode: r.reason_code,
          regularizable:
            r.reason_code === 'PERIOD_CLOSED' &&
            night.status === 'closed_final' &&
            r.member_id !== null &&
            REGULARIZABLE_TYPES.includes(r.type as OperationType),
          possibleDuplicates: r.member_id
            ? (
                await duplicatesIn(c, clubId, {
                  id: r.id,
                  type: r.type,
                  member_id: r.member_id,
                  night_id: night.id,
                  payload: r.payload,
                })
              ).length
            : 0,
        })),
      ),
      unpaid,
      purchases: await purchasesOfNight(c, clubId, night.id),
      blockers: Object.fromEntries(
        Object.entries(
          (
            await c.query<Record<string, string>>(
              `SELECT
                 (SELECT count(*) FROM club.shift WHERE club_id = $1 AND night_id = $2 AND closed_at IS NULL) AS "openShifts",
                 (SELECT count(*) FROM club.money_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "transfersInTransit",
                 (SELECT count(*) FROM club.stock_transfer WHERE club_id = $1 AND night_id = $2 AND status = 'sent') AS "stockInTransit",
                 (SELECT count(*) FROM club.payment WHERE club_id = $1 AND night_id = $2 AND status = 'declared') AS "paymentsToConfirm",
                 (SELECT count(*) FROM club.order_line WHERE club_id = $1 AND night_id = $2 AND status IN ('pending', 'accepted')) AS "linesOpen",
                 (SELECT count(*) FROM club.quarantine_item q JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
                   WHERE q.club_id = $1 AND o.night_id = $2 AND q.status = 'open') AS "quarantineOpen"`,
              [clubId, night.id],
            )
          ).rows[0] ?? {},
        )
          .map(([key, v]): [string, number] => [key, n(v)])
          .concat([
            ['unpaidTabs', unpaid.filter((u) => u.dueFg > 0).length] as [string, number],
            ['lateCash', lateCash.length] as [string, number],
          ]),
      ),
      caps: {
        endService: night.status === 'operating' && lock,
        closeProvisional:
          (night.status === 'service_ended' || night.status === 'closed_provisional') && lock,
        closeFinal: night.status === 'closed_provisional' && lock,
        arbitrate: lock || role === 'owner' || role === 'partner',
        consolidate: lock,
        collectSafe,
      },
    };
  });
}

async function variancesOf(c: pg.PoolClient, clubId: string, nightId: string) {
  const rows = await c.query<{
    id: string;
    kind: 'cash' | 'stock';
    amount: string;
    label: string;
    responsible_id: string | null;
    responsible_name: string | null;
    status: 'to_review' | 'explained';
    explanation: string | null;
    recount_holder: string | null;
    involved: string[] | null;
  }>(
    `SELECT v.id, 'cash' AS kind, v.amount_fg AS amount,
            CASE WHEN v.source = 'count' THEN 'Comptage de caisse · ' || coalesce(ct.name, '')
                 WHEN t.kind = 'shift_handover' THEN 'Relève · caisse recomptée par l’entrant'
                 ELSE 'Remise d’argent comptée' END AS label,
            v.responsible_member_id AS responsible_id, m.display_name AS responsible_name, v.status, v.explanation,
            CASE WHEN rs.closed_at IS NULL THEN rs.holder_member_id END AS recount_holder,
            array_remove(ARRAY[v.responsible_member_id, t.declared_by, t.received_by], NULL) AS involved
       FROM club.cash_variance v
       LEFT JOIN club.member m ON m.club_id = v.club_id AND m.id = v.responsible_member_id
       LEFT JOIN club.money_transfer t ON t.club_id = v.club_id AND v.source = 'transfer' AND t.id = v.source_id
       LEFT JOIN club.ledger_account ta ON ta.club_id = t.club_id AND ta.id = t.to_account_id
       LEFT JOIN club.shift rs ON rs.club_id = ta.club_id AND rs.id = ta.shift_id
       LEFT JOIN club.cash_count cc ON cc.club_id = v.club_id AND v.source = 'count' AND cc.id = v.source_id
       LEFT JOIN club.shift cs ON cs.club_id = cc.club_id AND cs.id = cc.shift_id
       LEFT JOIN club.counter ct ON ct.club_id = cs.club_id AND ct.id = cs.counter_id
      WHERE v.club_id = $1 AND v.night_id = $2
     UNION ALL
     SELECT v.id, 'stock', v.qty, 'Stock · ' || p.name || ' · ' || l.name, NULL, NULL, v.status, v.explanation, NULL, NULL
       FROM club.stock_variance v
       JOIN club.product p ON p.club_id = v.club_id AND p.id = v.product_id
       JOIN club.stock_location l ON l.club_id = v.club_id AND l.id = v.location_id
      WHERE v.club_id = $1 AND v.night_id = $2
      ORDER BY 1`,
    [clubId, nightId],
  );
  const reviews = await c.query<{
    variance_id: string;
    action: string;
    note: string;
    by: string;
    at: Date;
    recount_fg: string | null;
  }>(
    `SELECT r.variance_id, r.action, r.note, m.display_name AS by, r.reviewed_at AS at, r.recount_fg
       FROM club.variance_review r JOIN club.member m ON m.club_id = r.club_id AND m.id = r.reviewed_by
      WHERE r.club_id = $1 AND r.variance_id = ANY($2::uuid[]) ORDER BY r.reviewed_at, r.id`,
    [clubId, rows.rows.map((r) => r.id)],
  );
  const assigns = await c.query<{
    variance_id: string;
    to_id: string;
    to_name: string;
    by_name: string;
    at: Date;
    note: string | null;
  }>(
    `SELECT a.variance_id, a.assignee_member_id AS to_id, t.display_name AS to_name, b.display_name AS by_name,
            a.assigned_at AS at, a.note
       FROM club.variance_assignment a
       JOIN club.member t ON t.club_id = a.club_id AND t.id = a.assignee_member_id
       JOIN club.member b ON b.club_id = a.club_id AND b.id = a.assigned_by
      WHERE a.club_id = $1 AND a.variance_id = ANY($2::uuid[]) ORDER BY a.created_at, a.id`,
    [clubId, rows.rows.map((r) => r.id)],
  );
  return rows.rows.map((r) => {
    const mine = assigns.rows.filter((x) => x.variance_id === r.id);
    const last = mine.at(-1);
    return {
      assigneeId: last?.to_id ?? null,
      assigneeName: last?.to_name ?? null,
      assignments: mine.map((x) => ({
        to: x.to_name,
        by: x.by_name,
        at: x.at.toISOString(),
        note: x.note,
      })),
      id: r.id,
      kind: r.kind,
      amount: n(r.amount),
      unit: r.kind === 'cash' ? ('FG' as const) : ('unités' as const),
      label: r.label,
      responsibleId: r.responsible_id,
      responsibleName: r.responsible_name,
      status: r.status,
      explanation: r.explanation,
      recountHolderId: r.recount_holder,
      involved: r.involved ?? [],
      reviews: reviews.rows
        .filter((x) => x.variance_id === r.id)
        .map((x) => ({
          action: x.action,
          note: x.note,
          by: x.by,
          at: x.at.toISOString(),
          recountFg: x.recount_fg === null ? null : n(x.recount_fg),
        })),
    };
  });
}

/** Argent tardif par tiroir clos, avec la caisse ouverte qui peut le recevoir (même comptoir d'abord). */
async function lateRows(c: pg.PoolClient, clubId: string, nightId: string, late: HeldCash[]) {
  if (late.length === 0) return [];
  const waiters = late.filter((l) => l.shiftId === null);
  const names = new Map(
    (
      await c.query<{ id: string; name: string }>(
        'SELECT id, display_name AS name FROM club.member WHERE club_id = $1 AND id = ANY($2::uuid[])',
        [clubId, waiters.map((w) => w.holderId)],
      )
    ).rows.map((m) => [m.id, m.name]),
  );
  const held = waiters.map((w) => ({
    shiftId: null,
    counterName: 'Encaissement régularisé',
    holderId: w.holderId,
    holderName: names.get(w.holderId) ?? '',
    amountFg: w.amountFg,
    toShiftId: null,
    toCounterName: null,
  }));
  const r = await c.query<{
    shift_id: string;
    counter_name: string;
    holder_name: string;
    to_shift: string | null;
    to_counter: string | null;
  }>(
    `SELECT s.id AS shift_id, ct.name AS counter_name, m.display_name AS holder_name, o.id AS to_shift, oc.name AS to_counter
       FROM club.shift s
       JOIN club.counter ct ON ct.club_id = s.club_id AND ct.id = s.counter_id
       JOIN club.member m ON m.club_id = s.club_id AND m.id = s.holder_member_id
       LEFT JOIN LATERAL (
            SELECT x.id, x.counter_id FROM club.shift x
             WHERE x.club_id = s.club_id AND x.night_id = s.night_id AND x.closed_at IS NULL
             ORDER BY (x.counter_id = s.counter_id) DESC, x.opened_at LIMIT 1) o ON true
       LEFT JOIN club.counter oc ON oc.club_id = s.club_id AND oc.id = o.counter_id
      WHERE s.club_id = $1 AND s.night_id = $2 AND s.id = ANY($3::uuid[]) ORDER BY ct.name`,
    [clubId, nightId, late.map((l) => l.shiftId)],
  );
  return [
    ...held,
    ...r.rows.map((x) => {
      const l = late.find((y) => y.shiftId === x.shift_id);
      return {
        shiftId: x.shift_id,
        counterName: x.counter_name,
        holderId: l?.holderId ?? '',
        holderName: x.holder_name,
        amountFg: l?.amountFg ?? 0,
        toShiftId: x.to_shift,
        toCounterName: x.to_counter,
      };
    }),
  ];
}
