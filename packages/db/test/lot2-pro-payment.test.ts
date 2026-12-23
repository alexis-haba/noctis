// Finalisation du Lot 2 : encaissement global multi-comptoirs (S63, formule Pro, « Sur accord »).
// Ce qui existe : avec l'accord nommé du patron, le titulaire d'un comptoir encaisse une facture qui porte des
// lignes d'autres comptoirs ; l'argent entre dans SA caisse, chaque ligne est soldée une seule fois. Le
// reversement entre deux caisses ouvertes n'existe pas encore (Lot 7.1) : le reversement possible passe par le
// serveur (il reçoit la part d'un autre comptoir et la remet en deux temps) ou par l'ancien tiroir déjà compté.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
  balanceOf,
  fx,
  newId,
  ok,
  openNight,
  pools,
  product,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.horizon;
const eau = product(club, 'eau');
const [bar1, bar2, bar3] = [club.counters[0]!, club.counters[1]!, club.counters[2]!];
const waiter = new Device(club.id, club.waiters[7]!);
const owner = new Device(club.id, club.owner);
let n: Night;
let bar1Dev: Device;
let bar2Dev: Device;

/** Une facture avec une ligne au Bar 1 et une au Bar 2, toutes deux remises. */
async function twoCounterTab(tableIndex: number, other = bar2) {
  const tabId = newId();
  const lines: string[] = [];
  for (const [i, ct] of [bar1, other].entries()) {
    const lineId = newId();
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: ct.id,
        tab:
          i === 0
            ? { tabId, isNew: true, tableId: club.tables[tableIndex]!.id }
            : { tabId, isNew: false },
        lines: [{ lineId, saleFormatId: eau.formatId, qty: 1 }],
      }),
    );
    await acceptAndDeliver(app, n, ct.id, lineId, 1);
    lines.push(lineId);
  }
  return { tabId, a: lines[0]!, b: lines[1]! };
}
const pay = (d: Device, tabId: string, lineIds: string[], paymentId = newId()) =>
  d.op('payment.record', {
    paymentId,
    tabId,
    method: 'cash',
    amountFg: eau.priceFg * lineIds.length,
    allocations: lineIds.map((lineId) => ({ lineId, amountFg: eau.priceFg })),
  });
const drawer = (ct: { id: string }) =>
  balanceOf(admin, club.id, 'drawer', { shift_id: n.shifts.get(ct.id)! });

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Pro · encaissement global');
  bar1Dev = n.managerDevices.get(bar1.id)!;
  bar2Dev = n.managerDevices.get(bar2.id)!;
  for (const ct of [bar1, bar2, bar3])
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: ct.shelfId,
        lines: [{ productId: eau.id, qty: 30, unitCostFg: eau.unitCostFg }],
      }),
    );
});
afterAll(close);

describe('S63 · encaissement global multi-comptoirs (Pro)', () => {
  it('sans accord nommé : refusé, même en Pro', async () => {
    const t = await twoCounterTab(10);
    const r = await apply(app, pay(bar1Dev, t.tabId, [t.a, t.b]));
    expect(r.errorCode).toBe('RIGHT_DENIED');
    expect(r.result['key']).toBe('s63.encaisser_pour_plusieurs_comptoirs');
  });

  it('avec accord : une seule caisse reçoit le total, chaque ligne soldée une fois ; renvoi idempotent', async () => {
    await ok(
      app,
      owner.op('permission.adjust', {
        adjustmentId: newId(),
        memberId: bar1.holder,
        permissionKey: 's63.encaisser_pour_plusieurs_comptoirs',
        effect: 'grant',
        validFrom: new Date(Date.now() - 1000).toISOString(),
        validTo: new Date(Date.now() + 6 * 3600_000).toISOString(),
        reason: 'Encaissement groupé des tables VIP',
      }),
    );
    const t = await twoCounterTab(11);
    const [d1, d2] = [await drawer(bar1), await drawer(bar2)];
    const env = pay(bar1Dev, t.tabId, [t.a, t.b]);
    await ok(app, env);
    expect(await drawer(bar1)).toBe(d1 + 2 * eau.priceFg);
    expect(await drawer(bar2)).toBe(d2);
    // Même saisie renvoyée (réseau) : même résultat, aucun second encaissement.
    const again = await apply(app, env);
    expect(again.status).toBe('applied');
    expect(await drawer(bar1)).toBe(d1 + 2 * eau.priceFg);
    // Second paiement des mêmes lignes (autre saisie, autre comptoir) : refusé.
    const dup = await apply(app, pay(bar2Dev, t.tabId, [t.b]));
    expect(dup.status).toBe('rejected');
    const dup2 = await apply(app, pay(bar1Dev, t.tabId, [t.a, t.b]));
    expect(dup2.status).toBe('rejected');
    const paid = await sql<{ s: number }>(
      admin,
      `SELECT coalesce(sum(a.amount_fg), 0)::bigint AS s FROM club.payment_allocation a
        WHERE a.club_id = $1 AND a.line_id = ANY($2)`,
      [club.id, [t.a, t.b]],
    );
    expect(paid[0]?.s).toBe(2 * eau.priceFg);
  });

  it('deux comptoirs encaissent la même ligne en même temps : un seul paiement passe', async () => {
    const t = await twoCounterTab(12);
    const results = await Promise.all([
      apply(app, pay(bar1Dev, t.tabId, [t.b])),
      apply(app, pay(bar2Dev, t.tabId, [t.b])),
    ]);
    expect(results.filter((r) => r.status === 'applied')).toHaveLength(1);
  });

  it('annulation : une ligne refusée ne s’encaisse pas ; le reste de la facture, si', async () => {
    const tabId = newId();
    const a = newId();
    const b = newId();
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: bar1.id,
        tab: { tabId, isNew: true, tableId: club.tables[13]!.id },
        lines: [{ lineId: a, saleFormatId: eau.formatId, qty: 1 }],
      }),
    );
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: bar2.id,
        tab: { tabId, isNew: false },
        lines: [{ lineId: b, saleFormatId: eau.formatId, qty: 1 }],
      }),
    );
    await acceptAndDeliver(app, n, bar1.id, a, 1);
    await ok(
      app,
      bar2Dev.op('line.decide', {
        decisions: [{ lineId: b, accept: false, reason: 'Rupture au Bar 2' }],
      }),
    );
    expect((await apply(app, pay(bar1Dev, tabId, [a, b]))).status).toBe('rejected');
    await ok(app, pay(bar1Dev, tabId, [a]));
  });

  it('reversement : par le serveur en deux temps ; jamais d’une caisse ouverte à une autre (Lot 7.1)', async () => {
    const t = await twoCounterTab(14);
    // Le comptoir 1 encaisse sa part ; le serveur reçoit celle du Bar 2 et la remet à sa caisse.
    await ok(app, pay(bar1Dev, t.tabId, [t.a]));
    await ok(app, pay(waiter, t.tabId, [t.b]));
    const d2 = await drawer(bar2);
    const transferId = newId();
    await ok(
      app,
      waiter.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId: n.nightId,
        toShiftId: n.shifts.get(bar2.id)!,
        amountFg: eau.priceFg,
      }),
    );
    expect(await drawer(bar2)).toBe(d2);
    await ok(
      app,
      bar2Dev.op('money.transfer.confirm', { transferId, amountReceivedFg: eau.priceFg }),
    );
    expect(await drawer(bar2)).toBe(d2 + eau.priceFg);
    // De caisse ouverte à caisse ouverte : refusé (le tiroir se compte à la clôture).
    const direct = await apply(
      app,
      bar1Dev.op('money.transfer.declare', {
        transferId: newId(),
        kind: 'cash_handover',
        nightId: n.nightId,
        fromShiftId: n.shifts.get(bar1.id)!,
        toShiftId: n.shifts.get(bar2.id)!,
        amountFg: eau.priceFg,
      }),
    );
    expect(direct.errorCode).toBe('VALIDATION');
  });

  let refundCase: { tabId: string; b: string; paymentId: string } | null = null;
  it('remboursement d’une ligne encaissée ailleurs : refusé sans les fonds, jamais en négatif', async () => {
    const t = await twoCounterTab(15, bar3);
    const paymentId = newId();
    await ok(app, pay(bar1Dev, t.tabId, [t.a, t.b], paymentId));
    expect(await drawer(bar3)).toBe(0);
    const r = await apply(
      app,
      n.managerDevices.get(bar3.id)!.op('line.cancel', {
        cancellationId: newId(),
        lineId: t.b,
        qty: 1,
        reason: 'Bouteille refusée par le client',
        outcome: 'returned',
        refunds: [{ paymentId, amountFg: eau.priceFg }],
      }),
    );
    // Les espèces sont dans la caisse du Bar 1 : celle du Bar 3 ne descend jamais sous zéro.
    expect(r.status).toBe('rejected');
    expect(r.errorCode).toBe('FUNDS_INSUFFICIENT');
    expect(r.result['collectedAt']).toBe(bar1.name);
    expect(await drawer(bar3)).toBe(0);
    refundCase = { tabId: t.tabId, b: t.b, paymentId };
  });

  it('remboursement direct par la caisse qui a encaissé, sans attendre sa fermeture', async () => {
    const t = await twoCounterTab(16, bar3);
    const paymentId = newId();
    await ok(app, pay(bar1Dev, t.tabId, [t.a, t.b], paymentId));
    const before = await drawer(bar1);
    const bar3Dev = n.managerDevices.get(bar3.id)!;
    const refundDueId = newId();
    // Annulation et retour décidés au Bar 3 ; la somme devient due au client, à verser par le Bar 1.
    await ok(
      app,
      bar3Dev.op('line.cancel', {
        cancellationId: newId(),
        lineId: t.b,
        qty: 1,
        reason: 'Bouteille refusée par le client',
        outcome: 'returned',
        refunds: [{ paymentId, amountFg: eau.priceFg, refundDueId }],
      }),
    );
    expect(await drawer(bar1)).toBe(before);
    expect(await drawer(bar3)).toBe(0);
    // Tant que la somme n'est pas versée, la caisse du Bar 1 ne ferme pas : rien n'est oublié.
    const blocked = await apply(
      app,
      bar1Dev.op('shift.close', {
        shiftId: n.shifts.get(bar1.id)!,
        cashCountId: newId(),
        countedCashFg: before,
      }),
    );
    expect(blocked.status).toBe('rejected');
    expect(String(blocked.result['message'])).toContain('à verser au client');
    // Seul le titulaire de la caisse qui a encaissé verse : pas le gérant du Bar 3.
    const denied = await apply(app, bar3Dev.op('refund.pay', { payoutId: newId(), refundDueId }));
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(app, bar1Dev.op('refund.pay', { payoutId: newId(), refundDueId }));
    expect(await drawer(bar1)).toBe(before - eau.priceFg);
    const again = await apply(app, bar1Dev.op('refund.pay', { payoutId: newId(), refundDueId }));
    expect(again.errorCode).toBe('ALREADY_DONE');
    const [owed] = await sql<{ fg: string }>(
      admin,
      `SELECT coalesce(sum(e.amount), 0) AS fg FROM club.ledger_entry e
         JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE a.club_id = $1 AND a.kind = 'change_due' AND a.dim_key = $2`,
      [club.id, `ref=${refundDueId}`],
    );
    expect(Number(owed!.fg)).toBe(0);
  });

  it('écart : la caisse qui a encaissé pour les autres en répond à son comptage', async () => {
    const shiftId = n.shifts.get(bar1.id)!;
    const bal = await drawer(bar1);
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    await ok(
      app,
      bar1Dev.op('shift.close', { shiftId, cashCountId: newId(), countedCashFg: bal - 1000 }),
    );
    const [v] = await sql<{ amount_fg: number; responsible_member_id: string }>(
      admin,
      `SELECT amount_fg, responsible_member_id FROM club.cash_variance
        WHERE club_id = $1 AND night_id = $2 AND source = 'count'`,
      [club.id, n.nightId],
    );
    expect(v).toEqual({ amount_fg: -1000, responsible_member_id: bar1.holder });
  });

  it('régularisation possible : la caisse close qui a encaissé remet la somme, puis le remboursement passe', async () => {
    const rc = refundCase!;
    const transferId = newId();
    // D74 : l'argent d'un tiroir déjà compté se remet à une caisse ouverte, en deux temps.
    await ok(
      app,
      bar1Dev.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId: n.nightId,
        fromShiftId: n.shifts.get(bar1.id)!,
        toShiftId: n.shifts.get(bar3.id)!,
        amountFg: eau.priceFg,
      }),
    );
    const bar3Dev = n.managerDevices.get(bar3.id)!;
    await ok(
      app,
      bar3Dev.op('money.transfer.confirm', { transferId, amountReceivedFg: eau.priceFg }),
    );
    await ok(
      app,
      bar3Dev.op('line.cancel', {
        cancellationId: newId(),
        lineId: rc.b,
        qty: 1,
        reason: 'Bouteille refusée par le client',
        outcome: 'returned',
        refunds: [{ paymentId: rc.paymentId, amountFg: eau.priceFg }],
      }),
    );
    expect(await drawer(bar3)).toBe(0);
    // Le registre reste équilibré et la facture n'est jamais payée deux fois.
    const [u] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM (SELECT t.id FROM club.ledger_tx t JOIN club.ledger_entry e
          ON e.club_id = t.club_id AND e.tx_id = t.id JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
         WHERE t.club_id = $1 AND t.night_id = $2 AND a.unit = 'FG' GROUP BY t.id HAVING sum(e.amount) <> 0) x`,
      [club.id, n.nightId],
    );
    expect(u?.n).toBe(0);
  });
});

describe('S63 · formule Standard', () => {
  it('même avec un accord nommé, l’encaissement global reste réservé à la formule Pro', async () => {
    const std = fx.clubs.prestige;
    const r = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.member WHERE club_id = $1 AND id = $2`,
      [std.id, std.owner],
    );
    expect(r[0]?.n).toBe(1);
    const grant = await apply(
      app,
      new Device(std.id, std.owner).op('permission.adjust', {
        adjustmentId: newId(),
        memberId: std.counters[0]!.holder,
        permissionKey: 's63.encaisser_pour_plusieurs_comptoirs',
        effect: 'grant',
        validFrom: new Date(Date.now() - 1000).toISOString(),
        reason: 'Essai en formule Standard',
      }),
    );
    // Soit l'accord est refusé d'emblée, soit il reste sans effet : la décision est vérifiée à l'usage.
    if (grant.status === 'applied') {
      const { decideFor } = await import('../src/index.ts');
      const c = await admin.connect();
      try {
        const d = await decideFor(
          c,
          { clubId: std.id, memberId: std.counters[0]!.holder, at: new Date().toISOString() },
          's63.encaisser_pour_plusieurs_comptoirs',
          { assigned: true },
        );
        expect(d.allowed).toBe(false);
      } finally {
        c.release();
      }
    } else expect(grant.status).toBe('rejected');
  });
});
