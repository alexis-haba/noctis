// Registre en partie double (ADR 0006) : comptes résolus par (type, dimensions, produit),
// écritures équilibrées, verrous consultatifs pris dans l'ordre des identifiants (pas d'interblocage).
import { cost, fg } from '@noctis/domain';
import type { Client } from '../pool.ts';
import { fail } from './errors.ts';

export type AccountKind =
  | 'drawer'
  | 'safe'
  | 'mobile'
  | 'bank'
  | 'waiter_cash'
  | 'transit'
  | 'tab_receivable'
  | 'customer_credit'
  | 'change_due'
  | 'cash_variance'
  | 'sales'
  | 'offered'
  | 'expenses'
  | 'external'
  | 'stock_free'
  | 'stock_reserved'
  | 'stock_transit'
  | 'stock_quarantine'
  | 'stock_out'
  | 'stock_loss'
  | 'stock_unexplained'
  | 'open_bottle'
  | 'stock_external'
  | 'bottle_conversion'
  | 'supplier_payable'
  | 'purchases'
  | 'owner_funds';

const NON_NEGATIVE = new Set<AccountKind>([
  'drawer',
  'safe',
  'mobile',
  'bank',
  'waiter_cash',
  'transit',
  'stock_free',
  'stock_reserved',
  'stock_transit',
  'stock_quarantine',
  'open_bottle',
]);

export interface Dims {
  shift?: string | undefined;
  member?: string | undefined;
  location?: string | undefined;
  money?: string | undefined;
  night?: string | undefined;
  counter?: string | undefined;
  ref?: string | undefined;
}

export interface Entry {
  account: string;
  amount: number;
  valueFg?: number;
}

export class Ledger {
  private readonly cache = new Map<string, string>();
  private readonly locked = new Set<string>();
  private readonly c: Client;
  private readonly clubId: string;
  constructor(c: Client, clubId: string) {
    this.c = c;
    this.clubId = clubId;
  }

  /** Résout (ou crée) un compte. Les dimensions forment une clé canonique stable. */
  async account(
    kind: AccountKind,
    dims: Dims,
    productId?: string,
    /** 3.4 : comptes de produit en ml (bouteilles entamées, doses), distincts des comptes en unités. */
    measure: 'unit' | 'ml' = 'unit',
  ): Promise<string> {
    const base = Object.entries(dims)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(';');
    const dimKey = measure === 'ml' ? (base ? `${base};unit=ml` : 'unit=ml') : base;
    const key = `${kind}|${dimKey}|${productId ?? ''}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const unit = productId === undefined ? 'FG' : measure;
    const r = await this.c.query<{ id: string }>(
      `WITH ins AS (
         INSERT INTO club.ledger_account (club_id, kind, unit, product_id, dim_key, non_negative,
           shift_id, member_id, location_id, money_account_id, night_id, counter_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (club_id, kind, dim_key, product_id) DO NOTHING RETURNING id)
       SELECT id FROM ins
       UNION ALL
       SELECT id FROM club.ledger_account
        WHERE club_id = $1 AND kind = $2 AND dim_key = $5 AND product_id IS NOT DISTINCT FROM $4
       LIMIT 1`,
      [
        this.clubId,
        kind,
        unit,
        productId ?? null,
        dimKey,
        NON_NEGATIVE.has(kind),
        dims.shift ?? null,
        dims.member ?? null,
        dims.location ?? null,
        dims.money ?? null,
        dims.night ?? null,
        dims.counter ?? null,
      ],
    );
    let id = r.rows[0]?.id;
    if (!id) {
      // Course : un autre appareil a créé le compte entre-temps (la contrainte unique tranche).
      const again = await this.c.query<{ id: string }>(
        `SELECT id FROM club.ledger_account WHERE club_id = $1 AND kind = $2 AND dim_key = $3
           AND product_id IS NOT DISTINCT FROM $4`,
        [this.clubId, kind, dimKey, productId ?? null],
      );
      id = again.rows[0]?.id;
    }
    if (!id) throw new Error('Compte introuvable après création');
    this.cache.set(key, id);
    return id;
  }

  /** Verrouille des comptes pour la transaction, toujours dans l'ordre de leur identifiant. */
  async lock(...accounts: string[]): Promise<void> {
    const todo = [...new Set(accounts)].filter((a) => !this.locked.has(a)).sort();
    for (const a of todo) {
      await this.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7428))', [a]);
      this.locked.add(a);
    }
  }

  async balance(account: string): Promise<{ qty: number; valueFg: number }> {
    const r = await this.c.query<{ balance: number; value_fg: number }>(
      'SELECT balance, value_fg FROM club.account_balance WHERE club_id = $1 AND account_id = $2',
      [this.clubId, account],
    );
    return { qty: r.rows[0]?.balance ?? 0, valueFg: r.rows[0]?.value_fg ?? 0 };
  }

  /** Écrit une transaction équilibrée (vérifiée aussi par la base au COMMIT). */
  async post(
    kind: string,
    meta: {
      nightId?: string | null;
      occurredAt: string;
      operationId?: string;
      source?: [string, string];
      memo?: string;
      reverses?: string;
    },
    entries: Entry[],
  ): Promise<string> {
    const nonZero = entries.filter((e) => e.amount !== 0);
    if (nonZero.length === 0) fail('VALIDATION', 'Transaction vide');
    const tx = await this.c.query<{ id: string }>(
      `INSERT INTO club.ledger_tx (club_id, night_id, kind, occurred_at, reverses_tx_id, source_table, source_id, operation_id, memo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        this.clubId,
        meta.nightId ?? null,
        kind,
        meta.occurredAt,
        meta.reverses ?? null,
        meta.source?.[0] ?? null,
        meta.source?.[1] ?? null,
        meta.operationId ?? null,
        meta.memo ?? null,
      ],
    );
    const txId = tx.rows[0]?.id;
    if (!txId) throw new Error('Transaction non créée');
    await this.c.query(
      `INSERT INTO club.ledger_entry (club_id, tx_id, account_id, amount, value_fg)
       SELECT $1, $2, a, m, v FROM unnest($3::uuid[], $4::bigint[], $5::bigint[]) AS t(a, m, v)`,
      [
        this.clubId,
        txId,
        nonZero.map((e) => e.account),
        nonZero.map((e) => e.amount),
        nonZero.map((e) => e.valueFg ?? null),
      ],
    );
    return txId;
  }

  /**
   * Déplace une quantité de stock d'un compte à un autre en emportant sa valeur au coût moyen exact
   * (D17 : la dernière unité emporte le reste ; aucun franc perdu).
   */
  async moveStock(
    from: string,
    to: string,
    qty: number,
  ): Promise<{ entries: Entry[]; valueFg: number }> {
    await this.lock(from, to);
    const b = await this.balance(from);
    const state = { qty: b.qty, valueFg: fg(b.valueFg) };
    let valueFg = 0;
    if (b.qty > 0) valueFg = cost.exit(state, Math.min(qty, b.qty)).costFg;
    return {
      valueFg,
      entries: [
        { account: from, amount: -qty, valueFg: -valueFg },
        { account: to, amount: qty, valueFg },
      ],
    };
  }
}
