// Coupures Internet prolongées (5 min, 30 min, 3 h). La règle des 60 s (double contrôle à la réception) ne met en
// quarantaine que les saisies dont le droit a réellement été perdu ; les commandes légitimes passent. Accords,
// retraits et synchronisations dans différents ordres.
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
let n: Night;
const ago = (ms: number) => new Date(Date.now() - ms);
const MIN = 60_000;

const order = (d: Device, tab: { tabId: string; isNew: boolean }, at: Date, table = 5) =>
  d.op(
    'order.create',
    {
      orderId: newId(),
      nightId: n.nightId,
      counterId: bar1.id,
      tab: tab.isNew
        ? { tabId: tab.tabId, isNew: true, tableId: club.tables[table]!.id }
        : { tabId: tab.tabId, isNew: false },
      lines: [{ lineId: newId(), saleFormatId: product(club, 'skol').formatId, qty: 1 }],
    },
    { at, offline: true },
  );

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Coupures prolongées', ago(4 * 60 * MIN));
});
afterAll(close);

describe.each([
  ['5 minutes', 5 * MIN],
  ['30 minutes', 30 * MIN],
  ['3 heures', 180 * MIN],
])('coupure de %s', (_label, D) => {
  // Un téléphone par personne et par cas : l'heure de chaque téléphone avance toujours.
  const holder = new Device(club.id, club.waiters[3]!);
  const helper = new Device(club.id, club.waiters[4]!);
  const manager = new Device(club.id, club.managers[0]!);
  const gp = new Device(club.id, club.headManager);
  const t1 = newId();
  const t2 = newId();
  const t3 = newId();
  const shareId = newId();

  it('commandes sur sa facture et sur une facture partagée avant la coupure : appliquées', async () => {
    await ok(app, order(holder, { tabId: t1, isNew: true }, ago(D + 3 * MIN)));
    await ok(app, order(holder, { tabId: t2, isNew: true }, ago(D + 3 * MIN), 6));
    await ok(app, order(holder, { tabId: t3, isNew: true }, ago(D + 3 * MIN), 7));
    await ok(app, helper.op('tab.share_request', { shareId, tabId: t1 }, { at: ago(D + 2 * MIN) }));
    await ok(app, holder.op('tab.share_decide', { shareId, accept: true }, { at: ago(D + MIN) }));
    // Pendant la coupure.
    expect(
      (await apply(app, order(holder, { tabId: t1, isNew: false }, ago(D * 0.8)))).status,
    ).toBe('applied');
    expect(
      (await apply(app, order(helper, { tabId: t1, isNew: false }, ago(D * 0.7)))).status,
    ).toBe('applied');
  });

  it('retrait à la reconnexion : saisies antérieures appliquées, saisie postérieure refusée', async () => {
    const before = order(helper, { tabId: t1, isNew: false }, ago(D * 0.6));
    await ok(app, holder.op('tab.share_withdraw', { shareId, reason: 'Groupe séparé' }));
    expect((await apply(app, before)).status).toBe('applied');
    const after = await apply(
      app,
      order(new Device(club.id, club.waiters[4]!), { tabId: t1, isNew: false }, new Date()),
    );
    expect(after).toMatchObject({ status: 'quarantined', errorCode: 'RIGHT_DENIED' });
  });

  it('accord consigné hors ligne : commande reçue avant lui rejouée ; reçue après lui appliquée', async () => {
    const early = await apply(app, order(helper, { tabId: t2, isNew: false }, ago(D * 0.4)));
    expect(early).toMatchObject({ status: 'quarantined', errorCode: 'RIGHT_DENIED' });
    await ok(
      app,
      manager.op(
        'tab.share_record',
        { shareId: newId(), tabId: t2, requestedBy: club.waiters[4]!, note: 'Accord devant moi' },
        { at: ago(D * 0.5), offline: true },
      ),
    );
    await ok(
      app,
      gp.op('quarantine.resolve', {
        operationId: early.id,
        resolution: 'applied',
        note: 'Accord consigné avant la commande',
      }),
    );
    expect(
      (await apply(app, order(helper, { tabId: t2, isNew: false }, ago(D * 0.3)))).status,
    ).toBe('applied');
  });

  it('retrait saisi hors ligne, reçu après une commande acceptée : sans effet rétroactif', async () => {
    // Autres téléphones : ceux des cas précédents ont déjà saisi à l'heure de la reconnexion.
    const holder = new Device(club.id, club.waiters[3]!);
    const helper = new Device(club.id, club.waiters[4]!);
    const s3 = newId();
    await ok(
      app,
      helper.op('tab.share_request', { shareId: s3, tabId: t3 }, { at: ago(D * 0.25) }),
    );
    await ok(
      app,
      holder.op('tab.share_decide', { shareId: s3, accept: true }, { at: ago(D * 0.2) }),
    );
    const withdraw = holder.op(
      'tab.share_withdraw',
      { shareId: s3, reason: 'Retrait saisi pendant la coupure' },
      { at: ago(D * 0.15), offline: true },
    );
    // La commande du collègue arrive la première : l'accord est en vigueur, elle est acceptée.
    await ok(app, order(helper, { tabId: t3, isNew: false }, ago(D * 0.1)));
    await ok(app, withdraw);
    const [row] = await sql<{ w: Date }>(
      admin,
      'SELECT withdrawn_at AS w FROM club.tab_share WHERE club_id = $1 AND id = $2',
      [club.id, s3],
    );
    expect(row!.w.getTime()).toBeGreaterThan(ago(D * 0.1 + 1000).getTime());
    const lines = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND tab_id = $2 AND waiter_member_id = $3`,
      [club.id, t3, club.waiters[4]!],
    );
    expect(lines[0]?.n).toBe(1);
  });
});
