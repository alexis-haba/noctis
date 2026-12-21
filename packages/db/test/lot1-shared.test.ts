// Lot 1 — compléments de la deuxième démonstration (Le Prestige, trois comptoirs, formule Standard) :
// facture partagée avec l'accord du titulaire (D50), encaissement par comptoir (D6), déclaration par code
// de secours rapprochée de la saisie signée d'origine (D45, D51).
import { operationRescueCode } from '@noctis/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyOperation } from '../src/engine/apply.ts';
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
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const [bar1, bar2] = [club.counters[0]!, club.counters[1]!];
const w1 = new Device(club.id, club.waiters[3]!);
const w2 = new Device(club.id, club.waiters[4]!);
const w3 = new Device(club.id, club.waiters[5]!);
const table = club.tables[2]!;
let n: Night;

const orderOn = (
  dev: Device,
  tab: { tabId: string; isNew: true; tableId?: string } | { tabId: string; isNew: false },
  counterId: string,
  key = 'skol',
  qty = 2,
) => {
  const lineId = newId();
  const env = dev.op('order.create', {
    orderId: newId(),
    nightId: n.nightId,
    counterId,
    tab,
    lines: [{ lineId, saleFormatId: product(club, key).formatId, qty }],
  });
  return { env, lineId };
};
const share = (tabId: string) =>
  sql<{
    status: string;
    requested_by: string;
    decided_by: string | null;
    decline_reason: string | null;
  }>(
    admin,
    'SELECT status, requested_by, decided_by, decline_reason FROM club.tab_share WHERE club_id = $1 AND tab_id = $2 ORDER BY requested_at',
    [club.id, tabId],
  );

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Deuxième démonstration');
});
afterAll(close);

describe('D50 — facture partagée avec l’accord du titulaire', () => {
  const tab = newId();
  let shareW2 = '';

  it('sans accord, un collègue ne commande pas sur la facture ; le silence ne suffit pas', async () => {
    await ok(app, orderOn(w1, { tabId: tab, isNew: true, tableId: table.id }, bar1.id).env);
    const denied = await apply(app, orderOn(w2, { tabId: tab, isNew: false }, bar1.id).env);
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    shareW2 = newId();
    await ok(
      app,
      w2.op('tab.share_request', { shareId: shareW2, tabId: tab, note: 'Même groupe' }),
    );
    // Demande en attente : toujours refusé.
    const silent = await apply(app, orderOn(w2, { tabId: tab, isNew: false }, bar1.id).env);
    expect(silent.errorCode).toBe('RIGHT_DENIED');
    // Une seule demande ouverte par serveur et par facture.
    const again = await apply(app, w2.op('tab.share_request', { shareId: newId(), tabId: tab }));
    expect(again.errorCode).toBe('ALREADY_DONE');
  });

  it('seul le titulaire répond : ni le gérant, ni le demandeur', async () => {
    const byGp = await apply(app, n.gp.op('tab.share_decide', { shareId: shareW2, accept: true }));
    expect(byGp.errorCode).toBe('RIGHT_DENIED');
    const bySelf = await apply(app, w2.op('tab.share_decide', { shareId: shareW2, accept: true }));
    expect(bySelf.errorCode).toBe('RIGHT_DENIED');
  });

  it('accord : le collègue commande, y compris à un autre comptoir ; chaque commande garde son serveur', async () => {
    await ok(app, w1.op('tab.share_decide', { shareId: shareW2, accept: true }));
    await ok(app, orderOn(w2, { tabId: tab, isNew: false }, bar2.id, 'coca', 3).env);
    const orders = await sql<{ waiter_member_id: string; counter_id: string }>(
      admin,
      'SELECT waiter_member_id, counter_id FROM club.service_order WHERE club_id = $1 AND tab_id = $2 ORDER BY number',
      [club.id, tab],
    );
    expect(orders).toEqual([
      { waiter_member_id: club.waiters[3], counter_id: bar1.id },
      { waiter_member_id: club.waiters[4], counter_id: bar2.id },
    ]);
    // Le titulaire reste le même ; l'accord est tracé (qui a demandé, qui a répondu).
    const t = await sql<{ holder_member_id: string }>(
      admin,
      'SELECT holder_member_id FROM club.tab WHERE club_id = $1 AND id = $2',
      [club.id, tab],
    );
    expect(t[0]?.holder_member_id).toBe(club.waiters[3]);
    expect((await share(tab))[0]).toMatchObject({
      status: 'accepted',
      requested_by: club.waiters[4],
      decided_by: club.waiters[3],
    });
  });

  it('refus motivé : le serveur ouvre une facture distincte sur la même table', async () => {
    const s = newId();
    await ok(app, w3.op('tab.share_request', { shareId: s, tabId: tab }));
    const noReason = await apply(app, w1.op('tab.share_decide', { shareId: s, accept: false }));
    expect(noReason.errorCode).toBe('VALIDATION');
    await ok(
      app,
      w1.op('tab.share_decide', { shareId: s, accept: false, reason: 'Autre groupe d’amis' }),
    );
    expect(
      (await apply(app, orderOn(w3, { tabId: tab, isNew: false }, bar1.id).env)).errorCode,
    ).toBe('RIGHT_DENIED');
    const own = newId();
    await ok(app, orderOn(w3, { tabId: own, isNew: true, tableId: table.id }, bar1.id).env);
    const tabs = await sql<{ c: number }>(
      admin,
      "SELECT count(*)::int AS c FROM club.tab WHERE club_id = $1 AND night_id = $2 AND table_id = $3 AND status = 'open'",
      [club.id, n.nightId, table.id],
    );
    expect(tabs[0]?.c).toBe(2);
    expect((await share(tab))[1]).toMatchObject({
      status: 'declined',
      decline_reason: 'Autre groupe d’amis',
    });
  });
});

describe('D6 — en Standard, chaque comptoir n’encaisse que ses lignes', () => {
  it('le comptoir 1 refuse une ligne du comptoir 2 ; il encaisse la sienne ; le serveur reçoit le reste', async () => {
    const tab = newId();
    const a = orderOn(w1, { tabId: tab, isNew: true, tableId: table.id }, bar1.id, 'skol', 2);
    const ra = await ok(app, a.env);
    const b = orderOn(w1, { tabId: tab, isNew: false }, bar2.id, 'coca', 1);
    const rb = await ok(app, b.env);
    await acceptAndDeliver(app, n, bar1.id, a.lineId, 2);
    await acceptAndDeliver(app, n, bar2.id, b.lineId, 1);
    const price = (r: typeof ra) =>
      (r.result['lines'] as { unitPriceFg: number }[])[0]!.unitPriceFg;
    const bar1Dev = n.managerDevices.get(bar1.id)!;
    const cross = await apply(
      app,
      bar1Dev.op('payment.record', {
        paymentId: newId(),
        tabId: tab,
        method: 'cash',
        amountFg: price(rb),
        allocations: [{ lineId: b.lineId, amountFg: price(rb) }],
      }),
    );
    expect(cross.errorCode).toBe('RIGHT_DENIED');
    expect(cross.result['key']).toBe('s63.encaisser_pour_plusieurs_comptoirs');
    await ok(
      app,
      bar1Dev.op('payment.record', {
        paymentId: newId(),
        tabId: tab,
        method: 'cash',
        amountFg: price(ra) * 2,
        allocations: [{ lineId: a.lineId, amountFg: price(ra) * 2 }],
      }),
    );
    // Le serveur titulaire peut recevoir la part du comptoir 2 (il la déposera à ce comptoir).
    await ok(
      app,
      w1.op('payment.record', {
        paymentId: newId(),
        tabId: tab,
        method: 'cash',
        amountFg: price(rb),
        allocations: [{ lineId: b.lineId, amountFg: price(rb) }],
      }),
    );
  });
});

describe('D45/D51 — déclaration par code de secours', () => {
  const declaration = (dev: Device, code: string, kind: string, amountFg?: number) =>
    dev.op('rescue.declare', {
      declarationId: newId(),
      nightId: n.nightId,
      code,
      kind,
      ...(amountFg ? { amountFg } : {}),
    });
  const state = async (id: string) =>
    (
      await sql<{
        status: string;
        review_reason: string | null;
        matched_operation_id: string | null;
      }>(
        admin,
        'SELECT status, review_reason, matched_operation_id FROM club.rescue_declaration WHERE club_id = $1 AND id = $2',
        [club.id, id],
      )
    )[0];

  it('déclarée avant l’arrivée de la saisie : en attente, puis rapprochée, sans aucun effet propre', async () => {
    const original = orderOn(w1, { tabId: newId(), isNew: true, tableId: table.id }, bar1.id).env;
    const code = await operationRescueCode(club.id, original.id);
    const bar1Dev = n.managerDevices.get(bar1.id)!;
    const d = declaration(bar1Dev, code, 'order');
    const r = await ok(app, d);
    expect(r.result['status']).toBe('pending');
    const id = (d.payload as { declarationId: string }).declarationId;
    // Aucune commande créée par la déclaration elle-même.
    const orders = await sql<{ c: number }>(
      admin,
      'SELECT count(*)::int AS c FROM club.service_order WHERE club_id = $1 AND operation_id = $2',
      [club.id, d.id],
    );
    expect(orders[0]?.c).toBe(0);
    await ok(app, original);
    expect(await state(id)).toEqual({
      status: 'matched',
      review_reason: null,
      matched_operation_id: original.id,
    });
    const stored = await sql<{ rescue_code: string }>(
      admin,
      'SELECT rescue_code FROM club.operation WHERE club_id = $1 AND id = $2',
      [club.id, original.id],
    );
    expect(stored[0]?.rescue_code).toBe(code);
  });

  it('nature ou montant différents : « À vérifier », jamais corrigé en silence', async () => {
    const tab = newId();
    const o = orderOn(w1, { tabId: tab, isNew: true, tableId: table.id }, bar1.id, 'eau', 1);
    const ro = await ok(app, o.env);
    await acceptAndDeliver(app, n, bar1.id, o.lineId, 1);
    const price = (ro.result['lines'] as { unitPriceFg: number }[])[0]!.unitPriceFg;
    const pay = w1.op('payment.record', {
      paymentId: newId(),
      tabId: tab,
      method: 'cash',
      amountFg: price,
      allocations: [{ lineId: o.lineId, amountFg: price }],
    });
    await ok(app, pay);
    const code = await operationRescueCode(club.id, pay.id);
    const wrongAmount = declaration(n.gp, code, 'payment', price + 5_000);
    const r1 = await ok(app, wrongAmount);
    expect(r1.result).toMatchObject({ status: 'to_review', reason: 'amount_mismatch' });
    const wrongKind = declaration(n.gp, code, 'cash_handover');
    expect((await ok(app, wrongKind)).result).toMatchObject({
      status: 'to_review',
      reason: 'kind_mismatch',
    });
    const right = declaration(n.gp, code, 'payment', price);
    expect((await ok(app, right)).result).toMatchObject({ status: 'matched' });
    // Une seule saisie d'origine, un seul encaissement : les déclarations n'en créent aucun.
    const pays = await sql<{ c: number }>(
      admin,
      'SELECT count(*)::int AS c FROM club.payment WHERE club_id = $1 AND tab_id = $2',
      [club.id, tab],
    );
    expect(pays[0]?.c).toBe(1);
  });

  it('saisie d’origine jamais arrivée : « À vérifier » à la fin du service', async () => {
    const lost = orderOn(w2, { tabId: newId(), isNew: true, tableId: table.id }, bar2.id).env;
    const d = declaration(n.gp, await operationRescueCode(club.id, lost.id), 'order');
    await ok(app, d);
    await ok(app, n.gp.op('night.end_service', { nightId: n.nightId }));
    const id = (d.payload as { declarationId: string }).declarationId;
    expect(await state(id)).toMatchObject({ status: 'to_review', review_reason: 'missing' });
  });
});

describe('D41 (étape 1.9) — consignes de soirée', () => {
  it('consigne simple pour tous ; consigne prioritaire réservée aux responsables', async () => {
    const simple = newId();
    await ok(
      app,
      w1.op('memo.create', { memoId: simple, body: 'Glace au Bar 2', nightId: n.nightId }),
    );
    const denied = await apply(
      app,
      w1.op('memo.create', { memoId: newId(), body: 'Fermeture du Bar 3', priority: true }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    const urgent = newId();
    await ok(
      app,
      n.gp.op('memo.create', {
        memoId: urgent,
        body: 'Contrôle d’identité à l’entrée dès 23 h',
        nightId: n.nightId,
        priority: true,
      }),
    );
    const rows = await sql<{ id: string; priority: boolean }>(
      admin,
      'SELECT id, priority FROM club.memo WHERE club_id = $1 AND id = ANY($2::uuid[])',
      [club.id, [simple, urgent]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.priority]))).toEqual({
      [simple]: false,
      [urgent]: true,
    });
  });
});

// Finalisation du Lot 1 : critères D43, S36 et S75 prouvés au niveau du moteur.
describe('D43 / S36 / S75 — transmettre n’est pas valider ; un QR relu ne crée rien de plus', () => {
  beforeAll(async () => {
    n = await openNight(app, admin, club, 'Finalisation du Lot 1'); // la précédente a fini son service
  });
  const relay = (env: ReturnType<typeof orderOn>['env'], by: string) =>
    applyOperation(app, { ...env, source: 'qr' }, { relayedBy: by });
  const lineRow = async (lineId: string) =>
    (
      await sql<{ status: string; delivered_qty: number; reserved_qty: number }>(
        admin,
        'SELECT status, delivered_qty, reserved_qty FROM club.order_line WHERE club_id = $1 AND id = $2',
        [club.id, lineId],
      )
    )[0];

  it('D43 : un serveur transmet la commande d’un collègue ; il ne peut ni l’accepter ni la remettre', async () => {
    const o = orderOn(w1, { tabId: newId(), isNew: true, tableId: table.id }, bar1.id, 'skol', 1);
    const r = await relay(o.env, club.waiters[4]!);
    expect(r.status).toBe('applied');
    // Appliquée au nom de son auteur, arrivée par QR.
    const [order] = await sql<{ waiter_member_id: string; source: string }>(
      admin,
      `SELECT c.waiter_member_id, op.source FROM club.service_order c
         JOIN club.operation op ON op.club_id = c.club_id AND op.id = c.operation_id
        WHERE c.club_id = $1 AND op.id = $2`,
      [club.id, o.env.id],
    );
    expect(order).toEqual({ waiter_member_id: club.waiters[3], source: 'qr' });
    // Le serveur qui a transmis ne valide rien : acceptation et remise refusées.
    const accept = await apply(
      app,
      w2.op('line.decide', { decisions: [{ lineId: o.lineId, accept: true }] }),
    );
    expect(accept.errorCode).toBe('RIGHT_DENIED');
    expect((await lineRow(o.lineId))?.status).toBe('pending');
    // Le gérant du comptoir, lui, valide.
    await acceptAndDeliver(app, n, bar1.id, o.lineId, 1);
    expect((await lineRow(o.lineId))?.status).toBe('delivered');
  });

  it('S36 : deux lectures du même QR → 1 commande ; la lecture ne vaut pas remise', async () => {
    const o = orderOn(w1, { tabId: newId(), isNew: true, tableId: table.id }, bar1.id, 'skol', 2);
    const first = await relay(o.env, club.waiters[4]!);
    const second = await relay(o.env, n.managerDevices.get(bar1.id)!.memberId);
    expect(first.status).toBe('applied');
    expect(second.replay).toBe(true);
    const [c] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND operation_id = $2',
      [club.id, o.env.id],
    );
    expect(c?.n).toBe(1);
    expect(await lineRow(o.lineId)).toEqual({
      status: 'pending',
      delivered_qty: 0,
      reserved_qty: 0,
    });
  });

  it('S75 : double clic et renvoi → 1 commande ; deux commandes identiques voulues → 2', async () => {
    const tab = newId();
    const a = orderOn(w1, { tabId: tab, isNew: true, tableId: table.id }, bar1.id, 'skol', 1);
    await ok(app, a.env);
    expect((await apply(app, a.env)).replay).toBe(true); // double clic
    expect((await apply(app, a.env)).replay).toBe(true); // renvoi après coupure
    const b = orderOn(w1, { tabId: tab, isNew: false }, bar1.id, 'skol', 1); // même contenu, voulu
    await ok(app, b.env);
    const [c] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.service_order WHERE club_id = $1 AND tab_id = $2',
      [club.id, tab],
    );
    expect(c?.n).toBe(2);
  });
});
