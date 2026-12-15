// D28 : commandes tardives, clôtures provisoires versionnées, clôture définitive verrouillée, quarantaine.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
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
const club = fx.clubs.baobab;
let first: Night;
const waiter = new Device(club.id, club.waiters[0]!);

beforeAll(async () => {
  first = await openNight(app, admin, club, 'Samedi');
});
afterAll(close);

const orderOp = (nightId: string, at: Date, offline = false, dev: Device = waiter) =>
  dev.op(
    'order.create',
    {
      orderId: newId(),
      nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true, tableId: club.tables[3]!.id },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'guinness').formatId, qty: 1 }],
    },
    { at, offline },
  );

describe('commandes tardives et soirées successives', () => {
  let lateOp: ReturnType<typeof orderOp>;
  let second: Night;

  it('une commande saisie hors ligne avant la fin de service reste rattachée à sa soirée', async () => {
    const o = await quickOrder(app, first, waiter, { qty: 2 });
    await acceptAndDeliver(app, first, o.counterId, o.lineId, 2);
    lateOp = orderOp(first.nightId, new Date(Date.now() - 1000), true); // saisie maintenant, envoyée plus tard
    await new Promise((r) => setTimeout(r, 20));
    await ok(app, first.gp.op('night.end_service', { nightId: first.nightId }));
    // D28 : la soirée suivante peut s'ouvrir alors que la précédente n'est pas clôturée.
    second = await openNight(app, admin, club, 'Samedi — after');
    const r = await ok(app, lateOp);
    expect(r.late).toBe(true);
    const [row] = await sql<{ night_id: string; late: boolean }>(
      admin,
      'SELECT night_id, late FROM club.operation WHERE id = $1',
      [lateOp.id],
    );
    expect(row).toEqual({ night_id: first.nightId, late: true });
    const nights = await sql<{ status: string }>(
      admin,
      'SELECT status FROM club.night WHERE id = ANY($1) ORDER BY opened_at',
      [[first.nightId, second.nightId]],
    );
    expect(nights.map((x) => x.status)).toEqual(['service_ended', 'operating']);
  });

  it('une commande saisie après la fin de service est refusée en ligne, mise en quarantaine hors ligne', async () => {
    const online = await apply(app, orderOp(first.nightId, new Date()));
    expect(online.errorCode).toBe('NIGHT_NOT_OPERATING');
    const offline = await apply(app, orderOp(first.nightId, new Date(), true));
    expect(offline.status).toBe('quarantined');
    const q = await sql(
      admin,
      "SELECT 1 FROM club.quarantine_item WHERE operation_id = $1 AND status = 'open'",
      [offline.id],
    );
    expect(q).toHaveLength(1);
    // Résolution humaine nommée, puis immuable.
    await sql(
      admin,
      "UPDATE club.quarantine_item SET status = 'resolved', resolution = 'rejected_with_reason', resolved_by = $2, resolved_at = now(), note = 'Saisie après fermeture' WHERE operation_id = $1",
      [offline.id, club.headManager],
    );
    await expect(
      sql(admin, "UPDATE club.quarantine_item SET note = 'x' WHERE operation_id = $1", [
        offline.id,
      ]),
    ).rejects.toThrow(/NOCTIS_IMMUTABLE/);
  });

  it('clôture provisoire : un rapport versionné ; une opération tardive produit une nouvelle version', async () => {
    const v1 = await ok(app, first.gp.op('night.close_provisional', { nightId: first.nightId }));
    expect(v1.result['version']).toBe(1);
    const late2 = orderOp(first.nightId, new Date(Date.now() - 60_000), true);
    // Saisie (hors ligne) avant la fin de service, mais refusée car antérieure ? Non : elle est datée avant la fin → acceptée tardivement.
    const r = await apply(app, late2);
    expect(r.status).toBe('applied');
    const v2 = await ok(app, first.gp.op('night.close_provisional', { nightId: first.nightId }));
    expect(v2.result['version']).toBe(2);
    expect(v2.result['hash']).not.toBe(v1.result['hash']);
    expect((v2.result['figures'] as { lines: number }).lines).toBeGreaterThan(
      (v1.result['figures'] as { lines: number }).lines,
    );
  });

  it('clôture définitive bloquée tant qu’il reste un poste ouvert, de l’argent en transit ou des lignes ouvertes', async () => {
    const blocked = await apply(app, first.gp.op('night.close_final', { nightId: first.nightId }));
    expect(blocked.errorCode).toBe('CLOSING_BLOCKED');
    expect(blocked.result).toMatchObject({ open_shifts: 1 });
    // Les lignes tardives encore en attente sont refusées par le comptoir, puis le poste est compté.
    const open = await sql<{ id: string }>(
      admin,
      "SELECT id FROM club.order_line WHERE night_id = $1 AND status = 'pending'",
      [first.nightId],
    );
    const m = first.managerDevices.get(club.counters[0]!.id)!;
    if (open.length)
      await ok(
        app,
        m.op('line.decide', {
          decisions: open.map((l) => ({ lineId: l.id, accept: false, reason: 'Service terminé' })),
        }),
      );
    const unpaid = await sql<{ id: string; tab_id: string; due: number }>(
      admin,
      `SELECT id, tab_id, ((qty - cancelled_qty) * (unit_price_fg - unit_discount_fg) - paid_fg - credited_fg)::bigint AS due
         FROM club.order_line WHERE night_id = $1 AND status = 'delivered'`,
      [first.nightId],
    );
    for (const l of unpaid.filter((x) => x.due > 0))
      await ok(
        app,
        waiter.op('payment.record', {
          paymentId: newId(),
          tabId: l.tab_id,
          method: 'cash',
          amountFg: l.due,
          allocations: [{ lineId: l.id, amountFg: l.due }],
        }),
      );
    await ok(
      app,
      m.op('shift.close', {
        shiftId: first.shifts.get(club.counters[0]!.id)!,
        cashCountId: newId(),
        countedCashFg: 0,
      }),
    );
    const stillBlocked = await apply(
      app,
      first.gp.op('night.close_final', { nightId: first.nightId }),
    );
    expect(stillBlocked.errorCode).toBeNull();
  });

  it('après clôture définitive : soirée verrouillée, toute opération tardive part en quarantaine', async () => {
    const [night] = await sql<{ status: string }>(
      admin,
      'SELECT status FROM club.night WHERE id = $1',
      [first.nightId],
    );
    expect(night?.status).toBe('closed_final');
    await expect(
      sql(admin, "UPDATE club.night SET label = 'x' WHERE id = $1", [first.nightId]),
    ).rejects.toThrow(/NOCTIS_IMMUTABLE/);
    // Téléphone resté hors ligne depuis une heure (ses saisies sont dans l'ordre de son horloge).
    const offlinePhone = new Device(club.id, waiter.memberId);
    const r = await apply(
      app,
      orderOp(first.nightId, new Date(Date.now() - 3_600_000), true, offlinePhone),
    );
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'PERIOD_CLOSED' });
    const reports = await sql<{ kind: string; version: number }>(
      admin,
      'SELECT kind, version FROM club.closing_report WHERE night_id = $1 ORDER BY kind, version',
      [first.nightId],
    );
    expect(reports).toEqual([
      { kind: 'final', version: 1 },
      { kind: 'provisional', version: 1 },
      { kind: 'provisional', version: 2 },
    ]);
  });
});
