// Lot 3 · D99 : prise en charge du stock à l'ouverture (modes automatique, intelligent, strict) ; D100 : règles de
// gestion. Comptoir et produits dédiés : aucune donnée partagée avec les autres fichiers de tests.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  apply,
  balanceOf,
  freshMember,
  fx,
  newId,
  ok,
  openNight,
  pools,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const owner = new Device(club.id, club.owner);
const waiter = new Device(club.id, club.waiters[0]!);
const table = club.tables.find((t) => !t.vip)!;
const COST = 12_000;
const counterId = newId();
const shelfId = newId();
let holderA: string;
let holderB: string;
let devA: Device;
let devB: Device;
let guinness: string;
let guinnessFormat: string;
let malta: string;
let n: Night;

const free = (productId: string) =>
  balanceOf(admin, club.id, 'stock_free', { location_id: shelfId, product_id: productId });

async function newProduct(name: string): Promise<{ productId: string; formatId: string }> {
  const productId = newId();
  const formatId = newId();
  await ok(
    app,
    owner.op('product.save', {
      productId,
      name: `${name} · ${productId.slice(-6)}`,
      category: 'Bières',
      stockUnit: 'bottle',
      active: true,
    }),
  );
  await ok(
    app,
    owner.op('format.save', {
      formatId,
      productId,
      label: `${name} ${productId.slice(-6)}`,
      unitsOut: 1,
      active: true,
    }),
  );
  await ok(
    app,
    owner.op('price.set', { priceId: newId(), saleFormatId: formatId, priceFg: 25_000 }),
  );
  return { productId, formatId };
}

/** Nouvelle soirée ; le comptoir dédié est tenu par le titulaire donné. */
async function night(label: string, holder: Device, holderId: string): Promise<Night> {
  const night = await openNight(app, admin, club, label);
  await ok(
    app,
    holder.op('shift.open', {
      shiftId: newId(),
      nightId: night.nightId,
      counterId,
      holderMemberId: holderId,
      kind: 'regular',
    }),
  );
  return night;
}

const receive = (dev: Device, productId: string, qty: number) =>
  dev.op('stock.receive', {
    receiptId: newId(),
    locationId: shelfId,
    lines: [{ productId, qty, unitCostFg: COST }],
  });

const takeover = (
  dev: Device,
  extra: Record<string, unknown> = {},
  when: { offline?: boolean; at?: Date } = {},
) => dev.op('stock.takeover', { takeoverId: newId(), locationId: shelfId, ...extra }, when);

const counted = (lines: [string, number][]) => ({
  countId: newId(),
  lines: lines.map(([productId, countedQty]) => ({ productId, countedQty })),
});

const setRule = (dev: Device, key: string, value: unknown, scope = 'location', scopeId = shelfId) =>
  dev.op('rule.set', {
    ruleVersionId: newId(),
    key,
    scope,
    ...(scope === 'club' ? {} : { scopeId }),
    value,
    reason: 'Test D100',
  });

async function sell(productFormat: string, qty: number): Promise<void> {
  const lineId = newId();
  await ok(
    app,
    waiter.op('order.create', {
      orderId: newId(),
      nightId: n.nightId,
      counterId,
      tab: { tabId: newId(), isNew: true, tableId: table.id },
      lines: [{ lineId, saleFormatId: productFormat, qty }],
    }),
  );
  const holder = (await currentHolder()) === holderA ? devA : devB;
  await ok(app, holder.op('line.decide', { decisions: [{ lineId, accept: true }] }));
  await ok(app, holder.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId, qty }] }));
}

async function currentHolder(): Promise<string> {
  const [r] = await sql<{ h: string }>(
    admin,
    `SELECT holder_member_id AS h FROM club.shift WHERE club_id = $1 AND night_id = $2 AND counter_id = $3
      ORDER BY opened_at DESC LIMIT 1`,
    [club.id, n.nightId, counterId],
  );
  return r!.h;
}

const takeoverRow = (id: string) =>
  sql<{
    status: string;
    required: string;
    mode: string;
    previous_holder: string | null;
    unverified: Record<string, number>;
    rules: { mode: string };
  }>(
    admin,
    `SELECT status, required, mode, previous_holder, unverified, rules FROM club.stock_takeover
      WHERE club_id = $1 AND id = $2`,
    [club.id, id],
  ).then((r) => r[0]!);

const txOf = (operationId: string) =>
  sql<{ n: number }>(
    admin,
    'SELECT count(*)::int AS n FROM club.ledger_tx WHERE club_id = $1 AND operation_id = $2',
    [club.id, operationId],
  ).then((r) => r[0]!.n);

beforeAll(async () => {
  holderA = await freshMember(admin, club.id, 'manager');
  holderB = await freshMember(admin, club.id, 'manager');
  devA = new Device(club.id, holderA);
  devB = new Device(club.id, holderB);
  await ok(
    app,
    owner.op('counter.save', {
      counterId,
      name: `Bar D99 ${counterId.slice(-4)}`,
      active: true,
      shelfId,
    }),
  );
  for (const memberId of [holderA, holderB])
    await ok(
      app,
      owner.op('stock.assign', {
        assignmentId: newId(),
        memberId,
        locationId: shelfId,
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      }),
    );
  ({ productId: guinness, formatId: guinnessFormat } = await newProduct('Guinness D99'));
  ({ productId: malta } = await newProduct('Malta D99'));
  // Veille : A ferme le comptoir avec 32 Guinness et 10 Malta comptées.
  n = await night('D99 · veille', devA, holderA);
  await ok(app, receive(devA, guinness, 32));
  await ok(app, receive(devA, malta, 10));
  await ok(
    app,
    devA.op('stock.count', {
      countId: newId(),
      locationId: shelfId,
      kind: 'closing',
      lines: [
        { productId: guinness, countedQty: 32 },
        { productId: malta, countedQty: 10 },
      ],
    }),
  );
});
afterAll(close);

describe('D99 · prise en charge du stock à l’ouverture', () => {
  it('ouvrir la soirée n’attribue aucun stock ; un serveur sans poste ne prend rien en charge', async () => {
    n = await night('D99 · recette Guinness', devA, holderA);
    const rows = await sql(
      admin,
      'SELECT 1 FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2',
      [club.id, n.nightId],
    );
    expect(rows).toHaveLength(0);
    const r = await apply(app, takeover(waiter));
    expect(r.errorCode).toBe('RIGHT_DENIED');
  });

  it('recette : 32 repris → +48 = 80 → −55 = 25 théoriques → 24 comptées → −1 à examiner', async () => {
    // Mode intelligent, même responsable, aucun incident : reprise automatique.
    const op = takeover(devA);
    const r = await ok(app, op);
    expect(r.result['required']).toBe('none');
    expect(r.result['status']).toBe('confirmed');
    // La reprise n'est jamais une entrée : aucune écriture au registre, stock et coût inchangés.
    expect(await txOf(op.id)).toBe(0);
    expect(await free(guinness)).toBe(32);
    const row = await takeoverRow((op.payload as { takeoverId: string }).takeoverId);
    expect(row.mode).toBe('smart');
    expect(row.rules.mode).toBe('smart');
    expect(row.previous_holder).toBe(holderA);
    // Reprise automatique : quantités prises sans contrôle physique, gardées à la trace.
    expect(row.unverified).toEqual({ [guinness]: 32, [malta]: 10 });
    await ok(app, receive(devA, guinness, 48));
    expect(await free(guinness)).toBe(80);
    await sell(guinnessFormat, 55);
    expect(await free(guinness)).toBe(25);
    const countId = newId();
    await ok(
      app,
      devA.op('stock.count', {
        countId,
        locationId: shelfId,
        kind: 'closing',
        lines: [
          { productId: guinness, countedQty: 24 },
          { productId: malta, countedQty: 10 },
        ],
      }),
    );
    const v = await sql<{ qty: number; status: string }>(
      admin,
      'SELECT qty, status FROM club.stock_variance WHERE club_id = $1 AND source_id = $2',
      [club.id, countId],
    );
    expect(v).toEqual([{ qty: -1, status: 'to_review' }]);
    // Coût figé : la valeur du stock reste 24 × coût d'achat.
    const [val] = await sql<{ v: number }>(
      admin,
      `SELECT coalesce(sum(b.value_fg), 0)::bigint AS v FROM club.account_balance b
         JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
        WHERE a.club_id = $1 AND a.kind = 'stock_free' AND a.location_id = $2 AND a.product_id = $3`,
      [club.id, shelfId, guinness],
    );
    expect(Number(val?.v)).toBe(24 * COST);
    expect(await apply(app, takeover(devA)).then((x) => x.errorCode)).toBe('ALREADY_DONE');
  });

  it('changement de responsable : recomptage à l’aveugle complet, sans quantités révélées', async () => {
    n = await night('D99 · relève', devB, holderB);
    const r = await apply(app, takeover(devB));
    expect(r.errorCode).toBe('VALIDATION');
    const detail = JSON.stringify(r.result);
    expect(detail).toContain('full');
    expect(detail).not.toContain('"24"');
    expect(detail).not.toMatch(/expected|theoretical/);
    const op = takeover(
      devB,
      counted([
        [guinness, 24],
        [malta, 10],
      ]),
    );
    const done = await ok(app, op);
    expect(done.result['status']).toBe('counted');
    expect(done.result['variances']).toEqual([]);
    const row = await takeoverRow((op.payload as { takeoverId: string }).takeoverId);
    expect(row.previous_holder).toBe(holderA);
    expect(row.unverified).toEqual({});
  });

  it('reprises simultanées : un second responsable est refusé tant que le titulaire tient le poste', async () => {
    const gp = n.gp;
    const r = await apply(app, takeover(gp));
    expect(r.errorCode).toBe('ALREADY_DONE');
    expect(String(r.result['message'])).toContain('relève');
  });

  it('écart non résolu : contrôle ciblé sur le seul produit concerné', async () => {
    n = await night('D99 · ciblé', devB, holderB);
    const blocked = await apply(app, takeover(devB));
    expect(blocked.errorCode).toBe('VALIDATION');
    expect(JSON.stringify(blocked.result)).toContain('targeted');
    const op = takeover(devB, counted([[guinness, 24]]));
    const r = await ok(app, op);
    expect(r.result['required']).toBe('targeted');
    const row = await takeoverRow((op.payload as { takeoverId: string }).takeoverId);
    // La Malta n'est pas recomptée : la quantité prise sans contrôle reste tracée.
    expect(row.unverified).toEqual({ [malta]: 10 });
  });

  it('frigo resté ouvert pendant la fermeture : recomptage complet', async () => {
    await ok(
      app,
      devB.op('stock.incident', {
        incidentId: newId(),
        locationId: shelfId,
        kind: 'left_open',
        note: 'Porte du frigo trouvée ouverte',
      }),
    );
    n = await night('D99 · incident', devB, holderB);
    const blocked = await apply(app, takeover(devB, counted([[guinness, 24]])));
    expect(blocked.errorCode).toBe('VALIDATION');
    expect(JSON.stringify(blocked.result)).toContain('full');
    await ok(
      app,
      takeover(
        devB,
        counted([
          [guinness, 24],
          [malta, 10],
        ]),
      ),
    );
  });

  it('contrôle demandé par le patron (surprise réservée au Pro) : recomptage obligatoire ; un gérant ne peut pas le demander', async () => {
    const denied = await apply(
      app,
      devB.op('stock.check_request', {
        requestId: newId(),
        locationIds: [shelfId],
        surprise: true,
      }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    await ok(
      app,
      owner.op('stock.check_request', {
        requestId: newId(),
        locationIds: [shelfId],
        surprise: false,
        note: 'Contrôle demandé',
      }),
    );
    n = await night('D99 · surprise', devB, holderB);
    const blocked = await apply(app, takeover(devB));
    expect(blocked.errorCode).toBe('VALIDATION');
    await ok(
      app,
      takeover(
        devB,
        counted([
          [guinness, 24],
          [malta, 10],
        ]),
      ),
    );
  });

  it('hors ligne : la reprise incomplète est gardée « à vérifier », jamais perdue', async () => {
    n = await night('D99 · hors ligne', devA, holderA);
    const op = takeover(devA, {}, { offline: true, at: new Date() });
    const r = await ok(app, op);
    expect(r.result['status']).toBe('to_verify');
    expect(await txOf(op.id)).toBe(0);
    // Rejeu de la même opération : même résultat, aucun doublon.
    const again = await apply(app, op);
    expect(again.status).toBe('applied');
    const rows = await sql(
      admin,
      'SELECT 1 FROM club.stock_takeover WHERE club_id = $1 AND night_id = $2',
      [club.id, n.nightId],
    );
    expect(rows).toHaveLength(1);
  });

  it('mode automatique (A) : reprise confirmée même après un changement de responsable', async () => {
    await ok(app, setRule(owner, 'stock.takeover.mode', 'auto'));
    n = await night('D99 · mode A', devB, holderB);
    const r = await ok(app, takeover(devB, { anomaly: 'Une capsule abîmée signalée' }));
    expect(r.result['required']).toBe('none');
  });

  it('mode strict (C) : ni vente ni approvisionnement avant la prise en charge, sauf procédure autorisée', async () => {
    await ok(app, setRule(owner, 'stock.takeover.mode', 'strict'));
    n = await night('D99 · mode C', devA, holderA);
    expect((await apply(app, receive(devA, guinness, 6))).errorCode).toBe('VALIDATION');
    const lineId = newId();
    await ok(
      app,
      waiter.op('order.create', {
        orderId: newId(),
        nightId: n.nightId,
        counterId,
        tab: { tabId: newId(), isNew: true, tableId: table.id },
        lines: [{ lineId, saleFormatId: guinnessFormat, qty: 1 }],
      }),
    );
    const decide = await apply(
      app,
      devA.op('line.decide', { decisions: [{ lineId, accept: true }] }),
    );
    expect(decide.errorCode).toBe('VALIDATION');
    // Procédure exceptionnelle : autorisée par le patron, journalisée ; l'approvisionnement passe alors.
    await ok(
      app,
      owner.op('stock.takeover_bypass', {
        bypassId: newId(),
        locationId: shelfId,
        reason: 'Livraison urgente avant comptage',
      }),
    );
    await ok(app, receive(devA, guinness, 6));
    await ok(
      app,
      takeover(
        devA,
        counted([
          [guinness, 30],
          [malta, 10],
        ]),
      ),
    );
    await ok(app, devA.op('line.decide', { decisions: [{ lineId, accept: true }] }));
  });
});

describe('D100 · règles de gestion', () => {
  it('hiérarchie : la règle de l’emplacement prime ; null rétablit l’héritage ; historique conservé', async () => {
    await ok(app, setRule(owner, 'stock.takeover.mode', 'auto', 'club'));
    await ok(app, setRule(owner, 'stock.takeover.mode', null));
    const rows = await sql<{ scope: string; value: unknown; previous_value: unknown }>(
      admin,
      `SELECT scope, value, previous_value FROM club.business_rule
        WHERE club_id = $1 AND key = 'stock.takeover.mode' AND (scope_id = $2 OR scope = 'club')
        ORDER BY valid_from`,
      [club.id, shelfId],
    );
    expect(rows.at(-1)).toMatchObject({ scope: 'location', value: null, previous_value: 'strict' });
    // Rétablir le mode recommandé au niveau de l'établissement (les autres tests gardent le défaut).
    await ok(app, setRule(owner, 'stock.takeover.mode', null, 'club'));
  });

  it('un gérant ne change pas les règles ; valeur hors bornes refusée ; accès croisé refusé', async () => {
    expect((await apply(app, setRule(devA, 'stock.takeover.mode', 'auto'))).errorCode).toBe(
      'RIGHT_DENIED',
    );
    expect(
      (await apply(app, setRule(owner, 'stock.takeover.count_validity_hours', 2))).errorCode,
    ).toBe('VALIDATION');
    expect((await apply(app, setRule(owner, 'stock.takeover.mode', 'chaos'))).errorCode).toBe(
      'VALIDATION',
    );
    const baobab = fx.clubs.baobab;
    const foreign = new Device(baobab.id, baobab.owner);
    const r = await apply(app, setRule(foreign, 'stock.takeover.mode', 'auto'));
    expect(r.errorCode).toBe('NOT_FOUND');
    const t = await apply(
      app,
      foreign.op('stock.takeover', { takeoverId: newId(), locationId: shelfId }),
    );
    expect(t.errorCode).toBe('NOT_FOUND');
    const b = await apply(
      app,
      foreign.op('stock.takeover_bypass', {
        bypassId: newId(),
        locationId: shelfId,
        reason: 'Essai croisé',
      }),
    );
    expect(b.errorCode).toBe('NOT_FOUND');
  });
});
