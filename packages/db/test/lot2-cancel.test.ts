// Lot 2 · D58 : annulation après remise — devenir du produit, remboursement par moyen de paiement,
// annulation autorisée d'une créance, relève du gérant d'origine, jamais de double sortie de stock.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
  balanceOf,
  fx,
  grantFor,
  newId,
  ok,
  openNight,
  pools,
  product,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const skol = product(club, 'skol');
let n: Night;
const owner = new Device(club.id, club.owner);
const waiter = new Device(club.id, club.waiters[2]!);

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Annulations après remise');
  for (const c of club.counters)
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: c.shelfId,
        lines: [{ productId: skol.id, qty: 40, unitCostFg: skol.unitCostFg }],
      }),
    );
});
afterAll(close);

/** Commande servie (acceptée et remise) au comptoir `counterIndex`. */
async function served(qty: number, counterIndex = 0) {
  const o = await quickOrder(app, n, waiter, { qty, counterIndex });
  await acceptAndDeliver(app, n, o.counterId, o.lineId, qty);
  return { ...o, m: n.managerDevices.get(o.counterId)!, unit: o.amountFg / qty };
}
const shelf = (counterId: string) => club.counters.find((c) => c.id === counterId)!.shelfId;
const stock = (kind: string, where: Record<string, string>) =>
  balanceOf(admin, club.id, kind, { ...where, product_id: skol.id });
const cancel = (
  d: Device,
  lineId: string,
  qty: number,
  extra: Record<string, unknown> = {},
  reason = 'Client mécontent',
) => d.op('line.cancel', { cancellationId: newId(), lineId, qty, reason, ...extra });
/** Solde d'un compte de perte par cause (dimension ref). */
const lossBy = async (cause: string) =>
  (
    await sql<{ s: number }>(
      admin,
      `SELECT coalesce(sum(b.balance), 0)::int AS s FROM club.account_balance b
         JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
        WHERE a.club_id = $1 AND a.kind = 'stock_loss' AND a.product_id = $2 AND a.night_id = $3
          AND a.dim_key LIKE $4`,
      [club.id, skol.id, n.nightId, `%ref=${cause}%`],
    )
  )[0]?.s ?? 0;

describe('D58 · devenir du produit, sans double sortie de stock', () => {
  it('devenir obligatoire dès qu’une unité remise est annulée ; refusé avant la remise', async () => {
    const o = await served(1);
    expect((await apply(app, cancel(o.m, o.lineId, 1))).errorCode).toBe('VALIDATION');
    const pending = await quickOrder(app, n, waiter, { qty: 1 });
    const r = await apply(app, cancel(waiter, pending.lineId, 1, { outcome: 'broken' }));
    expect(r.errorCode).toBe('VALIDATION');
  });

  it('chaque devenir a son compte : casse, ouvert perdu, inexpliqué ; le stock libre ne bouge jamais', async () => {
    const o = await served(4);
    const where = { location_id: shelf(o.counterId) };
    const free = await stock('stock_free', where);
    const out = await stock('stock_out', { night_id: n.nightId, counter_id: o.counterId });
    const [broken, opened] = [await lossBy('broken'), await lossBy('opened')];
    await ok(app, cancel(o.m, o.lineId, 1, { outcome: 'broken' }));
    await ok(app, cancel(o.m, o.lineId, 1, { outcome: 'opened' }));
    const lost = newId();
    await ok(
      app,
      o.m.op('line.cancel', {
        cancellationId: lost,
        lineId: o.lineId,
        qty: 1,
        reason: 'Client parti avec la bouteille',
        outcome: 'not_recovered',
      }),
    );
    const consumed = newId();
    await ok(
      app,
      o.m.op('line.cancel', {
        cancellationId: consumed,
        lineId: o.lineId,
        qty: 1,
        reason: 'Bue puis contestée',
        outcome: 'consumed',
      }),
    );
    expect(await lossBy('broken')).toBe(broken + 1);
    expect(await lossBy('opened')).toBe(opened + 1);
    // Aucune seconde sortie : le stock libre est intact, le sorti ne baisse que des unités déplacées (3).
    expect(await stock('stock_free', where)).toBe(free);
    expect(await stock('stock_out', { night_id: n.nightId, counter_id: o.counterId })).toBe(
      out - 3,
    );
    const v = await sql<{ source_id: string; qty: number; status: string }>(
      admin,
      `SELECT source_id, qty, status FROM club.stock_variance WHERE source_id = ANY($1) ORDER BY source_id`,
      [[lost, consumed]],
    );
    expect(v.map((x) => [x.qty, x.status])).toEqual([
      [-1, 'to_review'],
      [-1, 'to_review'],
    ]);
    // Plus rien à annuler : une nouvelle annulation est refusée (pas de seconde contre-passation).
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'broken' }))).errorCode).toBe(
      'LINE_STATE',
    );
  });

  it('intact récupéré : retour au stock libre, contrôlé par le gérant d’origine seulement', async () => {
    const o = await served(2, 1);
    const where = { location_id: shelf(o.counterId) };
    const free = await stock('stock_free', where);
    const other = await apply(app, cancel(n.gp, o.lineId, 1, { outcome: 'returned' }));
    expect(other.errorCode).toBe('RIGHT_DENIED');
    await ok(app, cancel(o.m, o.lineId, 1, { outcome: 'returned' }));
    expect(await stock('stock_free', where)).toBe(free + 1);
  });

  it('bouteille entamée exploitable : rangée en « bouteille ouverte » avec son volume restant', async () => {
    await sql(admin, 'UPDATE club.product SET volume_ml = 650 WHERE id = $1', [skol.id]);
    const o = await served(1);
    const where = { location_id: shelf(o.counterId) };
    const before = await stock('open_bottle', where);
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'opened_kept' }))).errorCode).toBe(
      'VALIDATION',
    );
    expect(
      (await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'opened_kept', remainingMl: 650 })))
        .errorCode,
    ).toBe('VALIDATION');
    const id = newId();
    await ok(
      app,
      o.m.op('line.cancel', {
        cancellationId: id,
        lineId: o.lineId,
        qty: 1,
        reason: 'Bouchon ouvert, client parti',
        outcome: 'opened_kept',
        remainingMl: 480,
      }),
    );
    // 3.4 (D88) : la bouteille est désormais suivie en ml, avec son volume restant.
    expect(await stock('open_bottle', where)).toBe(before + 480);
    const [c] = await sql<{ remaining_ml: number }>(
      admin,
      'SELECT remaining_ml FROM club.line_cancellation WHERE id = $1',
      [id],
    );
    expect(c?.remaining_ml).toBe(480);
  });

  it('offert : autorisation nominative S22 ; la vente reste, la valeur passe en « offert »', async () => {
    const o = await served(1);
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'offered' }))).errorCode).toBe(
      'VALIDATION',
    );
    const own = await apply(
      app,
      cancel(o.m, o.lineId, 1, {
        outcome: 'offered',
        offerAuthorization: { mode: 'own', by: o.m.memberId },
      }),
    );
    expect(own.errorCode).toBe('RIGHT_DENIED');
    const offered = await balanceOf(admin, club.id, 'offered', { night_id: n.nightId });
    const op = cancel(o.m, o.lineId, 1, {
      outcome: 'offered',
      offerAuthorization: { mode: 'confirmation', by: club.owner },
    });
    await ok(app, grantFor(owner, op, 's22.autoriser_une_consommation_offerte'));
    await ok(app, op);
    expect(await balanceOf(admin, club.id, 'offered', { night_id: n.nightId })).toBe(
      offered + o.unit,
    );
    const [c] = await sql<{ outcome: string; authorized_by: string }>(
      admin,
      'SELECT outcome, authorized_by FROM club.line_cancellation WHERE operation_id = $1',
      [op.id],
    );
    expect(c).toEqual({ outcome: 'offered', authorized_by: club.owner });
  });
});

describe('D58 · argent : créance, paiements mixtes et partiels', () => {
  it('consommation à crédit : annulation autorisée de la créance, sans paiement fictif', async () => {
    const o = await served(2);
    const creditId = newId();
    const grant = o.m.op('credit.grant', {
      creditId,
      tabId: o.tabId,
      customerName: 'Client fictif',
      authorization: { mode: 'confirmation', by: club.owner },
      allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
    });
    await ok(app, grantFor(owner, grant, 's25.accorder_un_credit'));
    await ok(app, grant);
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'broken' }))).errorCode).toBe(
      'VALIDATION',
    );
    const op = cancel(o.m, o.lineId, 1, {
      outcome: 'broken',
      creditAuthorization: { mode: 'confirmation', by: club.owner },
    });
    await ok(app, grantFor(owner, op, 's25.accorder_un_credit'));
    const r = await ok(app, op);
    expect(r.result['creditReleasedFg']).toBe(o.unit);
    const [cc] = await sql<{ cancelled_fg: number; repaid_fg: number; status: string }>(
      admin,
      'SELECT cancelled_fg::int AS cancelled_fg, repaid_fg::int AS repaid_fg, status FROM club.customer_credit WHERE id = $1',
      [creditId],
    );
    expect(cc).toEqual({ cancelled_fg: o.unit, repaid_fg: 0, status: 'open' });
    const pays = await sql(admin, 'SELECT 1 FROM club.payment WHERE tab_id = $1', [o.tabId]);
    expect(pays).toHaveLength(0);
    // Historique conservé : l'écriture inverse est un enregistrement de plus, jamais une modification.
    const hist = await sql<{ amount_fg: number; authorized_by: string }>(
      admin,
      'SELECT amount_fg::int AS amount_fg, authorized_by FROM club.credit_cancellation WHERE credit_id = $1',
      [creditId],
    );
    expect(hist).toEqual([{ amount_fg: o.unit, authorized_by: club.owner }]);
  });

  it('paiement mixte (espèces + Mobile Money) : chaque part rendue par son moyen, jamais au-delà', async () => {
    const o = await served(3);
    const cashId = newId();
    await ok(
      app,
      o.m.op('payment.record', {
        paymentId: cashId,
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.unit,
        allocations: [{ lineId: o.lineId, amountFg: o.unit }],
      }),
    );
    const momoId = newId();
    await ok(
      app,
      waiter.op('payment.record', {
        paymentId: momoId,
        tabId: o.tabId,
        method: 'mobile_money',
        amountFg: 2 * o.unit,
        moneyAccountId: club.mobileMoneyId,
        allocations: [{ lineId: o.lineId, amountFg: 2 * o.unit }],
      }),
    );
    // Paiement déclaré non vérifié : l'annulation attend sa confirmation (encaissé incertain).
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'broken' }))).errorCode).toBe(
      'VALIDATION',
    );
    await ok(app, n.gp.op('payment.confirm', { paymentId: momoId, accept: true }));
    // Annulation partielle (1 sur 3) : le remboursement d'une unité est à répartir explicitement.
    expect((await apply(app, cancel(o.m, o.lineId, 1, { outcome: 'broken' }))).errorCode).toBe(
      'VALIDATION',
    );
    const tooMuch = await apply(
      app,
      cancel(o.m, o.lineId, 2, {
        outcome: 'broken',
        refunds: [{ paymentId: cashId, amountFg: 2 * o.unit }],
      }),
    );
    expect(tooMuch.errorCode).toBe('VALIDATION');
    const drawer = await balanceOf(admin, club.id, 'drawer', {
      shift_id: n.shifts.get(o.counterId)!,
    });
    const momo = await balanceOf(admin, club.id, 'mobile', {
      money_account_id: club.mobileMoneyId,
    });
    await ok(
      app,
      cancel(o.m, o.lineId, 1, {
        outcome: 'broken',
        refunds: [{ paymentId: momoId, amountFg: o.unit }],
      }),
    );
    await ok(
      app,
      cancel(o.m, o.lineId, 2, {
        outcome: 'opened',
        refunds: [
          { paymentId: cashId, amountFg: o.unit },
          { paymentId: momoId, amountFg: o.unit },
        ],
      }),
    );
    expect(
      await balanceOf(admin, club.id, 'drawer', { shift_id: n.shifts.get(o.counterId)! }),
    ).toBe(drawer - o.unit);
    expect(
      await balanceOf(admin, club.id, 'mobile', { money_account_id: club.mobileMoneyId }),
    ).toBe(momo - 2 * o.unit);
    const [l] = await sql<{ paid_fg: number; refunded_fg: number; status: string }>(
      admin,
      'SELECT paid_fg::int AS paid_fg, refunded_fg::int AS refunded_fg, status FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(l).toEqual({ paid_fg: 3 * o.unit, refunded_fg: 3 * o.unit, status: 'cancelled' });
  });
});

describe('D58 · relève du gérant d’origine', () => {
  it('après la fin de son poste, son successeur au comptoir valide ; un autre gérant, non', async () => {
    const o = await served(2, 1);
    const ct = club.counters[1]!;
    const shiftId = n.shifts.get(ct.id)!;
    const cash = await balanceOf(admin, club.id, 'drawer', { shift_id: shiftId });
    await ok(app, o.m.op('shift.close', { shiftId, cashCountId: newId(), countedCashFg: cash }));
    // Le gérant d'origine a quitté son poste : sans relève, personne d'autre ne valide.
    expect((await apply(app, cancel(n.gp, o.lineId, 1, { outcome: 'broken' }))).errorCode).toBe(
      'RIGHT_DENIED',
    );
    await ok(
      app,
      n.gp.op('shift.open', {
        shiftId: newId(),
        nightId: n.nightId,
        counterId: ct.id,
        holderMemberId: club.headManager,
        kind: 'regular',
        previousShiftId: shiftId,
      }),
    );
    await ok(app, cancel(n.gp, o.lineId, 1, { outcome: 'returned' }));
  });
});
