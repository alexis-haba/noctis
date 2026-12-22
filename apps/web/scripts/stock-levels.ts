// Isolation des démonstrations : chaque scénario fixe lui-même le stock DISPONIBLE dont il a besoin, à un
// niveau exact, quel que soit l'historique de la base de développement (vitrine rejouée, autres scénarios).
// Rien n'est supprimé : un manque se complète par une entrée (stock.receive, S57) ; un surplus se corrige par
// un inventaire ponctuel tracé (stock.count, S59 ; écart enregistré au registre). Le stock réservé par des
// commandes acceptées reste réservé : le comptage l'inclut.
import type { createPool } from '@noctis/db';
import { Device, newId, type ApplyResult } from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';

type Pool = ReturnType<typeof createPool>;

export interface Level {
  productId: string;
  qty: number;
  unitCostFg: number;
}

/** Disponible et réservé d'un produit sur un emplacement (lecture directe du registre). */
export async function stockOf(admin: Pool, clubId: string, locationId: string, productId: string) {
  const r = await admin.query<{ kind: string; s: string }>(
    `SELECT a.kind, coalesce(sum(b.balance), 0)::bigint AS s FROM club.ledger_account a
       JOIN club.ledger_balance b ON b.club_id = a.club_id AND b.account_id = a.id
      WHERE a.club_id = $1 AND a.location_id = $2 AND a.product_id = $3
        AND a.kind IN ('stock_free', 'stock_reserved')
      GROUP BY a.kind`,
    [clubId, locationId, productId],
  );
  const of = (k: string) => Number(r.rows.find((x) => x.kind === k)?.s ?? 0);
  return { free: of('stock_free'), reserved: of('stock_reserved') };
}

/**
 * Fixe le disponible de chaque produit au niveau demandé, par le gérant affecté à l'emplacement.
 * `apply` applique une opération et lève une erreur si elle est refusée.
 */
export async function setStockLevels(
  admin: Pool,
  apply: (op: OperationEnvelope) => Promise<ApplyResult>,
  clubId: string,
  locationId: string,
  holder: string,
  levels: Level[],
): Promise<void> {
  const receive: { productId: string; qty: number; unitCostFg: number }[] = [];
  const count: { productId: string; countedQty: number }[] = [];
  for (const l of levels) {
    const s = await stockOf(admin, clubId, locationId, l.productId);
    if (s.free < l.qty)
      receive.push({ productId: l.productId, qty: l.qty - s.free, unitCostFg: l.unitCostFg });
    else if (s.free > l.qty) count.push({ productId: l.productId, countedQty: l.qty + s.reserved });
  }
  const device = new Device(clubId, holder);
  if (receive.length)
    await apply(device.op('stock.receive', { receiptId: newId(), locationId, lines: receive }));
  if (count.length)
    await apply(
      device.op('stock.count', { countId: newId(), locationId, kind: 'spot', lines: count }),
    );
}
