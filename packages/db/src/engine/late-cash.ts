// D74/D77 : argent arrivé dans un tiroir après sa clôture (comptage ou relève). Il reste au nom de l'ancien titulaire
// tant qu'il n'est ni remis à une caisse ouverte ni déposé au coffre ; il bloque la clôture définitive (D77).
// Calcul en ordre de réception (heure serveur), jamais en heure d'appareil : une saisie capturée avant la clôture mais
// reçue après est tardive. Une sortie après la clôture (remise, dépôt au coffre) réduit d'abord la part tardive.
import type pg from 'pg';

export interface LateCash {
  shiftId: string;
  counterId: string;
  holderId: string;
  amountFg: number;
}

export async function lateCashOf(
  c: Pick<pg.PoolClient, 'query'>,
  clubId: string,
  nightId: string,
): Promise<LateCash[]> {
  const r = await c.query<{ shift_id: string; counter_id: string; holder: string; late: number }>(
    `WITH closing AS (
       -- Opération qui a clos le tiroir : comptage de clôture, ou relève (le tiroir part alors en transit).
       SELECT s.id AS shift_id, s.counter_id, s.holder_member_id AS holder, o.id AS op_id, o.received_at
         FROM club.shift s
         JOIN LATERAL (
           SELECT x.operation_id FROM (
             SELECT cc.operation_id, 1 AS k FROM club.cash_count cc WHERE cc.club_id = s.club_id AND cc.shift_id = s.id
             UNION ALL
             SELECT h.operation_id, 2 FROM club.shift_handover h WHERE h.club_id = s.club_id AND h.from_shift_id = s.id
           ) x ORDER BY x.k DESC LIMIT 1) last ON true
         JOIN club.operation o ON o.club_id = s.club_id AND o.id = last.operation_id
        WHERE s.club_id = $1 AND s.night_id = $2 AND s.closed_at IS NOT NULL)
     SELECT cl.shift_id, cl.counter_id, cl.holder,
            greatest(0, coalesce(sum(e.amount), 0))::bigint AS late
       FROM closing cl
       JOIN club.ledger_account a ON a.club_id = $1 AND a.shift_id = cl.shift_id AND a.kind = 'drawer'
       LEFT JOIN club.ledger_entry e ON e.club_id = a.club_id AND e.account_id = a.id
       LEFT JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
      WHERE e.id IS NULL
         OR (t.recorded_at >= cl.received_at
             AND t.operation_id IS DISTINCT FROM cl.op_id
             -- Recomptage (D74) : corrige le comptage, ce n'est pas de l'argent arrivé.
             AND t.kind NOT IN ('cash_count_variance', 'variance_recount'))
      GROUP BY cl.shift_id, cl.counter_id, cl.holder
     HAVING greatest(0, coalesce(sum(e.amount), 0)) > 0`,
    [clubId, nightId],
  );
  return r.rows.map((x) => ({
    shiftId: x.shift_id,
    counterId: x.counter_id,
    holderId: x.holder,
    amountFg: x.late,
  }));
}

export interface HeldCash {
  /** Serveur qui détient les espèces, ou ancien titulaire du tiroir déjà compté. */
  holderId: string;
  shiftId: string | null;
  amountFg: number;
}

/**
 * D77 après la définitive : espèces encore détenues hors caisse ouverte et hors coffre (régularisation D76 d'un
 * encaissement reçu en retard). Chacune reste « à déposer au coffre » au nom de son détenteur, jamais effacée.
 */
export async function heldCashOf(
  c: Pick<pg.PoolClient, 'query'>,
  clubId: string,
  nightId: string,
): Promise<HeldCash[]> {
  const waiters = await c.query<{ member_id: string; fg: number }>(
    `SELECT a.member_id, coalesce(sum(e.amount), 0)::bigint AS fg
       FROM club.ledger_account a JOIN club.ledger_entry e ON e.club_id = a.club_id AND e.account_id = a.id
      WHERE a.club_id = $1 AND a.night_id = $2 AND a.kind = 'waiter_cash'
      GROUP BY a.member_id HAVING sum(e.amount) > 0`,
    [clubId, nightId],
  );
  return [
    ...waiters.rows.map((w) => ({ holderId: w.member_id, shiftId: null, amountFg: w.fg })),
    ...(await lateCashOf(c, clubId, nightId)).map((l) => ({
      holderId: l.holderId,
      shiftId: l.shiftId,
      amountFg: l.amountFg,
    })),
  ];
}
