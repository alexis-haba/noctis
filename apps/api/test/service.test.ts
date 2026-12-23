// Lot 1 : vue de service (GET /club/service) et réveil des appareils (GET /club/service/wait).
// Visibilité : le serveur voit ses factures en détail et seulement l'occupation des tables des collègues ;
// le comptoir et la supervision voient tout. Les capacités ne font que masquer : le moteur revérifie.
import type { ServiceSnapshot } from '@noctis/sync/service';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, Device, fx, loginToClub, newId, startApp, type TestApp } from './helpers.ts';

let t: TestApp;
const club = fx.clubs.baobab;
const counter = club.counters[0]!;
const vip = club.tables.find((x) => x.vip)!;
type S = Awaited<ReturnType<typeof loginToClub>>;
let gp: S;
let owner: S;
let w1: S;
let w2: S;
const dev = (s: S) => new Device(s.clubId, s.memberId, s.deviceId);
let gpDev: Device;
let ownerDev: Device;
let w1Dev: Device;
let w2Dev: Device;

async function send(s: S, op: unknown) {
  const r = await call(t, 'POST', '/club/operations', {
    token: s.accessToken,
    body: { operations: [op] },
  });
  const res = (r.body['results'] as { status: string; errorCode: string | null }[])[0]!;
  expect(res.status, JSON.stringify(r.body)).toBe('applied');
}
async function snap(s: S): Promise<ServiceSnapshot> {
  const r = await call(t, 'GET', '/club/service', { token: s.accessToken });
  expect(r.status).toBe(200);
  return r.body as unknown as ServiceSnapshot;
}

beforeAll(async () => {
  t = await startApp();
  gp = await loginToClub(t, 'baobab', club.headManager);
  owner = await loginToClub(t, 'baobab', club.owner);
  w1 = await loginToClub(t, 'baobab', club.waiters[0]!);
  w2 = await loginToClub(t, 'baobab', club.waiters[1]!);
  gpDev = dev(gp);
  ownerDev = dev(owner);
  w1Dev = dev(w1);
  w2Dev = dev(w2);
  const running = await t.admin.query<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [club.id],
  );
  for (const r of running.rows) await send(gp, gpDev.op('night.end_service', { nightId: r.id }));
});
afterAll(async () => {
  await t.close();
});

describe('vue de service', () => {
  let nightId = '';
  const tab1 = newId();
  const tab2 = newId();
  const line1 = newId();

  it('sans soirée : le serveur désigné peut ouvrir, pas un serveur ordinaire', async () => {
    expect((await snap(w1)).caps.openNight).toBe(false);
    await send(
      owner,
      ownerDev.op('mission.assign', {
        missionId: newId(),
        memberId: club.waiters[0]!,
        kind: 'opening',
        validFrom: new Date(Date.now() - 60_000).toISOString(),
        validTo: new Date(Date.now() + 3600_000).toISOString(),
        reason: 'Ouverture de la soirée',
      }),
    );
    const s = await snap(w1);
    // La soirée précédente (service terminé) reste suivie jusqu'à sa clôture ; aucune n'est en exploitation.
    expect(s.night?.status ?? null).not.toBe('operating');
    expect(s.caps.openNight).toBe(true);
    expect(s.me.missions).toContain('opening');
    expect((await snap(w2)).caps.openNight).toBe(false);
    // Catalogue lu en base : tarif général et tarif du carré VIP.
    const skol = s.catalog.find((c) => c.name.startsWith('Skol'))!;
    expect(skol.prices).toEqual(
      expect.arrayContaining([
        { scope: 'general', scopeId: null, priceFg: 15_000 },
        { scope: 'vip', scopeId: expect.any(String) as unknown, priceFg: 20_000 },
      ]),
    );
    expect(s.tables).toHaveLength(club.tables.length);
  });

  it('ouverture, prise de poste, commandes de deux serveurs sur la même table VIP', async () => {
    nightId = newId();
    await send(
      w1,
      w1Dev.op('night.open', { nightId, label: 'Vendredi', openingMode: 'designated_waiter' }),
    );
    const before = await snap(gp);
    expect(before.night?.openingMode).toBe('designated_waiter');
    expect(before.caps.openShift).toBe(true);
    expect(before.caps.counter).toBe(false);
    await send(
      gp,
      gpDev.op('shift.open', {
        shiftId: newId(),
        nightId,
        counterId: counter.id,
        holderMemberId: club.headManager,
        kind: 'regular',
      }),
    );
    const skol = club.products.find((p) => p.key === 'skol')!;
    const coca = club.products.find((p) => p.key === 'coca')!;
    await send(
      w1,
      w1Dev.op('order.create', {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        tab: {
          tabId: tab1,
          isNew: true,
          tableId: vip.id,
          customerLabel: 'Client en chemise blanche',
        },
        lines: [{ lineId: line1, saleFormatId: skol.formatId, qty: 2 }],
      }),
    );
    await send(
      w2,
      w2Dev.op('order.create', {
        orderId: newId(),
        nightId,
        counterId: counter.id,
        tab: { tabId: tab2, isNew: true, tableId: vip.id },
        lines: [{ lineId: newId(), saleFormatId: coca.formatId, qty: 1 }],
      }),
    );
    const g = await snap(gp);
    expect(g.caps.counter).toBe(true);
    expect(g.myShift?.counterId).toBe(counter.id);
    expect(g.lines.filter((l) => l.status === 'pending')).toHaveLength(2);
    expect(g.tabs.filter((x) => x.tableId === vip.id && x.detail)).toHaveLength(2);
    expect(g.supervision?.occupiedTables).toBe(1);
    expect(g.supervision?.pendingLines).toBe(2);

    const s1 = await snap(w1);
    const mine = s1.tabs.find((x) => x.id === tab1)!;
    const theirs = s1.tabs.find((x) => x.id === tab2)!;
    expect(mine).toMatchObject({ detail: true, pendingFg: 2 * 20_000, holderId: w1.memberId });
    // La facture du collègue : occupation de la table seulement, sans lignes ni montants.
    expect(theirs).toMatchObject({ detail: false, pendingFg: 0, tableId: vip.id });
    expect(s1.lines.every((l) => l.tabId === tab1)).toBe(true);
    expect(s1.supervision).toBeNull();
    expect(s1.caps.counter).toBe(false);
  });

  it('acceptation, remise, paiement au comptoir : montants et états à jour', async () => {
    await send(gp, gpDev.op('line.decide', { decisions: [{ lineId: line1, accept: true }] }));
    await send(
      gp,
      gpDev.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: line1, qty: 2 }] }),
    );
    await send(
      gp,
      gpDev.op('payment.record', {
        paymentId: newId(),
        tabId: tab1,
        method: 'cash',
        amountFg: 40_000,
        allocations: [{ lineId: line1, amountFg: 40_000 }],
      }),
    );
    const s1 = await snap(w1);
    const line = s1.lines.find((l) => l.lineId === line1)!;
    expect(line).toMatchObject({ status: 'delivered', deliveredQty: 2, paidFg: 40_000 });
    expect(line.decidedByName).toBeTruthy();
    expect(s1.tabs.find((x) => x.id === tab1)).toMatchObject({ billedFg: 40_000, dueFg: 0 });
    const o = await snap(owner);
    expect(o.caps.supervise).toBe(true);
    expect(o.supervision?.salesFg).toBe(40_000);
    expect(o.supervision?.drawersFg).toBe(40_000);
    // Étape 1.8 : synthèse par comptoir et par serveur de la commande (provisoire, lecture seule).
    const c = o.supervision?.counters.find((x) => x.counterId === counter.id);
    expect(c).toMatchObject({ open: true, salesFg: 40_000, drawerFg: 40_000, pendingLines: 1 });
    const ws = o.supervision?.waiters.find((w) => w.memberId === w1.memberId);
    expect(ws).toMatchObject({ orders: 1, billedFg: 40_000 });
    expect(o.supervision?.transfersPending).toBe(0);
  });

  it('accepté non remis : prévisionnel, jamais compté dans les ventes ni le reste à encaisser servi', async () => {
    const g = await snap(gp);
    const cocaLine = g.lines.find((l) => l.tabId === tab2)!;
    await send(
      gp,
      gpDev.op('line.decide', { decisions: [{ lineId: cocaLine.lineId, accept: true }] }),
    );
    const o = await snap(owner);
    const sup = o.supervision!;
    // Recoupement indépendant : ventes du registre = boissons remises recalculées depuis les lignes.
    expect(sup.servedFg).toBe(sup.salesFg);
    expect(sup.salesFg).toBe(40_000);
    expect(sup.servedDueFg).toBe(0);
    expect(sup.reservedFg).toBe(cocaLine.unitPriceFg * cocaLine.qty);
    const c = sup.counters.find((x) => x.counterId === counter.id)!;
    expect(c).toMatchObject({ salesFg: 40_000, servedDueFg: 0, reservedFg: sup.reservedFg });
    // Le reste dû total garde l'ancienne définition (servi + réservé) : jamais affiché comme « à encaisser ».
    expect(c.dueFg).toBe(c.servedDueFg + c.reservedFg);
    const gp2 = await snap(gp);
    expect(gp2.myCounter).toMatchObject({ toCollectFg: 0, reservedFg: sup.reservedFg });
  });

  it('planches 08 à 10 : stock du comptoir, journal des relèves, contrôles de clôture réservés au gérant principal', async () => {
    const g = await snap(gp);
    // Stock au comptoir tenu : physique = libre + réservé (planche 04 / 08).
    const coca = g.catalog.find((c) => c.stockHere && c.stockHere.reserved > 0)!;
    expect(coca.stockHere!.reserved).toBeGreaterThan(0);
    expect(g.counterStock?.locations.length).toBeGreaterThan(0);
    expect(g.handovers).toEqual([]);
    // Le serveur ne voit ni le stock du comptoir ni les relèves.
    const w = await snap(w1);
    expect(w.counterStock).toBeUndefined();
    const denied = await call(t, 'GET', '/club/closing', { token: w1.accessToken });
    expect(denied.status).toBe(403);
    const r = await call(t, 'GET', '/club/closing', { token: gp.accessToken });
    expect(r.status).toBe(200);
    const v = r.body as {
      counters: { id: string; open: boolean; count: unknown }[];
      controls: Record<string, number>;
      caps: Record<string, boolean>;
      blockers: Record<string, number>;
      variances: unknown[];
      late: unknown[];
      orphanLines: unknown[];
      quarantine: unknown[];
    };
    expect(v.counters.find((c) => c.id === counter.id)).toMatchObject({ open: true, count: null });
    // Une ligne acceptée non remise et une encore en attente bloquent la clôture (contrôle affiché).
    expect(v.controls['linesOpen']).toBeGreaterThan(0);
    expect(v.controls['lateCash']).toBe(0);
    // D74 : clôture définitive seulement après la provisoire ; le gérant principal arbitre les écarts.
    expect(v.caps).toEqual({
      endService: true,
      closeProvisional: false,
      closeFinal: false,
      arbitrate: true,
      consolidate: true,
      collectSafe: true,
    });
    expect(v.blockers['openShifts']).toBeGreaterThan(0);
    expect(v.blockers['linesOpen']).toBeGreaterThan(0);
    expect(v.orphanLines).toEqual([]);
    expect(v.quarantine).toEqual([]);
    expect(Array.isArray(v.variances) && Array.isArray(v.late)).toBe(true);
    // D83 : le reste dû est compté (encaisser ou qualifier) ; pas encore bloquant tant que le service court.
    expect(typeof v.blockers['unpaidTabs']).toBe('number');
  });

  it('D82 : soirées à traiter (paginées, réservées) ; clôture d’une soirée choisie', async () => {
    expect((await call(t, 'GET', '/club/interventions', { token: w1.accessToken })).status).toBe(
      403,
    );
    // Taille bornée à 100 (pagination).
    expect(
      (
        (await call(t, 'GET', '/club/interventions?size=500', { token: gp.accessToken })).body as {
          size: number;
        }
      ).size,
    ).toBe(100);
    for (const s of [gp, owner]) {
      const r = await call(t, 'GET', '/club/interventions?page=1&size=5', { token: s.accessToken });
      expect(r.status).toBe(200);
      const b = r.body as {
        total: number;
        page: number;
        size: number;
        nights: { id: string; status: string }[];
      };
      expect(b).toMatchObject({ page: 1, size: 5 });
      expect(b.nights.length).toBeLessThanOrEqual(5);
      expect(b.total).toBeGreaterThanOrEqual(b.nights.length);
      for (const x of b.nights) expect(x.status).not.toBe('operating');
    }
    const cur = (await call(t, 'GET', '/club/closing', { token: gp.accessToken })).body as {
      night: { id: string };
    };
    const chosen = await call(t, 'GET', `/club/closing?nightId=${cur.night.id}`, {
      token: gp.accessToken,
    });
    expect((chosen.body as { night: { id: string } }).night.id).toBe(cur.night.id);
    expect(
      (await call(t, 'GET', '/club/closing?nightId=abc', { token: gp.accessToken })).status,
    ).toBe(404);
    // Soirée inconnue ou d'un autre établissement (RLS) : aucune soirée présentée.
    const other = await call(t, 'GET', `/club/closing?nightId=${newId()}`, {
      token: gp.accessToken,
    });
    expect((other.body as { night: unknown }).night).toBeNull();
  });

  it('S67 (Lot 2) : contributions par auteur, total exact ; le serveur ne voit que sa part', async () => {
    type C = {
      scope: string;
      totalSalesFg: number;
      members: { memberId: string; salesFg: number; directSalesFg: number; deliveredQty: number }[];
    };
    const all = (await call(t, 'GET', '/club/contributions', { token: gp.accessToken })).body as C;
    expect(all.scope).toBe('all');
    expect(all.members.reduce((a, m) => a + m.salesFg + m.directSalesFg, 0)).toBe(all.totalSalesFg);
    const mine = (await call(t, 'GET', '/club/contributions', { token: w1.accessToken })).body as C;
    expect(mine.scope).toBe('own');
    expect(mine.members.every((m) => m.memberId === w1.memberId)).toBe(true);
    const bad = await call(t, 'GET', '/club/contributions?nightId=pas-un-id', {
      token: gp.accessToken,
    });
    expect(bad.status).toBe(404);
  });
});

describe('D74 · relève à l’aveugle', () => {
  it('aucun montant visible avant les deux comptages, puis comptages révélés ; caisse entrante au reçu', async () => {
    const pc = fx.clubs.prestige;
    const pgp = await loginToClub(t, 'prestige', pc.headManager);
    const mgr = await loginToClub(t, 'prestige', pc.managers[0]!);
    const pOwner = await loginToClub(t, 'prestige', pc.owner);
    const g = dev(pgp);
    const running = await t.admin.query<{ id: string }>(
      "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
      [pc.id],
    );
    for (const r of running.rows) await send(pgp, g.op('night.end_service', { nightId: r.id }));
    const nightId = newId();
    await send(pgp, g.op('night.open', { nightId, label: 'Relève', openingMode: 'manager' }));
    const from = newId();
    await send(
      pgp,
      g.op('shift.open', {
        shiftId: from,
        nightId,
        counterId: pc.counters[0]!.id,
        holderMemberId: pc.headManager,
        kind: 'regular',
      }),
    );
    const transferId = newId();
    await send(
      pgp,
      g.op('shift.handover', {
        handoverId: newId(),
        fromShiftId: from,
        toShiftId: newId(),
        incomingMemberId: mgr.memberId,
        cashCountId: newId(),
        countedCashFg: 5_000,
        transferId,
        kind: 'normal',
      }),
    );
    for (const who of [mgr, pgp, pOwner]) {
      const v = await snap(who);
      expect(v.transfers.find((x) => x.id === transferId)).toMatchObject({
        blind: true,
        amountDeclaredFg: 0,
      });
      expect(v.handovers?.[0]).toMatchObject({ blind: true, outgoingCountFg: 0 });
    }
    await send(mgr, dev(mgr).op('money.transfer.confirm', { transferId, amountReceivedFg: 3_000 }));
    const after = await snap(mgr);
    expect(after.handovers?.[0]).toMatchObject({
      blind: false,
      expectedFg: 0,
      outgoingCountFg: 5_000,
      incomingCountFg: 3_000,
    });
    expect(after.myCounter?.drawerFg).toBe(3_000);
    await send(pgp, g.op('night.end_service', { nightId }));
  });
});

describe('réveil des appareils', () => {
  it('l’attente se termine dès qu’une écriture change le tampon', async () => {
    const first = await call(t, 'GET', '/club/service/wait?stamp=0.0', { token: w1.accessToken });
    const stamp = first.body['stamp'] as string;
    expect(first.body['changed']).toBe(true);
    const started = Date.now();
    const waiting = call(t, 'GET', `/club/service/wait?stamp=${stamp}`, {
      token: w1.accessToken,
    });
    await new Promise((r) => setTimeout(r, 300));
    await send(
      gp,
      gpDev.op('area.save', { areaId: newId(), name: 'Terrasse haute', sort: 5, active: true }),
    );
    const r = await waiting;
    expect(r.body['changed']).toBe(true);
    expect(r.body['stamp']).not.toBe(stamp);
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
