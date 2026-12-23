// Lot 3 · 3.3 (S10, S28, S33, S43, FIN-01) : transferts, contrôle des restes à la reprise, rapprochement des écarts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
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
const club = fx.clubs.prestige;
const guinness = product(club, 'guinness');
const coca = product(club, 'coca');
const malta = product(club, 'malta');
const ct = club.counters.find((c) => c.holder !== club.headManager) ?? club.counters[1]!;
const other = club.counters.find((c) => c.id !== ct.id)!;
const storeroom = club.storerooms[0]!;
let n1: Night;
let n2: Night;

const free = (loc: string, productId: string) =>
  balanceOf(admin, club.id, 'stock_free', { location_id: loc, product_id: productId });
const unexplained = (loc: string, productId: string) =>
  balanceOf(admin, club.id, 'stock_unexplained', { location_id: loc, product_id: productId });

const receive = (
  n: Night,
  dev: Device,
  loc: string,
  productId: string,
  qty: number,
  cost: number,
) =>
  ok(
    app,
    dev.op('stock.receive', {
      receiptId: newId(),
      locationId: loc,
      lines: [{ productId, qty, unitCostFg: cost }],
    }),
  ).then(() => n);

const count = (
  dev: Device,
  loc: string,
  kind: 'opening' | 'closing' | 'spot',
  lines: { productId: string; countedQty: number }[],
) => dev.op('stock.count', { countId: newId(), locationId: loc, kind, lines });

const variancesOf = (countId: string) =>
  sql<{ id: string; night_id: string; qty: number; status: string }>(
    admin,
    'SELECT id, night_id, qty, status FROM club.stock_variance WHERE club_id = $1 AND source_id = $2',
    [club.id, countId],
  );

beforeAll(async () => {
  n1 = await openNight(app, admin, club, '3.3 veille');
  const dev = n1.managerDevices.get(ct.id)!;
  // La veille : on clôture l'étagère avec 35 Guinness, 25 Coca (S33, S43).
  await receive(n1, dev, ct.shelfId, guinness.id, 40, guinness.unitCostFg);
  await receive(n1, dev, ct.shelfId, coca.id, 30, coca.unitCostFg);
  await ok(
    app,
    count(dev, ct.shelfId, 'closing', [
      { productId: guinness.id, countedQty: 35 },
      { productId: coca.id, countedQty: 25 },
    ]),
  );
  expect(await free(ct.shelfId, guinness.id)).toBe(35);
  n2 = await openNight(app, admin, club, '3.3 reprise');
});
afterAll(close);

describe('3.3 · contrôle des restes à la reprise (S33, S43, FIN-01)', () => {
  it('S33 : 35 laissées, 33 trouvées → −2 sur la soirée précédente ; +24 apportées → 57', async () => {
    const dev = n2.managerDevices.get(ct.id)!;
    const op = count(dev, ct.shelfId, 'opening', [
      { productId: guinness.id, countedQty: 33 },
      { productId: coca.id, countedQty: 23 },
    ]);
    await ok(app, op);
    const vs = await variancesOf((op.payload as { countId: string }).countId);
    // S43 : 25 attendues, 23 trouvées → l'écart de 2 reste rattaché à l'ancienne soirée.
    expect(vs.map((v) => [v.qty, v.night_id, v.status]).sort()).toEqual(
      [
        [-2, n1.nightId, 'to_review'],
        [-2, n1.nightId, 'to_review'],
      ].sort(),
    );
    const [tx] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.ledger_tx WHERE club_id = $1 AND kind = 'stock_count_variance'
        AND operation_id = $2 AND night_id = $3`,
      [club.id, op.id, n1.nightId],
    );
    expect(tx?.n).toBe(2);
    // FIN-01 : le reste confirmé (33) devient la base ; l'apport de 24 s'ajoute ensuite.
    await receive(n2, dev, ct.shelfId, guinness.id, 24, guinness.unitCostFg);
    expect(await free(ct.shelfId, guinness.id)).toBe(57);
  });

  it('un seul contrôle par emplacement et par soirée ; jamais après un mouvement', async () => {
    const dev = n2.managerDevices.get(ct.id)!;
    const again = await apply(
      app,
      count(dev, ct.shelfId, 'opening', [{ productId: guinness.id, countedQty: 57 }]),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
    const od = n2.managerDevices.get(other.id)!;
    await receive(n2, od, other.shelfId, malta.id, 5, malta.unitCostFg);
    const late = await apply(
      app,
      count(od, other.shelfId, 'opening', [{ productId: malta.id, countedQty: 5 }]),
    );
    expect(late.errorCode).toBe('VALIDATION');
    expect(late.result['message']).toMatch(/avant tout nouveau mouvement/);
  });
});

describe('3.3 · transfert et rapprochement (S10, S28)', () => {
  it('S10 : 24 du magasin vers le bar, total inchangé, aucune vente', async () => {
    await receive(n2, n2.gp, storeroom, malta.id, 48, malta.unitCostFg);
    const before = (await free(storeroom, malta.id)) + (await free(ct.shelfId, malta.id));
    const transferId = newId();
    const holder = n2.managerDevices.get(ct.id)!;
    await ok(
      app,
      holder.op('stock.transfer.send', {
        transferId,
        productId: malta.id,
        fromLocationId: storeroom,
        toLocationId: ct.shelfId,
        qty: 24,
      }),
    );
    await ok(app, n2.gp.op('stock.transfer.receive', { transferId, qtyReceived: 24 }));
    expect((await free(storeroom, malta.id)) + (await free(ct.shelfId, malta.id))).toBe(before);
    const [sales] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.ledger_tx WHERE club_id = $1 AND source_id = $2 AND kind LIKE '%sale%'`,
      [club.id, transferId],
    );
    expect(sales?.n).toBe(0);
  });

  it('S28 : +24 au bar, −24 au magasin (transfert oublié) → rapprochés, motif, accord du patron', async () => {
    const gp = n2.gp;
    const shelfQty = await free(ct.shelfId, malta.id);
    const storeQty = await free(storeroom, malta.id);
    const uShelf = await unexplained(ct.shelfId, malta.id);
    const uStore = await unexplained(storeroom, malta.id);
    const plusOp = count(n2.managerDevices.get(ct.id)!, ct.shelfId, 'spot', [
      { productId: malta.id, countedQty: shelfQty + 24 },
    ]);
    const minusOp = count(gp, storeroom, 'spot', [
      { productId: malta.id, countedQty: storeQty - 24 },
    ]);
    await ok(app, plusOp);
    await ok(app, minusOp);
    const [plus] = await variancesOf((plusOp.payload as { countId: string }).countId);
    const [minus] = await variancesOf((minusOp.payload as { countId: string }).countId);
    expect([plus?.qty, minus?.qty]).toEqual([24, -24]);
    const match = (dev: Device, extra: Record<string, unknown> = {}) =>
      dev.op('stock.variance_match', {
        matchId: newId(),
        plusVarianceId: plus!.id,
        minusVarianceId: minus!.id,
        reason: 'Transfert de 24 Malta non saisi',
        ...extra,
      });
    // Un serveur ne valide pas ; un gérant principal seul non plus (« sur accord » du patron).
    const waiter = new Device(club.id, club.waiters[0]!);
    expect((await apply(app, match(waiter))).errorCode).toBe('RIGHT_DENIED');
    expect((await apply(app, match(gp))).status).not.toBe('applied');
    const owner = new Device(club.id, club.owner);
    const r = await ok(app, match(owner));
    expect(r.result).toMatchObject({ qty: 24 });
    expect(await unexplained(ct.shelfId, malta.id)).toBe(uShelf);
    expect(await unexplained(storeroom, malta.id)).toBe(uStore);
    const st = await sql<{ status: string; explanation: string }>(
      admin,
      'SELECT status, explanation FROM club.stock_variance WHERE club_id = $1 AND id = ANY($2::uuid[])',
      [club.id, [plus!.id, minus!.id]],
    );
    expect(st.every((s) => s.status === 'explained' && s.explanation.includes('Malta'))).toBe(true);
    // Deuxième rapprochement des mêmes écarts : refusé.
    expect((await apply(app, match(owner))).errorCode).toBe('ALREADY_DONE');
  });

  it('S28 : écarts inégaux ou même emplacement refusés ; accès croisé introuvable', async () => {
    const dev = n2.managerDevices.get(ct.id)!;
    const q = await free(ct.shelfId, coca.id);
    const a = count(dev, ct.shelfId, 'spot', [{ productId: coca.id, countedQty: q + 3 }]);
    await ok(app, a);
    const b = count(dev, ct.shelfId, 'spot', [{ productId: coca.id, countedQty: q }]);
    await ok(app, b);
    const [pa] = await variancesOf((a.payload as { countId: string }).countId);
    const [pb] = await variancesOf((b.payload as { countId: string }).countId);
    const owner = new Device(club.id, club.owner);
    const same = await apply(
      app,
      owner.op('stock.variance_match', {
        matchId: newId(),
        plusVarianceId: pa!.id,
        minusVarianceId: pb!.id,
        reason: 'Essai',
      }),
    );
    expect(same.errorCode).toBe('VALIDATION');
    const hz = fx.clubs.horizon;
    const foreign = await apply(
      app,
      new Device(hz.id, hz.owner).op('stock.variance_match', {
        matchId: newId(),
        plusVarianceId: pa!.id,
        minusVarianceId: pb!.id,
        reason: 'Accès croisé',
      }),
    );
    expect(foreign.errorCode).toBe('NOT_FOUND');
  });
});

describe('3.3 · compléments : mode flexible, attribution, recomptage', () => {
  it('S33 : l’écart revient à la dernière soirée qui a mouvementé l’emplacement (jamais arbitraire)', async () => {
    const [v] = await sql<{ attribution: string; night_id: string }>(
      admin,
      `SELECT v.attribution, v.night_id FROM club.stock_variance v JOIN club.stock_count c ON c.club_id = v.club_id AND c.id = v.source_id
        WHERE v.club_id = $1 AND c.night_id = $2 AND c.kind = 'opening' AND c.location_id = $3 LIMIT 1`,
      [club.id, n2.nightId, ct.shelfId],
    );
    expect(v).toEqual({ attribution: 'previous_night', night_id: n1.nightId });
  });

  it('mode flexible (patron) : contrôle tardif motivé, reconstitution, écart indéterminé', async () => {
    const owner = new Device(club.id, club.owner);
    const od = n2.managerDevices.get(other.id)!;
    expect(
      (await apply(app, od.op('club.remainder_mode', { settingId: newId(), mode: 'flexible' })))
        .errorCode,
    ).toBe('RIGHT_DENIED');
    await ok(app, owner.op('club.remainder_mode', { settingId: newId(), mode: 'flexible' }));
    try {
      const have = await free(other.shelfId, malta.id);
      const noReason = await apply(
        app,
        count(od, other.shelfId, 'opening', [{ productId: malta.id, countedQty: have - 1 }]),
      );
      expect(noReason.errorCode).toBe('VALIDATION');
      const op = od.op('stock.count', {
        countId: newId(),
        locationId: other.shelfId,
        kind: 'opening',
        lateReason: 'Gérant arrivé après la première livraison',
        lines: [{ productId: malta.id, countedQty: have - 1 }],
      });
      await ok(app, op);
      const cid = (op.payload as { countId: string }).countId;
      const [v] = await sql<{ attribution: string; night_id: string; qty: number }>(
        admin,
        'SELECT attribution, night_id, qty FROM club.stock_variance WHERE club_id = $1 AND source_id = $2',
        [club.id, cid],
      );
      expect(v).toEqual({ attribution: 'undetermined', night_id: n2.nightId, qty: -1 });
      const [line] = await sql<{ moved_qty: number }>(
        admin,
        'SELECT moved_qty FROM club.stock_count_line WHERE club_id = $1 AND count_id = $2',
        [club.id, cid],
      );
      expect(line?.moved_qty).toBe(5);
    } finally {
      await ok(app, owner.op('club.remainder_mode', { settingId: newId(), mode: 'strict' }));
    }
  });

  it('recomptage : comptage initial intact, différence seule au registre, écarts soldés si compensés', async () => {
    const dev = n2.managerDevices.get(ct.id)!;
    const q = await free(ct.shelfId, guinness.id);
    const first = count(dev, ct.shelfId, 'spot', [{ productId: guinness.id, countedQty: q - 5 }]);
    await ok(app, first);
    const countId = (first.payload as { countId: string }).countId;
    expect(await free(ct.shelfId, guinness.id)).toBe(q - 5);
    const recount = (d: Device, qty: number) =>
      d.op('stock.recount', {
        recountId: newId(),
        countId,
        lines: [{ productId: guinness.id, countedQty: qty }],
        reason: 'Erreur de saisie : 5 cartons oubliés',
      });
    // La personne qui a compté ne s'autorise pas elle-même.
    expect(['SAME_PERSON', 'RIGHT_DENIED']).toContain(
      (await apply(app, recount(dev, q))).errorCode,
    );
    await ok(app, recount(n2.gp, q));
    expect(await free(ct.shelfId, guinness.id)).toBe(q);
    const [orig] = await sql<{ counted_qty: number }>(
      admin,
      'SELECT counted_qty FROM club.stock_count_line WHERE club_id = $1 AND count_id = $2',
      [club.id, countId],
    );
    expect(orig?.counted_qty).toBe(q - 5);
    const vs = await sql<{ status: string; qty: number }>(
      admin,
      `SELECT status, qty FROM club.stock_variance WHERE club_id = $1 AND source_id IN
         (SELECT id FROM club.stock_count WHERE club_id = $1 AND (id = $2 OR recount_of = $2)) ORDER BY qty`,
      [club.id, countId],
    );
    expect(vs).toEqual([
      { status: 'explained', qty: -5 },
      { status: 'explained', qty: 5 },
    ]);
  });
});
