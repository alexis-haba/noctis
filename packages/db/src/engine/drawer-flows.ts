// Lot 3 · 3.1 (C2, FIN-02) : décomposition d'une caisse par nature, lue dans le registre. L'attendu est calculé
// par le domaine (drawerReport) ; il doit égaler le solde du registre avant comptage (recoupement indépendant).
import type { DrawerFlow, DrawerFlowKind } from '@noctis/domain';
import { fg } from '@noctis/domain';
import type pg from 'pg';

export interface DrawerLedger {
  flows: DrawerFlow[];
  /** Ajustements de comptage (écarts constatés, recomptages) : compté = attendu + ajustements. */
  countAdjustFg: number;
  balanceFg: number;
}

function kindOf(
  tx: string,
  transfer: string | null,
  amount: number,
  recovery: boolean,
): DrawerFlowKind {
  const inflow = amount > 0;
  switch (tx) {
    case 'payment':
      return inflow ? (recovery ? 'credit_recovery' : 'cash_sale') : 'correction_out';
    case 'money_transfer_declare':
      if (inflow) return 'correction_in';
      if (transfer === 'safe_deposit') return 'safe_deposit';
      if (transfer === 'float_return') return 'float_return';
      return 'handover_out';
    case 'money_transfer_receive':
      if (!inflow) return 'correction_out';
      if (transfer === 'float') return 'float';
      if (transfer === 'float_refill') return 'float_refill';
      return 'handover_in';
    case 'cancellation':
    case 'refund_payout':
      return inflow ? 'correction_in' : 'refund';
    case 'expense':
      return inflow ? 'correction_in' : 'expense';
    case 'advance':
      return inflow ? 'correction_in' : 'advance';
    case 'withdrawal':
      return inflow ? 'correction_in' : 'withdrawal';
    case 'tip_payout':
      return inflow ? 'correction_in' : 'tip_paid';
    default:
      return inflow ? 'correction_in' : 'correction_out';
  }
}

export async function drawerLedgerOf(
  c: Pick<pg.PoolClient, 'query'>,
  clubId: string,
  shiftId: string,
): Promise<DrawerLedger> {
  const r = await c.query<{
    kind: string;
    transfer: string | null;
    amount: number;
    recovery: boolean;
  }>(
    `SELECT t.kind, mt.kind AS transfer, e.amount,
            false AS recovery -- recouvrements de créances : étape 3.10 (D86)
       FROM club.ledger_account a
       JOIN club.ledger_entry e ON e.club_id = a.club_id AND e.account_id = a.id
       JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
       LEFT JOIN club.money_transfer mt ON mt.club_id = t.club_id AND t.source_table = 'money_transfer' AND mt.id = t.source_id
      WHERE a.club_id = $1 AND a.kind = 'drawer' AND a.shift_id = $2
      ORDER BY t.recorded_at, e.id`,
    [clubId, shiftId],
  );
  const flows: DrawerFlow[] = [];
  let adjust = 0;
  let balance = 0;
  for (const x of r.rows) {
    balance += x.amount;
    if (x.kind === 'cash_count_variance' || x.kind === 'variance_recount') {
      adjust += x.amount;
      continue;
    }
    // Remises d'argent et dépôts : chaque flux en valeur absolue, sa nature porte le sens.
    flows.push({
      kind: kindOf(x.kind, x.transfer, x.amount, x.recovery),
      amountFg: fg(Math.abs(x.amount)),
    });
  }
  return { flows, countAdjustFg: adjust, balanceFg: balance };
}
