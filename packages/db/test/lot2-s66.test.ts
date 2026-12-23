// S66 (D85) : hors ligne, un gérant consigne l'accord des deux serveurs ; une commande arrivée avant l'accord est
// rejouée une fois sa cause levée ; le retrait d'un accord vaut pour la suite, jamais pour les saisies antérieures.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  apply,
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
const club = fx.clubs.prestige;
const bar1 = club.counters[0]!;
const holder = new Device(club.id, club.waiters[3]!);
const helper = new Device(club.id, club.waiters[4]!);
const other = new Device(club.id, club.waiters[5]!);
const manager = new Device(club.id, club.managers[0]!);
let n: Night;
const at = (s: number) => new Date(Date.now() - 600_000 + s * 1000);
const order = (dev: Device, tabId: string, when?: Date) =>
  dev.op(
    'order.create',
    {
      orderId: newId(),
      nightId: n.nightId,
      counterId: bar1.id,
      tab: { tabId, isNew: false },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'skol').formatId, qty: 1 }],
    },
    when ? { at: when, offline: true } : {},
  );

beforeAll(async () => {
  n = await openNight(app, admin, club, 'S66 accord consigné');
});
afterAll(close);

describe('S66 · accord consigné hors ligne et retrait', () => {
  const tabId = newId();
  const shareId = newId();

  it('le gérant consigne l’accord ; la commande arrivée avant lui est rejouée, au nom de son auteur', async () => {
    await ok(
      app,
      holder.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId: bar1.id,
        tab: { tabId, isNew: true, tableId: club.tables[4]!.id },
        lines: [{ lineId: newId(), saleFormatId: product(club, 'skol').formatId, qty: 1 }],
      }),
    );
    // Réseau coupé : l'accord (t=10) et la commande du collègue (t=20) arrivent dans le désordre.
    const early = await apply(app, order(helper, tabId, at(20)));
    expect(early).toMatchObject({ status: 'quarantined', errorCode: 'RIGHT_DENIED' });
    const record = manager.op(
      'tab.share_record',
      {
        shareId,
        tabId,
        requestedBy: club.waiters[4]!,
        note: 'Accord des deux serveurs devant moi',
      },
      { at: at(10), offline: true },
    );
    // Ni le titulaire ni le demandeur ne consignent leur propre accord.
    for (const d of [holder, helper]) {
      const self = await apply(
        app,
        d.op('tab.share_record', {
          shareId: newId(),
          tabId,
          requestedBy: club.waiters[4]!,
          note: 'Je consigne moi-même',
        }),
      );
      expect(self.status).not.toBe('applied');
    }
    await ok(app, record);
    const [row] = await sql<{ status: string; decided_by: string; recorded_by: string }>(
      admin,
      'SELECT status, decided_by, recorded_by FROM club.tab_share WHERE club_id = $1 AND id = $2',
      [club.id, shareId],
    );
    expect(row).toEqual({
      status: 'accepted',
      decided_by: club.waiters[3]!,
      recorded_by: club.managers[0]!,
    });
    const replay = await ok(
      app,
      n.gp.op('quarantine.resolve', {
        operationId: early.id,
        resolution: 'applied',
        note: 'Accord consigné par le gérant avant la commande',
      }),
    );
    expect(replay.result['resolution']).toBe('applied');
    const lines = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.order_line l JOIN club.service_order o ON o.club_id = l.club_id AND o.id = l.order_id
        WHERE l.club_id = $1 AND l.tab_id = $2 AND o.waiter_member_id = $3`,
      [club.id, tabId, club.waiters[4]!],
    );
    expect(lines[0]?.n).toBe(1);
  });

  it('retrait motivé : ce qui a été saisi avant reste valable, ce qui suit est refusé', async () => {
    const denied = await apply(
      app,
      other.op('tab.share_withdraw', { shareId, reason: 'Pas mon affaire' }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(app, holder.op('tab.share_withdraw', { shareId, reason: 'Le groupe s’est séparé' }));
    // Saisie hors ligne 20 s avant le retrait, reçue après lui (au-delà de 60 s, elle partirait « À vérifier »).
    const before = await apply(app, order(helper, tabId, new Date(Date.now() - 20_000)));
    expect(before.status).toBe('applied');
    const after = await apply(app, order(helper, tabId));
    expect(after.errorCode).toBe('RIGHT_DENIED');
    const again = await apply(app, holder.op('tab.share_withdraw', { shareId, reason: 'Encore' }));
    expect(again.errorCode).toBe('ALREADY_DONE');
    // Une nouvelle demande reste possible après le retrait.
    await ok(
      app,
      helper.op('tab.share_request', { shareId: newId(), tabId, note: 'Ils reviennent' }),
    );
  });
});
