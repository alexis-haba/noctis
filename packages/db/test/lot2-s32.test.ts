// S32 : vente avant l'arrivée du gérant. Le serveur désigné ouvre la soirée (mission d'ouverture), puis une
// caisse provisoire sous une mission de vente distincte ; il vend, accepte, remet et encaisse. À l'arrivée du
// gérant : relève à double comptage (D74), fin des droits temporaires, ventes gardées à leur auteur.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, apply, balanceOf, fx, newId, ok, pools, product, sql } from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.horizon;
const counter = club.counters[0]!;
const owner = new Device(club.id, club.owner);
const designatedId = club.waiters[2]!;
const designated = new Device(club.id, designatedId);
const colleague = new Device(club.id, club.waiters[3]!);
const managerId = club.managers[0]!;
const manager = new Device(club.id, managerId);
const eau = product(club, 'eau');
const other = club.counters[1]!;

beforeAll(async () => {
  const running = await sql<{ id: string }>(
    admin,
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [club.id],
  );
  const gp = new Device(club.id, club.headManager);
  for (const r of running) await ok(app, gp.op('night.end_service', { nightId: r.id }));
});
afterAll(close);

describe('S32 · caisse provisoire du serveur désigné', () => {
  it('ouvre, vend, remet ; reprise par le gérant : comptages distincts, mission terminée, ventes à son auteur', async () => {
    const now = Date.now();
    const mission = (kind: string, counterId?: string) =>
      owner.op('mission.assign', {
        missionId: newId(),
        memberId: designatedId,
        kind,
        ...(counterId ? { counterId } : {}),
        validFrom: new Date(now - 60_000).toISOString(),
        validTo: new Date(now + 6 * 3600_000).toISOString(),
        reason: 'Ouverture avant l’arrivée du gérant',
      });
    await ok(app, mission('opening'));
    const nightId = newId();
    await ok(
      app,
      designated.op('night.open', { nightId, label: 'S32', openingMode: 'designated_waiter' }),
    );
    const till = newId();
    const tillPayload = {
      shiftId: till,
      nightId,
      counterId: counter.id,
      holderMemberId: designatedId,
      kind: 'provisional' as const,
    };
    const openTill = designated.op('shift.open', tillPayload);
    // Sans mission de vente distincte : pas de caisse provisoire (contrôle n° 5).
    expect((await apply(app, openTill)).errorCode).toBe('RIGHT_DENIED');
    // D78 : mission explicite, limitée au comptoir concerné.
    await ok(app, mission('provisional_till', counter.id));
    const elsewhere = designated.op('shift.open', {
      ...tillPayload,
      shiftId: newId(),
      counterId: other.id,
    });
    expect((await apply(app, elsewhere)).errorCode).toBe('RIGHT_DENIED');
    await ok(app, designated.op('shift.open', tillPayload));
    await ok(
      app,
      designated.op('stock.receive', {
        receiptId: newId(),
        locationId: counter.shelfId,
        lines: [{ productId: eau.id, qty: 20, unitCostFg: eau.unitCostFg }],
      }),
    ).catch(() => undefined);
    // Vente directe et service de la commande d'un collègue, encaissée dans la caisse provisoire.
    const saleId = newId();
    await ok(
      app,
      designated.op('sale.direct', {
        orderId: saleId,
        nightId,
        counterId: counter.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: eau.formatId, qty: 1 }],
      }),
    );
    const tabId = newId();
    const lineId = newId();
    await ok(
      app,
      colleague.op('order.create', {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        tab: { tabId, isNew: true, tableId: club.tables[0]!.id },
        lines: [{ lineId, saleFormatId: eau.formatId, qty: 2 }],
      }),
    );
    await ok(
      app,
      designated.op('line.serve', {
        items: [{ lineId, acceptQty: 2, deliverQty: 2, deliveryId: newId() }],
      }),
    );
    await ok(
      app,
      designated.op('payment.record', {
        paymentId: newId(),
        tabId,
        method: 'cash',
        amountFg: 2 * eau.priceFg,
        allocations: [{ lineId, amountFg: 2 * eau.priceFg }],
      }),
    );
    // D78 : rien hors de son comptoir, ni arbitrage, ni autorisation financière exceptionnelle.
    const denied = [
      designated.op('sale.direct', {
        orderId: newId(),
        nightId,
        counterId: other.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: eau.formatId, qty: 1 }],
      }),
      designated.op('night.close_provisional', { nightId }),
    ];
    for (const op of denied) expect((await apply(app, op)).status).toBe('rejected');
    const credit = await apply(
      app,
      designated.op('credit.grant', {
        creditId: newId(),
        tabId,
        customerName: 'Client de test',
        authorization: { mode: 'own', by: designatedId },
        allocations: [{ lineId, amountFg: eau.priceFg }],
      }),
    );
    expect(credit.errorCode).toBe('RIGHT_DENIED');
    const drawer = await balanceOf(admin, club.id, 'drawer', { shift_id: till });
    expect(drawer).toBe(3 * eau.priceFg);
    const sales = () =>
      sql<{ s: number }>(
        admin,
        `SELECT (-coalesce(sum(e.amount), 0))::bigint AS s FROM club.ledger_entry e
           JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
           JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
          WHERE e.club_id = $1 AND t.night_id = $2 AND a.kind = 'sales'`,
        [club.id, nightId],
      );
    const salesBefore = (await sales())[0]?.s;

    // Reprise : le serveur désigné compte et remet ; le gérant recompte à l'aveugle et confirme.
    const toShift = newId();
    const handoverId = newId();
    // D74 : il compte aussi le stock qu'il transmet (rattaché à la relève) ; hors caisse, ce droit lui manque.
    await ok(
      app,
      designated.op('stock.count', {
        countId: newId(),
        locationId: counter.shelfId,
        kind: 'spot',
        handoverId,
        lines: [{ productId: eau.id, countedQty: 17 }],
      }),
    );
    await ok(
      app,
      designated.op('shift.handover', {
        handoverId,
        fromShiftId: till,
        toShiftId: toShift,
        incomingMemberId: managerId,
        cashCountId: newId(),
        countedCashFg: drawer,
        transferId: newId(),
        kind: 'normal',
      }),
    );
    const h = await sql<{ transfer_id: string }>(
      admin,
      'SELECT transfer_id FROM club.shift_handover WHERE club_id = $1 AND from_shift_id = $2',
      [club.id, till],
    );
    // D78 : jamais d'auto-confirmation de sa propre remise.
    const selfConfirm = await apply(
      app,
      designated.op('money.transfer.confirm', {
        transferId: h[0]!.transfer_id,
        amountReceivedFg: drawer,
      }),
    );
    expect(selfConfirm.errorCode).toBe('SAME_PERSON');
    await ok(
      app,
      manager.op('money.transfer.confirm', {
        transferId: h[0]!.transfer_id,
        amountReceivedFg: drawer,
      }),
    );
    expect(await balanceOf(admin, club.id, 'drawer', { shift_id: toShift })).toBe(drawer);
    // La passation n'ajoute aucune vente ; les ventes restent au serveur désigné.
    expect((await sales())[0]?.s).toBe(salesBefore);
    const decided = await sql<{ decided_by: string }>(
      admin,
      'SELECT decided_by FROM club.order_line WHERE club_id = $1 AND id = $2',
      [club.id, lineId],
    );
    expect(decided[0]?.decided_by).toBe(designatedId);
    const m = await sql<{ ended: boolean }>(
      admin,
      `SELECT ended_at IS NOT NULL AS ended FROM club.mission WHERE club_id = $1 AND member_id = $2 AND kind = 'provisional_till'
        ORDER BY id DESC LIMIT 1`,
      [club.id, designatedId],
    );
    expect(m[0]?.ended).toBe(true);
    // Droits temporaires fermés : plus de vente au comptoir pour le serveur désigné.
    const after = await apply(
      app,
      designated.op('sale.direct', {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        paymentId: newId(),
        method: 'cash',
        lines: [{ lineId: newId(), saleFormatId: eau.formatId, qty: 1 }],
      }),
    );
    expect(after.errorCode).toBe('RIGHT_DENIED');
    await ok(app, new Device(club.id, club.headManager).op('night.end_service', { nightId }));
  });
});
