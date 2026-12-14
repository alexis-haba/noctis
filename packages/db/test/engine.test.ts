// Moteur d'opérations : flux complet, idempotence, droits serveur, prix figés, historique.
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
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
let n: Night;
const waiter = new Device(club.id, club.waiters[3] ?? '');

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Moteur');
});
afterAll(close);

describe('flux de service complet', () => {
  it('commande → acceptation (réservation) → remise (sortie au coût) → paiement → remise d’argent en deux temps', async () => {
    const skol = product(club, 'skol');
    const counter = club.counters[0]!;
    const shelfFreeBefore = await balanceOf(admin, club.id, 'stock_free', {
      location_id: counter.shelfId,
      product_id: skol.id,
    });
    const o = await quickOrder(app, n, waiter, { qty: 3 });
    expect(o.amountFg).toBe(3 * skol.priceFg); // table T1 en salle : tarif général

    const gp = n.managerDevices.get(counter.id)!;
    await ok(app, gp.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    // D16 : réservation à l'acceptation (aucune sortie).
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: counter.shelfId,
        product_id: skol.id,
      }),
    ).toBe(shelfFreeBefore - 3);
    expect(
      await balanceOf(admin, club.id, 'stock_reserved', {
        location_id: counter.shelfId,
        product_id: skol.id,
      }),
    ).toBeGreaterThanOrEqual(3);

    await ok(
      app,
      gp.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: o.lineId, qty: 3 }] }),
    );
    const [line] = await sql<{ status: string; cost_fg: number; delivered_qty: number }>(
      admin,
      'SELECT status, cost_fg, delivered_qty FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(line).toMatchObject({
      status: 'delivered',
      delivered_qty: 3,
      cost_fg: 3 * skol.unitCostFg,
    }); // D17 : coût figé

    // Paiement en espèces par le serveur titulaire : l'argent est à son nom.
    await ok(
      app,
      waiter.op('payment.record', {
        paymentId: newId(),
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.amountFg,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      }),
    );
    expect(await balanceOf(admin, club.id, 'waiter_cash', { member_id: waiter.memberId })).toBe(
      o.amountFg,
    );

    // D6 : remise déclarée → en transit → réception comptée par le titulaire du poste.
    const transferId = newId();
    const shiftId = n.shifts.get(counter.id)!;
    await ok(
      app,
      waiter.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId: n.nightId,
        toShiftId: shiftId,
        amountFg: o.amountFg,
      }),
    );
    expect(await balanceOf(admin, club.id, 'transit', { member_id: waiter.memberId })).toBe(
      o.amountFg,
    );
    const recv = await ok(
      app,
      gp.op('money.transfer.confirm', { transferId, amountReceivedFg: o.amountFg - 5_000 }),
    );
    expect(recv.result).toMatchObject({ status: 'to_review', varianceFg: -5_000 });
    const [cv] = await sql<{ amount_fg: number; status: string; responsible_member_id: string }>(
      admin,
      "SELECT amount_fg, status, responsible_member_id FROM club.cash_variance WHERE source = 'transfer' AND source_id = $1",
      [transferId],
    );
    expect(cv).toMatchObject({
      amount_fg: -5_000,
      status: 'to_review',
      responsible_member_id: waiter.memberId,
    });
  });

  it('un prix modifié ne change pas les lignes déjà commandées (D17)', async () => {
    const coca = product(club, 'coca');
    const first = await quickOrder(app, n, waiter, { productKey: 'coca', qty: 1, tableIndex: 2 });
    const owner = new Device(club.id, club.owner);
    await ok(
      app,
      owner.op('price.set', {
        priceId: newId(),
        saleFormatId: coca.formatId,
        priceFg: coca.priceFg + 2_000,
      }),
    );
    const second = await quickOrder(app, n, waiter, { productKey: 'coca', qty: 1, tableIndex: 2 });
    expect(first.amountFg).toBe(coca.priceFg);
    expect(second.amountFg).toBe(coca.priceFg + 2_000);
    const [l] = await sql<{ unit_price_fg: number }>(
      admin,
      'SELECT unit_price_fg FROM club.order_line WHERE id = $1',
      [first.lineId],
    );
    expect(l?.unit_price_fg).toBe(coca.priceFg);
  });

  it('une table VIP prend le tarif VIP', async () => {
    const vipIndex = club.tables.findIndex((t) => t.vip);
    const o = await quickOrder(app, n, waiter, {
      productKey: 'moet',
      qty: 1,
      tableIndex: vipIndex,
    });
    expect(o.amountFg).toBe(product(club, 'moet').vipPriceFg);
  });
});

describe('idempotence (invariant 3)', () => {
  it('même identifiant + même contenu → même résultat, sans double effet', async () => {
    const dev = new Device(club.id, club.waiters[4] ?? '');
    const op = dev.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true, tableId: club.tables[5]!.id },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
    });
    const a = await ok(app, op);
    const b = await apply(app, op);
    expect(b).toMatchObject({ status: 'applied', replay: true, result: a.result });
    const orders = await sql(admin, 'SELECT 1 FROM club.service_order WHERE id = $1', [
      (op.payload as { orderId: string }).orderId,
    ]);
    expect(orders).toHaveLength(1);
  });

  it('même identifiant + contenu différent → refus IDEMPOTENCY_CONFLICT', async () => {
    const dev = new Device(club.id, club.waiters[4] ?? '');
    const id = newId();
    const base = {
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true as const },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
    };
    await ok(app, dev.op('order.create', base, { id }));
    const r = await apply(app, {
      ...dev.op('order.create', { ...base, lines: [{ ...base.lines[0]!, qty: 5 }] }, { id }),
    });
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'IDEMPOTENCY_CONFLICT' });
  });

  it('un refus est lui aussi rejoué à l’identique (pas de second essai silencieux)', async () => {
    const owner = new Device(club.id, club.owner);
    const op = owner.op('sale.direct', {
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      paymentId: newId(),
      method: 'cash',
      lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
    });
    const a = await apply(app, op);
    const b = await apply(app, op);
    expect(a).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED' });
    expect(b).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED', replay: true });
  });
});

describe('droits vérifiés côté serveur (invariant 6)', () => {
  it('un serveur ne peut pas accepter une ligne', async () => {
    const o = await quickOrder(app, n, waiter, { qty: 1 });
    const r = await apply(
      app,
      waiter.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }),
    );
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED' });
  });

  it('un gérant ne peut pas accepter une ligne d’un comptoir qu’il ne tient pas', async () => {
    const o = await quickOrder(app, n, waiter, { qty: 1, counterIndex: 0 });
    const other = n.managerDevices.get(club.counters[1]!.id)!;
    const r = await apply(
      app,
      other.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }),
    );
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED' });
  });

  it('un serveur ne commande pas sur la facture d’un collègue', async () => {
    const o = await quickOrder(app, n, waiter, { qty: 1 });
    const colleague = new Device(club.id, club.waiters[6] ?? '');
    const r = await apply(
      app,
      colleague.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: club.counters[0]!.id,
        tab: { tabId: o.tabId, isNew: false },
        lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
      }),
    );
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED' });
  });

  it('seul le gérant d’origine valide l’annulation d’une ligne acceptée', async () => {
    const o = await quickOrder(app, n, waiter, { qty: 2 });
    const m = n.managerDevices.get(o.counterId)!;
    await ok(app, m.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }));
    const denied = await apply(
      app,
      waiter.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Client parti',
      }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(
      app,
      m.op('line.cancel', {
        cancellationId: newId(),
        lineId: o.lineId,
        qty: 1,
        reason: 'Client parti',
      }),
    );
    const [l] = await sql<{ cancelled_qty: number; reserved_qty: number }>(
      admin,
      'SELECT cancelled_qty, reserved_qty FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(l).toMatchObject({ cancelled_qty: 1, reserved_qty: 1 });
  });

  it('un crédit exige l’accord nominatif d’une personne habilitée', async () => {
    const o = await quickOrder(app, n, waiter, { qty: 1 });
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 1);
    const bad = await apply(
      app,
      waiter.op('credit.grant', {
        creditId: newId(),
        tabId: o.tabId,
        customerName: 'Client fictif',
        authorization: { mode: 'confirmation', by: club.waiters[7]! },
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      }),
    );
    expect(bad.errorCode).toBe('RIGHT_DENIED');
    // D34 : le patron confirme depuis son propre appareil, pour cette opération précise.
    const opId = newId();
    await ok(
      app,
      new Device(club.id, club.owner).op('approval.grant', {
        approvalId: newId(),
        targetOperationId: opId,
        permissionKey: 's25.accorder_un_credit',
        requesterMemberId: waiter.memberId,
        validMinutes: 30,
      }),
    );
    await ok(
      app,
      waiter.op(
        'credit.grant',
        {
          creditId: newId(),
          tabId: o.tabId,
          customerName: 'Client fictif',
          authorization: { mode: 'confirmation', by: club.owner },
          allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
        },
        { id: opId },
      ),
    );
  });
});

describe('historique conservé', () => {
  it('un départ de personnel n’efface pas ses opérations ; les nouvelles saisies sont refusées', async () => {
    const leaving = club.waiters[10]!;
    const dev = new Device(club.id, leaving);
    const before = await quickOrder(app, n, dev, { qty: 1 });
    await sql(
      admin,
      "UPDATE club.member SET status = 'left', left_at = now(), left_reason = 'Fin de contrat' WHERE club_id = $1 AND id = $2",
      [club.id, leaving],
    );
    await sql(
      admin,
      'UPDATE club.member_role_period SET valid = tstzrange(lower(valid), now()) WHERE club_id = $1 AND member_id = $2',
      [club.id, leaving],
    );
    const after = await apply(
      app,
      dev.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: club.counters[0]!.id,
        tab: { tabId: before.tabId, isNew: false },
        lines: [{ lineId: newId(), saleFormatId: product(club, 'eau').formatId, qty: 1 }],
      }),
    );
    expect(after.errorCode).toBe('MEMBER_INACTIVE');
    const kept = await sql(
      admin,
      'SELECT 1 FROM club.service_order WHERE id = $1 AND waiter_member_id = $2',
      [before.orderId, leaving],
    );
    expect(kept).toHaveLength(1);
  });

  it('un changement d’abonnement en cours de soirée ne modifie pas ses droits (D22)', async () => {
    await sql(admin, "UPDATE platform.subscription SET plan = 'pro' WHERE club_id = $1", [club.id]);
    const [night] = await sql<{ entitlements_snapshot: { plan: string } }>(
      admin,
      'SELECT entitlements_snapshot FROM club.night WHERE id = $1',
      [n.nightId],
    );
    expect(night?.entitlements_snapshot.plan).toBe('standard');
    const events = await sql<{ kind: string }>(
      admin,
      "SELECT kind FROM platform.subscription_event WHERE club_id = $1 AND kind = 'plan_changed'",
      [club.id],
    );
    expect(events.length).toBeGreaterThan(0);
    await sql(admin, "UPDATE platform.subscription SET plan = 'standard' WHERE club_id = $1", [
      club.id,
    ]);
  });
});

describe('régularisation par contre-passation (invariant 4)', () => {
  it('une dépense est contre-passée une seule fois, avec auteur et motif ; l’original reste', async () => {
    const counter = club.counters[0]!;
    const gp = n.managerDevices.get(counter.id)!;
    // Alimente la caisse par une vente directe en espèces.
    await ok(
      app,
      gp.op('sale.direct', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: counter.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: product(club, 'jwblack').formatId, qty: 1 }],
      }),
    );
    const expenseId = newId();
    await ok(
      app,
      gp.op('expense.record', {
        expenseId,
        nightId: n.nightId,
        category: 'Glace',
        description: 'Sacs de glace',
        amountFg: 50_000,
        fromShiftId: n.shifts.get(counter.id)!,
      }),
    );
    const [e] = await sql<{ ledger_tx_id: string }>(
      admin,
      'SELECT ledger_tx_id FROM club.expense WHERE id = $1',
      [expenseId],
    );
    const owner = new Device(club.id, club.owner);
    const rev = owner.op('tx.reverse', {
      regularizationId: newId(),
      txId: e!.ledger_tx_id,
      reason: 'Dépense saisie en double',
      requestedBy: club.headManager,
    });
    await ok(app, rev);
    const again = await apply(
      app,
      owner.op('tx.reverse', {
        regularizationId: newId(),
        txId: e!.ledger_tx_id,
        reason: 'Encore',
        requestedBy: club.headManager,
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
    const txs = await sql(
      admin,
      'SELECT 1 FROM club.ledger_tx WHERE id = $1 OR reverses_tx_id = $1',
      [e!.ledger_tx_id],
    );
    expect(txs).toHaveLength(2);
  });
});
