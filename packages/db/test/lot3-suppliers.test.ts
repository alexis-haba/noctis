// Lot 3 · 3.15 (D101) : fournisseurs et approvisionnements. Produits et fournisseurs dédiés ; règles remises par défaut.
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
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.prestige;
const owner = new Device(club.id, club.owner);
const store = club.storerooms[0]!;
let keeper: Device;
let skol: string;
let guinness: string;
let redbull: string;
let skolCrate: string;
let guinnessCrate: string;
let redbullCarton: string;

const free = (productId: string) =>
  balanceOf(admin, club.id, 'stock_free', { location_id: store, product_id: productId });
const quarantine = (productId: string) =>
  balanceOf(admin, club.id, 'stock_quarantine', { location_id: store, product_id: productId });
const debt = async (supplierId: string) => {
  const [r] = await sql<{ s: string }>(
    admin,
    `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE a.club_id = $1 AND a.kind = 'supplier_payable' AND a.dim_key LIKE '%' || $2 || '%'`,
    [club.id, supplierId],
  );
  return 0 - Number(r?.s ?? 0) || 0;
};
const txCount = (opId: string) =>
  sql<{ n: number }>(
    admin,
    'SELECT count(*)::int AS n FROM club.ledger_tx WHERE club_id = $1 AND operation_id = $2',
    [club.id, opId],
  ).then((r) => r[0]!.n);

async function newProduct(name: string): Promise<string> {
  const productId = newId();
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
  return productId;
}
async function packaging(productId: string, kind: string, label: string, units: number) {
  const packagingId = newId();
  await ok(
    app,
    owner.op('packaging.save', { packagingId, productId, kind, label, units, active: true }),
  );
  return packagingId;
}
async function supplier(name: string, extra: Record<string, unknown> = {}, dev = keeper) {
  const supplierId = newId();
  const r = await ok(app, dev.op('supplier.save', { supplierId, name, active: true, ...extra }));
  return { supplierId, result: r.result };
}
const setRule = (key: string, value: unknown) =>
  owner.op('rule.set', { ruleVersionId: newId(), key, scope: 'club', value, reason: 'Test D101' });
async function withRule(key: string, value: unknown, fn: () => Promise<void>) {
  await ok(app, setRule(key, value));
  try {
    await fn();
  } finally {
    await ok(app, setRule(key, null));
  }
}
const receive = (payload: Record<string, unknown>, when: { offline?: boolean; at?: Date } = {}) =>
  keeper.op('stock.receive', { receiptId: newId(), locationId: store, ...payload }, when);
const ownerFunds = (amountFg: number) => [{ kind: 'owner_funds', amountFg }];

beforeAll(async () => {
  await openNight(app, admin, club, 'D101 · fournisseurs');
  const m = await freshMember(admin, club.id, 'manager');
  keeper = new Device(club.id, m);
  await ok(
    app,
    owner.op('stock.assign', {
      assignmentId: newId(),
      memberId: m,
      locationId: store,
      validFrom: new Date(Date.now() - 60_000).toISOString(),
    }),
  );
  skol = await newProduct('Skol D101');
  guinness = await newProduct('Guinness D101');
  redbull = await newProduct('Red Bull D101');
  skolCrate = await packaging(skol, 'crate', 'Casier de 12', 12);
  guinnessCrate = await packaging(guinness, 'crate', 'Casier de 24', 24);
  redbullCarton = await packaging(redbull, 'carton', 'Carton de 24', 24);
});
afterAll(close);

describe('D101 · conditionnements et contrôle de livraison', () => {
  it('recettes : Skol 10 casiers de 12 → 120, Guinness 5 casiers de 24 → 120, Red Bull 3 cartons de 24 → 72', async () => {
    const before = [await free(skol), await free(guinness), await free(redbull)];
    const r = await ok(
      app,
      receive({
        supplierName: 'Livreur du marché',
        lines: [
          { productId: skol, qty: 120, packagingId: skolCrate, packQty: 10, packPriceFg: 96_000 },
          {
            productId: guinness,
            qty: 120,
            packagingId: guinnessCrate,
            packQty: 5,
            packPriceFg: 360_000,
          },
          {
            productId: redbull,
            qty: 72,
            packagingId: redbullCarton,
            packQty: 3,
            packPriceFg: 288_000,
          },
        ],
      }),
    );
    expect([await free(skol), await free(guinness), await free(redbull)]).toEqual([
      before[0]! + 120,
      before[1]! + 120,
      before[2]! + 72,
    ]);
    // Montant total exact : 960 000 + 1 800 000 + 864 000 ; coût unitaire 8 000 / 15 000 / 12 000.
    expect(r.result['valueFg']).toBe(3_624_000);
    const lines = await sql<{ product_id: string; unit_cost_fg: number; line_total_fg: number }>(
      admin,
      'SELECT product_id, unit_cost_fg, line_total_fg::int AS line_total_fg FROM club.stock_receipt_line WHERE club_id = $1 AND receipt_id = $2',
      [club.id, r.result['receiptId']],
    );
    expect(lines.find((l) => l.product_id === guinness)?.unit_cost_fg).toBe(15_000);
  });

  it('casiers complets et bouteilles isolées ; une conversion incohérente est refusée', async () => {
    const r = await ok(
      app,
      receive({
        lines: [
          {
            productId: skol,
            qty: 29,
            packagingId: skolCrate,
            packQty: 2,
            looseQty: 5,
            packPriceFg: 96_000,
            unitCostFg: 8_500,
          },
        ],
      }),
    );
    expect(r.result['valueFg']).toBe(2 * 96_000 + 5 * 8_500);
    const bad = await apply(
      app,
      receive({
        lines: [
          { productId: skol, qty: 30, packagingId: skolCrate, packQty: 2, packPriceFg: 96_000 },
        ],
      }),
    );
    expect(bad.errorCode).toBe('VALIDATION');
  });

  it('recette : 120 facturées, 118 reçues dont 3 cassées → 115 vendables, 3 endommagées, 2 manquantes, 5 à régulariser ; dette intacte', async () => {
    const { supplierId } = await supplier('Brasserie Recette');
    const before = await free(guinness);
    const q0 = await quarantine(guinness);
    const invoiceId = newId();
    const r = await ok(
      app,
      receive({
        supplierId,
        documentKind: 'invoice',
        reference: 'FAC-120',
        lines: [
          { productId: guinness, qty: 115, damagedQty: 3, expectedQty: 120, unitCostFg: 15_000 },
        ],
        invoice: { invoiceId, docKind: 'invoice', reference: 'FAC-120', amountFg: 1_800_000 },
      }),
    );
    expect(await free(guinness)).toBe(before + 115);
    expect(await quarantine(guinness)).toBe(q0 + 3);
    expect(r.result).toMatchObject({ accepted: 115, damaged: 3, missing: 2, toRegularize: 5 });
    // La dette reste celle de la facture : jamais réduite sans justificatif ni décision.
    expect(await debt(supplierId)).toBe(1_800_000);
  });

  it('livraison partielle : 24 attendues, 20 reçues → 4 manquantes, aucun mouvement pour elles', async () => {
    const before = await free(redbull);
    const r = await ok(
      app,
      receive({ lines: [{ productId: redbull, qty: 20, expectedQty: 24, unitCostFg: 12_000 }] }),
    );
    expect(r.result['missing']).toBe(4);
    expect(await free(redbull)).toBe(before + 20);
  });

  it('changement de prix d’achat : chaque réception garde son coût, la valeur du stock les additionne', async () => {
    const p = await newProduct('Prix D101');
    await ok(app, receive({ lines: [{ productId: p, qty: 10, unitCostFg: 10_000 }] }));
    await ok(app, receive({ lines: [{ productId: p, qty: 10, unitCostFg: 12_000 }] }));
    const [v] = await sql<{ v: number }>(
      admin,
      `SELECT coalesce(sum(b.value_fg), 0)::bigint AS v FROM club.account_balance b
         JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
        WHERE a.club_id = $1 AND a.kind = 'stock_free' AND a.product_id = $2`,
      [club.id, p],
    );
    expect(Number(v?.v)).toBe(220_000);
  });

  it('retour de marchandise et quarantaine : retour nommé au fournisseur, remise en vente après contrôle', async () => {
    const p = await newProduct('Retour D101');
    const r = await ok(
      app,
      receive({
        lines: [
          {
            productId: p,
            qty: 10,
            toReturnQty: 2,
            quarantineQty: 4,
            refusedQty: 1,
            unitCostFg: 5_000,
          },
        ],
      }),
    );
    // Les refusées ne rentrent jamais ; 2 + 4 en quarantaine.
    expect(await quarantine(p)).toBe(6);
    expect(r.result['valueFg']).toBe(16 * 5_000);
    const dmg = await sql<{ id: string; cause: string }>(
      admin,
      'SELECT id, cause FROM club.damage_record WHERE club_id = $1 AND source_id = $2',
      [club.id, r.result['receiptId']],
    );
    const owned = new Device(club.id, club.owner);
    const back = dmg.find((d) => d.cause === 'to_return')!;
    const held = dmg.find((d) => d.cause === 'quarantine')!;
    const decide = (damageId: string, decision: string, qty: number) =>
      owned.op('damage.decide', {
        decisionId: newId(),
        damageId,
        decision,
        qty,
        reason: 'Contrôle D101',
      });
    expect((await apply(app, decide(back.id, 'released', 2))).errorCode).toBe('VALIDATION');
    await ok(app, decide(back.id, 'returned', 2));
    await ok(app, decide(held.id, 'released', 4));
    expect(await quarantine(p)).toBe(0);
    expect(await free(p)).toBe(14);
  });
});

describe('D101 · factures, paiements et dettes', () => {
  it('facture reçue après la livraison : aucune seconde entrée en stock ; une seule facture par livraison', async () => {
    const { supplierId } = await supplier('Distributeur Tardif');
    const rec = receive({
      supplierId,
      documentKind: 'delivery_note',
      lines: [{ productId: skol, qty: 24, unitCostFg: 8_000 }],
    });
    await ok(app, rec);
    const stock = await free(skol);
    const receiptId = (rec.payload as { receiptId: string }).receiptId;
    const inv = keeper.op('supplier.invoice', {
      invoiceId: newId(),
      supplierId,
      receiptId,
      docKind: 'invoice',
      reference: 'T-001',
      amountFg: 192_000,
    });
    await ok(app, inv);
    expect(await free(skol)).toBe(stock);
    const [stockTx] = await sql<{ n: number }>(
      admin,
      `SELECT count(*)::int AS n FROM club.ledger_entry e JOIN club.ledger_account a
          ON a.club_id = e.club_id AND a.id = e.account_id
         JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
        WHERE e.club_id = $1 AND t.operation_id = $2 AND a.unit <> 'FG'`,
      [club.id, inv.id],
    );
    expect(stockTx?.n).toBe(0);
    expect(await debt(supplierId)).toBe(192_000);
    const again = await apply(
      app,
      keeper.op('supplier.invoice', {
        invoiceId: newId(),
        supplierId,
        receiptId,
        docKind: 'invoice',
        amountFg: 192_000,
      }),
    );
    expect(again.errorCode).toBe('ALREADY_DONE');
  });

  it('même facture envoyée plusieurs fois : rejeu identique, ou refus d’une nouvelle saisie de la même référence', async () => {
    const { supplierId } = await supplier('Grossiste Doublon');
    const op = keeper.op('supplier.invoice', {
      invoiceId: newId(),
      supplierId,
      docKind: 'invoice',
      reference: 'FAC-0042',
      amountFg: 500_000,
    });
    await ok(app, op);
    const replay = await apply(app, op);
    expect(replay.replay).toBe(true);
    const dup = await apply(
      app,
      keeper.op('supplier.invoice', {
        invoiceId: newId(),
        supplierId,
        docKind: 'invoice',
        reference: 'fac 0042',
        amountFg: 500_000,
      }),
    );
    expect(dup.errorCode).toBe('ALREADY_DONE');
    expect(await debt(supplierId)).toBe(500_000);
  });

  it('recette : facture 3 000 000, paiements 1 000 000 puis 500 000 → reste 1 500 000 ; trop-perçu refusé', async () => {
    const { supplierId } = await supplier('Fournisseur Échelonné');
    const invoiceId = newId();
    await ok(
      app,
      keeper.op('supplier.invoice', {
        invoiceId,
        supplierId,
        docKind: 'invoice',
        reference: 'E-3M',
        amountFg: 3_000_000,
      }),
    );
    const pay = (amountFg: number) =>
      owner.op('supplier.pay', {
        paymentId: newId(),
        supplierId,
        invoiceId,
        sources: ownerFunds(amountFg),
        note: 'Règlement',
      });
    expect((await ok(app, pay(1_000_000))).result['dueFg']).toBe(2_000_000);
    expect((await ok(app, pay(500_000))).result['dueFg']).toBe(1_500_000);
    expect(await debt(supplierId)).toBe(1_500_000);
    expect((await apply(app, pay(1_600_000))).errorCode).toBe('OVERPAYMENT');
    const [p] = await sql<{ paid_by: string; night_id: string | null; sources: unknown }>(
      admin,
      'SELECT paid_by, night_id, sources FROM club.supplier_payment WHERE club_id = $1 AND invoice_id = $2 LIMIT 1',
      [club.id, invoiceId],
    );
    expect(p?.paid_by).toBe(club.owner);
  });

  it('paiement mixte depuis le coffre vide refusé ; un gérant ne paie pas un fournisseur', async () => {
    const { supplierId } = await supplier('Fournisseur Mixte');
    const r = await apply(
      app,
      owner.op('supplier.pay', {
        paymentId: newId(),
        supplierId,
        sources: [
          { kind: 'safe', moneyAccountId: club.safeId, amountFg: 900_000_000 },
          { kind: 'owner_funds', amountFg: 100_000 },
        ],
      }),
    );
    expect(r.errorCode).toBe('FUNDS_INSUFFICIENT');
    const m = await apply(
      app,
      keeper.op('supplier.pay', { paymentId: newId(), supplierId, sources: ownerFunds(10_000) }),
    );
    expect(m.errorCode).toBe('RIGHT_DENIED');
  });

  it('litige, régularisation (avoir) et annulation : nommés, motivés ; la dette ne bouge que par ces écritures', async () => {
    const { supplierId } = await supplier('Fournisseur Litige');
    const invoiceId = newId();
    await ok(
      app,
      keeper.op('supplier.invoice', {
        invoiceId,
        supplierId,
        docKind: 'handwritten',
        amountFg: 400_000,
      }),
    );
    const ev = (kind: string, amountFg?: number, dev = owner) =>
      dev.op('supplier.invoice_event', {
        eventId: newId(),
        invoiceId,
        kind,
        ...(amountFg !== undefined ? { amountFg } : {}),
        reason: 'Casse constatée à la livraison',
      });
    expect((await apply(app, ev('adjust', -50_000, keeper))).errorCode).toBe('RIGHT_DENIED');
    await ok(app, ev('dispute'));
    expect(await debt(supplierId)).toBe(400_000);
    await ok(app, ev('adjust', -50_000));
    await ok(app, ev('resolve'));
    expect(await debt(supplierId)).toBe(350_000);
    await ok(app, ev('cancel'));
    expect(await debt(supplierId)).toBe(0);
  });
});

describe('D101 · répertoire, hors ligne, règles, isolation', () => {
  it('même fournisseur créé hors ligne sur deux appareils : la seconde fiche renvoie à la première, rien n’est perdu', async () => {
    const name = `Brakina ${newId().slice(-5)}`;
    const a = newId();
    const b = newId();
    const other = new Device(club.id, keeper.memberId);
    const at = new Date();
    await ok(
      app,
      keeper.op('supplier.save', { supplierId: a, name, active: true }, { offline: true, at }),
    );
    const second = await ok(
      app,
      other.op(
        'supplier.save',
        { supplierId: b, name: `SARL ${name.toUpperCase()}`, active: true },
        { offline: true, at },
      ),
    );
    expect(second.result['mergedInto']).toBe(a);
    const r = await ok(
      app,
      receive(
        { supplierId: b, lines: [{ productId: skol, qty: 6, unitCostFg: 8_000 }] },
        { offline: true, at },
      ),
    );
    expect(r.result['supplierId']).toBe(a);
  });

  it('livraison hors ligne avec un nouveau fournisseur, puis reprise de la synchronisation sans doublon', async () => {
    const supplierId = newId();
    const at = new Date(Date.now() - 5_000);
    const s = keeper.op(
      'supplier.save',
      {
        supplierId,
        name: `Dépôt Kaloum ${supplierId.slice(-5)}`,
        phone: '+224622000111',
        active: true,
      },
      { offline: true, at },
    );
    const rec = receive(
      {
        supplierId,
        documentKind: 'none',
        lines: [{ productId: redbull, qty: 12, unitCostFg: 12_000 }],
      },
      { offline: true, at },
    );
    const before = await free(redbull);
    await ok(app, s);
    await ok(app, rec);
    // Coupure avant l'accusé de réception : l'appareil renvoie ; même résultat, aucun double mouvement.
    const again = await apply(app, rec);
    expect(again.replay).toBe(true);
    expect(await free(redbull)).toBe(before + 12);
    expect(await txCount(rec.id)).toBe(1);
  });

  it('règles : fournisseur obligatoire, document obligatoire, crédit interdit, plafond, double contrôle', async () => {
    await withRule('supply.supplier_required', true, async () => {
      const r = await apply(
        app,
        receive({
          supplierName: 'Inconnu',
          lines: [{ productId: skol, qty: 1, unitCostFg: 8_000 }],
        }),
      );
      expect(r.errorCode).toBe('VALIDATION');
    });
    const { supplierId } = await supplier('Fournisseur Règles');
    await withRule('supply.no_document_allowed', false, async () => {
      const r = await apply(
        app,
        receive({
          supplierId,
          documentKind: 'none',
          lines: [{ productId: skol, qty: 1, unitCostFg: 8_000 }],
        }),
      );
      expect(r.errorCode).toBe('VALIDATION');
    });
    await withRule('supply.credit_allowed', false, async () => {
      const r = await apply(
        app,
        keeper.op('supplier.invoice', {
          invoiceId: newId(),
          supplierId,
          docKind: 'receipt',
          amountFg: 10_000,
        }),
      );
      expect(r.errorCode).toBe('VALIDATION');
    });
    await withRule('supply.approval_threshold_fg', 1_000_000, async () => {
      const r = await apply(
        app,
        keeper.op('supplier.invoice', {
          invoiceId: newId(),
          supplierId,
          docKind: 'invoice',
          amountFg: 2_000_000,
        }),
      );
      expect(r.errorCode).toBe('RIGHT_DENIED');
      await ok(
        app,
        owner.op('supplier.invoice', {
          invoiceId: newId(),
          supplierId,
          docKind: 'invoice',
          amountFg: 2_000_000,
        }),
      );
    });
    await withRule('supply.cost_required', false, async () => {
      const r = await ok(app, receive({ lines: [{ productId: skol, qty: 3 }] }));
      expect(r.result['costPending']).toBe(true);
    });
    expect((await apply(app, receive({ lines: [{ productId: skol, qty: 3 }] }))).errorCode).toBe(
      'VALIDATION',
    );
    await withRule('supply.dual_check', true, async () => {
      const r = await apply(
        app,
        receive({ lines: [{ productId: skol, qty: 1, unitCostFg: 8_000 }] }),
      );
      expect(r.errorCode).toBe('VALIDATION');
    });
  });

  it('droits : un serveur ne crée pas de fournisseur ; occasionnels interdits si la règle le dit', async () => {
    const w = new Device(club.id, club.waiters[0]!);
    expect(
      (
        await apply(
          app,
          w.op('supplier.save', { supplierId: newId(), name: 'Essai', active: true }),
        )
      ).errorCode,
    ).toBe('RIGHT_DENIED');
    await withRule('supply.occasional_allowed', false, async () => {
      const r = await apply(
        app,
        keeper.op('supplier.save', {
          supplierId: newId(),
          name: 'Vendeur ambulant',
          occasional: true,
          active: true,
        }),
      );
      expect(r.errorCode).toBe('VALIDATION');
    });
  });

  it('isolation : un autre établissement ne voit ni n’utilise les fournisseurs de celui-ci', async () => {
    const { supplierId } = await supplier('Fournisseur Privé');
    const baobab = fx.clubs.baobab;
    const foreign = new Device(baobab.id, baobab.owner);
    const r = await apply(
      app,
      foreign.op('supplier.invoice', {
        invoiceId: newId(),
        supplierId,
        docKind: 'invoice',
        amountFg: 1_000,
      }),
    );
    expect(r.errorCode).toBe('NOT_FOUND');
    const p = await apply(
      app,
      foreign.op('supplier.pay', { paymentId: newId(), supplierId, sources: ownerFunds(1_000) }),
    );
    expect(p.errorCode).toBe('NOT_FOUND');
  });
});
