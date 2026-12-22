// D34 · parcours complet des accords à distance : demande liée à l'opération exacte, refus motivé,
// accord, expiration, retrait, historique ; aucune autorisation implicite ; conséquences en registre.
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
const skol = product(club, 'skol');
let n: Night;
const owner = new Device(club.id, club.owner);
const waiter = new Device(club.id, club.waiters[3]!);
const KEY = 's22.autoriser_une_consommation_offerte';

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Accords à distance');
  for (const c of club.counters)
    await ok(
      app,
      n.gp.op('stock.receive', {
        receiptId: newId(),
        locationId: c.shelfId,
        lines: [{ productId: skol.id, qty: 20, unitCostFg: skol.unitCostFg }],
      }),
    );
});
afterAll(close);

async function servedLine() {
  const o = await quickOrder(app, n, waiter, { qty: 2, counterIndex: 0 });
  await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
  return { ...o, m: n.managerDevices.get(o.counterId)!, unit: o.amountFg / 2 };
}
const offerOp = (d: Device, lineId: string) =>
  d.op('line.cancel', {
    cancellationId: newId(),
    lineId,
    qty: 1,
    reason: 'Client fidèle',
    outcome: 'offered',
    offerAuthorization: { mode: 'confirmation', by: club.owner },
  });
const request = (
  d: Device,
  target: ReturnType<Device['op']>,
  extra: Record<string, unknown> = {},
) =>
  d.op('approval.request', {
    requestId: newId(),
    approverMemberId: club.owner,
    permissionKey: KEY,
    target: target as never,
    amountFg: 0,
    note: 'Table 4, anniversaire',
    ...extra,
  });

describe('D34 · demandes d’accord à distance', () => {
  it('refus motivé : l’opération arrivée ensuite est refusée (aucun accord implicite)', async () => {
    const o = await servedLine();
    const target = offerOp(o.m, o.lineId);
    const req = request(o.m, target);
    const r = await ok(app, req);
    expect((r.result as { targetHash: string }).targetHash).toMatch(/^[0-9a-f]{64}$/);
    const id = (req.payload as { requestId: string }).requestId;
    // Refus sans motif impossible ; un autre responsable ne décide pas à la place.
    expect(
      (
        await apply(
          app,
          owner.op('approval.decide', { requestId: id, decision: 'refused', reason: '' }),
        )
      ).errorCode,
    ).toBe('VALIDATION');
    expect(
      (
        await apply(
          app,
          n.gp.op('approval.decide', { requestId: id, decision: 'granted', approvalId: newId() }),
        )
      ).errorCode,
    ).toBe('RIGHT_DENIED');
    await ok(
      app,
      owner.op('approval.decide', { requestId: id, decision: 'refused', reason: 'Pas ce soir' }),
    );
    expect((await apply(app, target)).errorCode).toBe('APPROVAL_MISSING');
    // Décision unique.
    expect(
      (
        await apply(
          app,
          owner.op('approval.decide', { requestId: id, decision: 'granted', approvalId: newId() }),
        )
      ).errorCode,
    ).toBe('ALREADY_DONE');
  });

  it('accord : lié à l’opération exacte ; conséquences en registre (offert), usage unique', async () => {
    const o = await servedLine();
    const target = offerOp(o.m, o.lineId);
    const req = request(o.m, target);
    await ok(app, req);
    const id = (req.payload as { requestId: string }).requestId;
    await ok(
      app,
      owner.op('approval.decide', { requestId: id, decision: 'granted', approvalId: newId() }),
    );
    // Une autre opération (même ligne, autre identifiant) n'en profite pas.
    expect((await apply(app, offerOp(o.m, o.lineId))).errorCode).toBe('APPROVAL_MISSING');
    const before = await balanceOf(admin, club.id, 'offered', { night_id: n.nightId });
    const shelfBefore = await balanceOf(admin, club.id, 'stock_free', {
      location_id: club.counters[0]!.shelfId,
      product_id: skol.id,
    });
    await ok(app, target);
    expect(await balanceOf(admin, club.id, 'offered', { night_id: n.nightId })).toBe(
      before + o.unit,
    );
    // Offert : le produit est sorti une seule fois (aucun retour, aucune seconde sortie).
    expect(
      await balanceOf(admin, club.id, 'stock_free', {
        location_id: club.counters[0]!.shelfId,
        product_id: skol.id,
      }),
    ).toBe(shelfBefore);
    const [c] = await sql<{ authorized_by: string }>(
      admin,
      'SELECT authorized_by FROM club.line_cancellation WHERE operation_id = $1',
      [target.id],
    );
    expect(c?.authorized_by).toBe(club.owner);
    // Historique : demande, décision et accord utilisé.
    const [h] = await sql<{ decision: string; used: boolean }>(
      admin,
      `SELECT d.decision, a.used_at IS NOT NULL AS used FROM club.approval_request r
         JOIN club.approval_decision d ON d.request_id = r.id AND d.club_id = r.club_id
         JOIN club.approval a ON a.id = d.approval_id AND a.club_id = r.club_id
        WHERE r.id = $1`,
      [id],
    );
    expect(h).toEqual({ decision: 'granted', used: true });
  });

  it('contrôles de la demande : sa propre saisie, responsable nommé, détenteur du droit', async () => {
    const o = await servedLine();
    const target = offerOp(o.m, o.lineId);
    // Demande au nom d'une autre personne : refusée.
    expect((await apply(app, request(waiter, target))).errorCode).toBe('RIGHT_DENIED');
    // Responsable sollicité qui n'est pas celui nommé dans l'opération : refusée.
    expect(
      (await apply(app, request(o.m, target, { approverMemberId: club.waiters[5]! }))).errorCode,
    ).toBe('VALIDATION');
    // Un serveur ne détient pas le droit d'offrir : on ne peut pas le solliciter.
    const toWaiter = o.m.op('line.cancel', {
      cancellationId: newId(),
      lineId: o.lineId,
      qty: 1,
      reason: 'x x x',
      outcome: 'offered',
      offerAuthorization: { mode: 'confirmation', by: waiter.memberId },
    });
    expect(
      (await apply(app, request(o.m, toWaiter, { approverMemberId: waiter.memberId }))).errorCode,
    ).toBe('RIGHT_DENIED');
  });

  it('retrait par le demandeur ; expiration : plus aucune décision possible', async () => {
    const o = await servedLine();
    const t1 = offerOp(o.m, o.lineId);
    const r1 = request(o.m, t1);
    await ok(app, r1);
    const id1 = (r1.payload as { requestId: string }).requestId;
    expect((await apply(app, owner.op('approval.cancel', { requestId: id1 }))).errorCode).toBe(
      'RIGHT_DENIED',
    );
    await ok(app, o.m.op('approval.cancel', { requestId: id1, reason: 'Client parti' }));
    expect(
      (
        await apply(
          app,
          owner.op('approval.decide', { requestId: id1, decision: 'granted', approvalId: newId() }),
        )
      ).errorCode,
    ).toBe('ALREADY_DONE');
    expect((await apply(app, t1)).errorCode).toBe('APPROVAL_MISSING');

    // Demande saisie il y a 20 minutes (au-delà des 15 minutes D35) : plus aucune décision possible.
    const old = new Device(club.id, o.m.memberId);
    const t2 = offerOp(old, o.lineId);
    const r2 = request(old, t2);
    const past = new Date(Date.now() - 20 * 60_000).toISOString();
    t2.occurredAt = past;
    (r2.payload as { target: { occurredAt: string } }).target.occurredAt = past;
    r2.occurredAt = past;
    await ok(app, r2);
    const id2 = (r2.payload as { requestId: string }).requestId;
    const late = await apply(
      app,
      owner.op('approval.decide', { requestId: id2, decision: 'granted', approvalId: newId() }),
    );
    expect(late.errorCode).toBe('APPROVAL_EXPIRED');
    const [row] = await sql<{ n: string }>(
      admin,
      'SELECT count(*)::text AS n FROM club.approval WHERE target_operation_id = $1',
      [t2.id],
    );
    expect(row?.n).toBe('0');
  });
});
