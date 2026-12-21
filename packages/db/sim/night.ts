// Simulation d'une soirée complète pour les trois établissements D31, en parallèle (point de validation B).
// Commandes simultanées, ventes directes, crédits, annulations, refus, transferts de stock et d'argent,
// dépenses, coupures d'Internet (saisies hors ligne envoyées en retard), renvois réseau (doublons),
// puis clôture centralisée. Un modèle de référence indépendant (calculé en mémoire à partir des prix du
// jeu de données) est comparé aux chiffres de la base.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OperationEnvelope } from '@noctis/domain';
import pg from 'pg';
import { ROOT, adminUrl, appUrl } from '../src/config.ts';
import { applyOperation, payloadHash, type ApplyResult } from '../src/engine/apply.ts';
import { closingFigures } from '../src/engine/handlers/night.ts';
import type { FxClub, FxProduct } from '../src/fixtures.ts';
import { migrate } from '../src/migrate.ts';
import { Device, newId } from '../src/ops.ts';
import { createPool } from '../src/pool.ts';
import { seed } from '../src/seed.ts';

/**
 * Scénarios de référence FIGÉS, pour comparer les performances d'une version à l'autre (consigne du point C).
 * Mêmes paramètres et même aléa (graines fixes) à chaque passage ; seul l'ordre exact des envois concurrents
 * varie, d'où un nombre d'opérations très proche (à quelques dizaines près) mais pas strictement identique.
 * Ne jamais modifier un scénario existant : en créer un nouveau (reference-v2…) et le noter dans
 * docs/tests/Simulation_reference.md.
 */
export const SCENARIOS = {
  'reference-v1': {
    ordersPerWaiter: 20,
    pauseMs: 0,
    label: 'capacité : soirée compressée, 20 commandes par serveur',
  },
  'peak-v1': {
    ordersPerWaiter: 6,
    pauseMs: 10_000,
    label: 'pointe réaliste ×10 : 6 commandes par serveur, une toutes les ~10 s',
  },
} as const;
export type ScenarioName = keyof typeof SCENARIOS;

const argScenario = (() => {
  const i = process.argv.indexOf('--scenario');
  return i > 0 ? process.argv[i + 1] : undefined;
})();
const SCENARIO: ScenarioName | null =
  argScenario && argScenario in SCENARIOS ? (argScenario as ScenarioName) : null;
if (argScenario && !SCENARIO)
  throw new Error(`Scénario inconnu : ${argScenario} (${Object.keys(SCENARIOS).join(', ')})`);

let ORDERS_PER_WAITER = SCENARIO
  ? SCENARIOS[SCENARIO].ordersPerWaiter
  : Number(process.env['SIM_ORDERS'] ?? 20);
/** Pause moyenne entre deux commandes d'un même serveur (0 = test de capacité, soirée compressée). */
let PAUSE_MS = SCENARIO ? SCENARIOS[SCENARIO].pauseMs : Number(process.env['SIM_PAUSE_MS'] ?? 0);
const RESULT_NAME = SCENARIO
  ? `${SCENARIO}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`
  : (process.env['SIM_NAME'] ?? 'night-results');

// ---------- Aléa reproductible ----------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Mesures ----------
interface Metric {
  club: string;
  type: string;
  ms: number;
  status: string;
  replay: boolean;
  offline: boolean;
}

const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

// ---------- Modèle de référence (indépendant du moteur) ----------
class Model {
  salesByCounter = new Map<string, number>();
  drawer = new Map<string, number>(); // shiftId → espèces attendues
  waiterCash = new Map<string, number>();
  stock = new Map<string, number>(); // `${locationId}|${productId}` → unités théoriques
  credits = 0;
  expenses = 0;
  safe = 0;
  orders = 0;
  lines = 0;
  linesCancelled = 0;
  mobileConfirmed = 0;
  add(map: Map<string, number>, k: string, v: number) {
    map.set(k, (map.get(k) ?? 0) + v);
  }
}

interface LineState {
  lineId: string;
  product: FxProduct;
  qty: number;
  unitPrice: number;
  counterId: string;
  status: 'pending' | 'accepted' | 'refused' | 'delivered' | 'cancelled';
}

class ClubSim {
  readonly club: FxClub;
  readonly pool: pg.Pool;
  readonly rng: () => number;
  readonly m = new Model();
  readonly metrics: Metric[] = [];
  readonly anomalies: string[] = [];
  readonly expectedRejections = new Map<string, number>();
  nightId = newId();
  shifts = new Map<string, string>(); // counterId → shiftId
  holders = new Map<string, Device>(); // counterId → appareil du titulaire
  gp: Device;
  owner: Device;
  storekeeper: Device;
  closingMs = 0;
  offlineOps = 0;

  constructor(club: FxClub, pool: pg.Pool, seedNo: number) {
    this.club = club;
    this.pool = pool;
    this.rng = mulberry32(seedNo);
    this.gp = new Device(club.id, club.headManager);
    this.owner = new Device(club.id, club.owner);
    this.storekeeper = new Device(club.id, club.storekeeper);
  }

  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.rng() * xs.length)]!;
  }

  /** Envoie une opération ; 5 % des envois sont répétés (renvoi réseau) et doivent être rejoués à l'identique. */
  async send(op: OperationEnvelope, expected: (string | null)[] = [null]): Promise<ApplyResult> {
    const t = performance.now();
    const r = await applyOperation(this.pool, op);
    this.metrics.push({
      club: this.club.key,
      type: op.type,
      ms: performance.now() - t,
      status: r.status,
      replay: false,
      offline: op.capturedOffline,
    });
    if (!expected.includes(r.errorCode))
      this.anomalies.push(
        `${op.type} → ${r.status} ${r.errorCode ?? ''} ${JSON.stringify(r.result)}`,
      );
    else if (r.errorCode)
      this.expectedRejections.set(r.errorCode, (this.expectedRejections.get(r.errorCode) ?? 0) + 1);
    if (this.rng() < 0.05) {
      const t2 = performance.now();
      const again = await applyOperation(this.pool, op);
      this.metrics.push({
        club: this.club.key,
        type: op.type,
        ms: performance.now() - t2,
        status: again.status,
        replay: true,
        offline: op.capturedOffline,
      });
      if (
        !again.replay ||
        again.status !== r.status ||
        JSON.stringify(again.result) !== JSON.stringify(r.result)
      )
        this.anomalies.push(`Rejeu non identique pour ${op.type}`);
    }
    return r;
  }

  priceFor(p: FxProduct, vip: boolean) {
    return vip ? p.vipPriceFg : p.priceFg;
  }

  randomProduct(): FxProduct {
    const weights: [string, number][] = [
      ['skol', 30],
      ['guinness', 18],
      ['coca', 14],
      ['eau', 10],
      ['redbull', 8],
      ['malta', 6],
      ['jus', 4],
      ['vin', 3],
      ['jwblack', 2],
      ['absolut', 2],
      ['hennessy', 1.5],
      ['moet', 1.5],
    ];
    let x = this.rng() * weights.reduce((a, [, w]) => a + w, 0);
    for (const [k, w] of weights) {
      x -= w;
      if (x <= 0) return this.club.products.find((p) => p.key === k)!;
    }
    return this.club.products[0]!;
  }

  // ---------- Ouverture ----------
  async open(): Promise<void> {
    await this.send(
      this.gp.op('night.open', {
        nightId: this.nightId,
        label: 'Simulation',
        openingMode: 'manager',
      }),
    );
    for (const ct of this.club.counters) {
      const dev =
        ct.holder === this.club.headManager ? this.gp : new Device(this.club.id, ct.holder);
      const shiftId = newId();
      await this.send(
        dev.op('shift.open', {
          shiftId,
          nightId: this.nightId,
          counterId: ct.id,
          holderMemberId: ct.holder,
          kind: 'regular',
        }),
      );
      this.shifts.set(ct.id, shiftId);
      this.holders.set(ct.id, dev);
      this.m.drawer.set(shiftId, 0);
      for (const p of this.club.products)
        this.m.stock.set(`${ct.shelfId}|${p.id}`, p.initialCounter);
    }
    // Réassort : chaque magasin répartit la moitié de son stock entre les comptoirs (transfert en deux temps).
    for (const [si, storeroom] of this.club.storerooms.entries()) {
      const targets = this.club.counters.filter((_, i) => i % this.club.storerooms.length === si);
      for (const p of this.club.products) {
        const share = Math.floor(p.initialStoreroom / 2 / targets.length);
        if (share <= 0) continue;
        for (const ct of targets) {
          const transferId = newId();
          await this.send(
            this.storekeeper.op('stock.transfer.send', {
              transferId,
              productId: p.id,
              fromLocationId: storeroom,
              toLocationId: ct.shelfId,
              qty: share,
            }),
          );
          // Le titulaire du comptoir réceptionne et compte ; un carton manque une fois par club (écart enregistré).
          const missing = p.key === 'skol' && ct === targets[0] && si === 0 ? 1 : 0;
          const r = await this.send(
            this.holders
              .get(ct.id)!
              .op('stock.transfer.receive', { transferId, qtyReceived: share - missing }),
          );
          if (r.status === 'applied')
            this.m.add(this.m.stock, `${ct.shelfId}|${p.id}`, share - missing);
        }
      }
    }
  }

  // ---------- Service ----------
  async waiterLoop(waiterId: string, index: number): Promise<void> {
    const dev = new Device(this.club.id, waiterId);
    // 20 % des serveurs subissent une coupure : leurs commandes 5 à 8 sont saisies hors ligne et envoyées plus tard.
    const outage = this.rng() < 0.2 ? { from: 5, to: 8 } : null;
    const offlineBuffer: (() => Promise<void>)[] = [];
    let cashSinceHandover = 0;
    for (let k = 1; k <= ORDERS_PER_WAITER; k++) {
      const offline = outage !== null && k >= outage.from && k <= outage.to;
      const counter = this.pick(this.club.counters);
      const table = this.club.tables[(index * 7 + k * 13) % this.club.tables.length]!;
      const lines: LineState[] = Array.from({ length: 1 + Math.floor(this.rng() * 3) }, () => {
        const product = this.randomProduct();
        const qty = product.priceFg >= 250_000 ? 1 : 1 + Math.floor(this.rng() * 3);
        return {
          lineId: newId(),
          product,
          qty,
          unitPrice: this.priceFor(product, table.vip),
          counterId: counter.id,
          status: 'pending' as const,
        };
      });
      const tabId = newId();
      const op = dev.op(
        'order.create',
        {
          orderId: newId(),
          nightId: this.nightId,
          counterId: counter.id,
          tab: { tabId, isNew: true, tableId: table.id },
          lines: lines.map((l) => ({
            lineId: l.lineId,
            saleFormatId: l.product.formatId,
            qty: l.qty,
          })),
        },
        { offline },
      );
      const process = async () => {
        const r = await this.send(op);
        if (r.status !== 'applied') return;
        this.m.orders++;
        this.m.lines += lines.length;
        cashSinceHandover += await this.serve(dev, tabId, lines, counter.id);
      };
      if (offline) {
        this.offlineOps++;
        offlineBuffer.push(process);
        if (k === outage.to) {
          await sleep(30); // retour du réseau
          for (const p of offlineBuffer) await p(); // envoi dans l'ordre de l'appareil
          offlineBuffer.length = 0;
        }
        continue;
      }
      await process();
      // Remise d'espèces au comptoir toutes les ~5 commandes (D6 : deux temps).
      if (cashSinceHandover > 0 && k % 5 === 0) {
        await this.handover(dev, counter.id, cashSinceHandover);
        cashSinceHandover = 0;
      }
      await sleep(PAUSE_MS > 0 ? PAUSE_MS * 2 * this.rng() : this.rng() * 5);
    }
    const left = this.m.waiterCash.get(waiterId) ?? 0;
    if (left > 0) await this.handover(dev, this.club.counters[0]!.id, left);
  }

  async handover(dev: Device, counterId: string, amount: number): Promise<void> {
    const held = this.m.waiterCash.get(dev.memberId) ?? 0;
    const value = Math.min(amount, held);
    if (value <= 0) return;
    const shiftId = this.shifts.get(counterId)!;
    const transferId = newId();
    const r = await this.send(
      dev.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId: this.nightId,
        toShiftId: shiftId,
        amountFg: value,
      }),
    );
    if (r.status !== 'applied') return;
    this.m.add(this.m.waiterCash, dev.memberId, -value);
    // Une remise sur 40 est comptée avec 5 000 FG de moins : écart à examiner, au nom de l'émetteur.
    const short = this.rng() < 0.025 ? 5_000 : 0;
    const c = await this.send(
      this.holders
        .get(counterId)!
        .op('money.transfer.confirm', { transferId, amountReceivedFg: value - short }),
    );
    if (c.status === 'applied') this.m.add(this.m.drawer, shiftId, value - short);
  }

  /** Décision, remise, annulations éventuelles et règlement d'une commande ; renvoie les espèces encaissées. */
  async serve(dev: Device, tabId: string, lines: LineState[], counterId: string): Promise<number> {
    const holder = this.holders.get(counterId)!;
    const shelf = this.club.counters.find((c) => c.id === counterId)!.shelfId;
    // 4 % des lignes annulées par le serveur avant décision.
    for (const l of lines) {
      if (this.rng() < 0.04) {
        const r = await this.send(
          dev.op('line.cancel', {
            cancellationId: newId(),
            lineId: l.lineId,
            qty: l.qty,
            reason: 'Client a changé d’avis',
          }),
        );
        if (r.status === 'applied') {
          l.status = 'cancelled';
          this.m.linesCancelled++;
        }
      }
    }
    const pending = lines.filter((l) => l.status === 'pending');
    if (pending.length) {
      // 3 % de refus (rupture annoncée par le comptoir).
      const decisions = pending.map((l) => ({ lineId: l.lineId, accept: this.rng() >= 0.03 }));
      const r = await this.send(
        holder.op('line.decide', {
          decisions: decisions.map((d) => (d.accept ? d : { ...d, reason: 'Rupture au comptoir' })),
        }),
        [null, 'STOCK_INSUFFICIENT'],
      );
      if (r.status === 'applied') {
        for (const d of decisions) {
          const l = lines.find((x) => x.lineId === d.lineId)!;
          l.status = d.accept ? 'accepted' : 'refused';
          if (d.accept) this.m.add(this.m.stock, `${shelf}|${l.product.id}`, -l.qty);
        }
      } else {
        // Stock insuffisant : le comptoir refuse toute la commande.
        await this.send(
          holder.op('line.decide', {
            decisions: pending.map((l) => ({
              lineId: l.lineId,
              accept: false,
              reason: 'Rupture de stock',
            })),
          }),
        );
        for (const l of pending) l.status = 'refused';
      }
    }
    const accepted = lines.filter((l) => l.status === 'accepted');
    // 2 % annulés par le gérant d'origine après acceptation (réservation libérée).
    for (const l of accepted) {
      if (this.rng() < 0.02) {
        const r = await this.send(
          holder.op('line.cancel', {
            cancellationId: newId(),
            lineId: l.lineId,
            qty: l.qty,
            reason: 'Erreur de saisie',
          }),
        );
        if (r.status === 'applied') {
          l.status = 'cancelled';
          this.m.linesCancelled++;
          this.m.add(this.m.stock, `${shelf}|${l.product.id}`, l.qty);
        }
      }
    }
    const toDeliver = lines.filter((l) => l.status === 'accepted');
    if (toDeliver.length) {
      const r = await this.send(
        holder.op('line.deliver', {
          deliveries: toDeliver.map((l) => ({ deliveryId: newId(), lineId: l.lineId, qty: l.qty })),
        }),
      );
      if (r.status === 'applied')
        for (const l of toDeliver) {
          l.status = 'delivered';
          this.m.add(this.m.salesByCounter, counterId, l.qty * l.unitPrice);
        }
    }
    // 1 % annulés après remise (boisson renversée) : la vente est annulée, la boisson devient une perte.
    for (const l of lines.filter((x) => x.status === 'delivered')) {
      if (this.rng() < 0.01) {
        const r = await this.send(
          holder.op('line.cancel', {
            cancellationId: newId(),
            lineId: l.lineId,
            qty: l.qty,
            reason: 'Verre renversé',
            outcome: 'broken',
          }),
        );
        if (r.status === 'applied') {
          l.status = 'cancelled';
          this.m.linesCancelled++;
          this.m.add(this.m.salesByCounter, counterId, -l.qty * l.unitPrice);
        }
      }
    }
    const due = lines.filter((l) => l.status === 'delivered');
    const total = due.reduce((a, l) => a + l.qty * l.unitPrice, 0);
    if (total === 0) return 0;
    const allocations = due.map((l) => ({ lineId: l.lineId, amountFg: l.qty * l.unitPrice }));
    const x = this.rng();
    if (x < 0.05) {
      // Crédit accordé par le patron (D34) : confirmation personnelle depuis SON téléphone, liée à
      // l'opération EXACTE (D35 : identifiant + empreinte du contenu présenté au patron).
      const credit = dev.op('credit.grant', {
        creditId: newId(),
        tabId,
        customerName: 'Client fictif',
        authorization: { mode: 'confirmation', by: this.club.owner },
        allocations,
      });
      await this.send(
        this.owner.op('approval.grant', {
          approvalId: newId(),
          targetOperationId: credit.id,
          targetHash: payloadHash(credit),
          permissionKey: 's25.accorder_un_credit',
          requesterMemberId: dev.memberId,
          maxAmountFg: total,
          validMinutes: 15,
        }),
      );
      const r = await this.send(credit);
      if (r.status === 'applied') this.m.credits += total;
      return 0;
    }
    if (x < 0.25) {
      // Mobile money : déclaré par le serveur, confirmé par le titulaire du comptoir.
      const paymentId = newId();
      const r = await this.send(
        dev.op('payment.record', {
          paymentId,
          tabId,
          method: 'mobile_money',
          amountFg: total,
          moneyAccountId: this.club.mobileMoneyId,
          allocations,
        }),
      );
      if (r.status === 'applied') {
        const c = await this.send(holder.op('payment.confirm', { paymentId, accept: true }));
        if (c.status === 'applied') this.m.mobileConfirmed += total;
      }
      return 0;
    }
    const r = await this.send(
      dev.op('payment.record', {
        paymentId: newId(),
        tabId,
        method: 'cash',
        amountFg: total,
        allocations,
      }),
    );
    if (r.status !== 'applied') return 0;
    this.m.add(this.m.waiterCash, dev.memberId, total);
    return total;
  }

  /** Ventes directes au comptoir par le titulaire, en continu pendant le service. */
  async counterLoop(counterId: string, count: number): Promise<void> {
    const dev = this.holders.get(counterId)!;
    const shiftId = this.shifts.get(counterId)!;
    const shelf = this.club.counters.find((c) => c.id === counterId)!.shelfId;
    for (let i = 0; i < count; i++) {
      const p = this.randomProduct();
      if (p.priceFg >= 250_000) continue;
      const qty = 1 + Math.floor(this.rng() * 2);
      const r = await this.send(
        dev.op('sale.direct', {
          orderId: newId(),
          nightId: this.nightId,
          counterId,
          paymentId: newId(),
          method: 'cash',
          lines: [{ lineId: newId(), saleFormatId: p.formatId, qty }],
        }),
        [null, 'STOCK_INSUFFICIENT'],
      );
      if (r.status === 'applied') {
        this.m.orders++;
        this.m.lines++;
        this.m.add(this.m.salesByCounter, counterId, qty * p.priceFg);
        this.m.add(this.m.drawer, shiftId, qty * p.priceFg);
        this.m.add(this.m.stock, `${shelf}|${p.id}`, -qty);
      }
      await sleep(PAUSE_MS > 0 ? PAUSE_MS * 2 * this.rng() : this.rng() * 10);
    }
    // Une dépense par comptoir (glace, jetons…) payée par la caisse.
    const amount = 25_000 + Math.floor(this.rng() * 4) * 5_000;
    const r = await this.send(
      dev.op('expense.record', {
        expenseId: newId(),
        nightId: this.nightId,
        category: 'Fournitures',
        description: 'Glace et serviettes',
        amountFg: amount,
        fromShiftId: shiftId,
      }),
      [null, 'FUNDS_INSUFFICIENT'],
    );
    if (r.status === 'applied') {
      this.m.expenses += amount;
      this.m.add(this.m.drawer, shiftId, -amount);
    }
  }

  /** Comptoir hors ligne : une acceptation saisie hors ligne dépasse le stock (le service a eu lieu). */
  async offlineCounterScenario(): Promise<void> {
    const ct = this.club.counters[this.club.counters.length - 1]!;
    const holder = this.holders.get(ct.id)!;
    const moet = this.club.products.find((p) => p.key === 'moet')!;
    const key = `${ct.shelfId}|${moet.id}`;
    const available = Math.max(0, this.m.stock.get(key) ?? 0);
    const waiter = new Device(this.club.id, this.club.waiters[0]!);
    const tabId = newId();
    const lineId = newId();
    const qty = available + 2;
    const o = await this.send(
      waiter.op('order.create', {
        orderId: newId(),
        nightId: this.nightId,
        counterId: ct.id,
        tab: { tabId, isNew: true },
        lines: [{ lineId, saleFormatId: moet.formatId, qty }],
      }),
    );
    if (o.status !== 'applied') return;
    this.m.orders++;
    this.m.lines++;
    const decide = holder.op(
      'line.decide',
      { decisions: [{ lineId, accept: true }] },
      { offline: true },
    );
    const deliver = holder.op(
      'line.deliver',
      { deliveries: [{ deliveryId: newId(), lineId, qty }] },
      { offline: true },
    );
    this.offlineOps += 2;
    await sleep(50); // coupure du comptoir
    await this.send(decide);
    await this.send(deliver);
    this.m.add(this.m.stock, key, -qty);
    this.m.add(this.m.salesByCounter, ct.id, qty * moet.priceFg);
    const r = await this.send(
      waiter.op('payment.record', {
        paymentId: newId(),
        tabId,
        method: 'cash',
        amountFg: qty * moet.priceFg,
        allocations: [{ lineId, amountFg: qty * moet.priceFg }],
      }),
    );
    if (r.status === 'applied') {
      this.m.add(this.m.waiterCash, waiter.memberId, qty * moet.priceFg);
      await this.handover(waiter, ct.id, qty * moet.priceFg);
    }
  }

  // ---------- Clôture centralisée ----------
  async close(): Promise<Record<string, unknown>> {
    const t0 = performance.now();
    await this.send(this.gp.op('night.end_service', { nightId: this.nightId }));
    // Comptage des caisses : on compte ce que le modèle attend ; une caisse présente un manque de 10 000 FG.
    let first = true;
    for (const ct of this.club.counters) {
      const shiftId = this.shifts.get(ct.id)!;
      const holder = this.holders.get(ct.id)!;
      const expected = this.m.drawer.get(shiftId) ?? 0;
      const counted = first ? expected - 10_000 : expected;
      first = false;
      const r = await this.send(
        holder.op('shift.close', {
          shiftId,
          cashCountId: newId(),
          countedCashFg: Math.max(0, counted),
        }),
      );
      const varianceFg = r.result['varianceFg'] as number | undefined;
      const expectedDb = r.result['expectedFg'] as number | undefined;
      if (expectedDb !== expected)
        this.anomalies.push(
          `Caisse ${ct.name} : attendu base ${String(expectedDb)} ≠ modèle ${expected}`,
        );
      if (varianceFg !== counted - expected)
        this.anomalies.push(`Caisse ${ct.name} : écart inattendu ${String(varianceFg)}`);
      this.m.drawer.set(shiftId, Math.max(0, counted));
      // Dépôt au coffre en deux temps : le titulaire déclare, le gérant principal (ou le patron) reçoit.
      const amount = Math.max(0, counted);
      if (amount > 0) {
        const transferId = newId();
        await this.send(
          holder.op('money.transfer.declare', {
            transferId,
            kind: 'safe_deposit',
            nightId: this.nightId,
            fromShiftId: shiftId,
            toMoneyAccountId: this.club.safeId,
            amountFg: amount,
          }),
        );
        const receiver = holder.memberId === this.club.headManager ? this.owner : this.gp;
        const c = await this.send(
          receiver.op('money.transfer.confirm', { transferId, amountReceivedFg: amount }),
        );
        if (c.status === 'applied') this.safeAdd(amount);
      }
    }
    // Inventaire de fin de soirée du premier comptoir : une bouteille de vin manque.
    const ct0 = this.club.counters[0]!;
    const countLines = this.club.products.map((p) => {
      const theo = this.m.stock.get(`${ct0.shelfId}|${p.id}`) ?? 0;
      return { productId: p.id, countedQty: Math.max(0, p.key === 'vin' ? theo - 1 : theo) };
    });
    const cnt = await this.send(
      this.gp.op('stock.count', {
        countId: newId(),
        locationId: ct0.shelfId,
        kind: 'closing',
        lines: countLines,
      }),
    );
    const variances =
      (cnt.result['variances'] as { productId: string; qty: number }[] | undefined) ?? [];
    const prov = await this.send(this.gp.op('night.close_provisional', { nightId: this.nightId }));
    const fin = await this.send(this.gp.op('night.close_final', { nightId: this.nightId }), [
      null,
      'CLOSING_BLOCKED',
    ]);
    this.closingMs = performance.now() - t0;
    return {
      provisional: prov.result,
      final: fin.status === 'applied' ? fin.result : { blocked: fin.result },
      countVariances: variances,
    };
  }

  safeAdd(v: number) {
    this.m.safe += v;
  }
}

// ---------- Contrôles : modèle ↔ base ----------
async function reconcile(sim: ClubSim, admin: pg.Pool): Promise<Record<string, unknown>> {
  const c = await admin.connect();
  const checks: Record<string, { model: unknown; db: unknown; ok: boolean }> = {};
  const check = (k: string, model: unknown, db: unknown) =>
    (checks[k] = { model, db, ok: JSON.stringify(model) === JSON.stringify(db) });
  try {
    await c.query('BEGIN');
    const ctxLike = {
      clubId: sim.club.id,
      q: async <T>(s: string, p: unknown[] = []) => (await c.query(s, p)).rows as T[],
      one: async <T>(s: string, p: unknown[]) => (await c.query(s, p)).rows[0] as T,
    };
    const figures = await closingFigures(ctxLike as never, sim.nightId);
    const byCounter = new Map(
      (figures['salesByCounter'] as { counterId: string; salesFg: number }[]).map((x) => [
        x.counterId,
        x.salesFg,
      ]),
    );
    for (const ct of sim.club.counters)
      check(`ventes ${ct.name}`, sim.m.salesByCounter.get(ct.id) ?? 0, byCounter.get(ct.id) ?? 0);
    check(
      'ventes totales',
      [...sim.m.salesByCounter.values()].reduce((a, b) => a + b, 0),
      figures['salesFg'],
    );
    check('commandes', sim.m.orders, figures['orders']);
    check('lignes', sim.m.lines, figures['lines']);
    check('crédits accordés', sim.m.credits, figures['credits_fg']);
    check('dépenses', sim.m.expenses, figures['expenses_fg']);
    const bal = async (kind: string, extra = '', p: unknown[] = []) =>
      (
        await c.query<{ s: number }>(
          `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id WHERE b.club_id = $1 AND a.kind = $2 ${extra}`,
          [sim.club.id, kind, ...p],
        )
      ).rows[0]?.s ?? 0;
    check('coffre', sim.m.safe, await bal('safe'));
    check('mobile money confirmé', sim.m.mobileConfirmed, await bal('mobile'));
    check('espèces chez les serveurs', 0, await bal('waiter_cash'));
    check('argent en transit', 0, await bal('transit'));
    check('caisses après dépôt', 0, await bal('drawer'));
    // Stock : physique (base) = théorique (modèle) − manques hors ligne enregistrés + écarts d'inventaire.
    // Les manques de transfert sont déjà hors du théorique (le modèle n'ajoute que la quantité reçue).
    let stockMismatch = 0;
    const variances = await c.query<{
      location_id: string;
      product_id: string;
      source: string;
      q: number;
    }>(
      'SELECT location_id, product_id, source, sum(qty)::int AS q FROM club.stock_variance WHERE club_id = $1 GROUP BY 1, 2, 3',
      [sim.club.id],
    );
    const vq = (k: string, source: string) =>
      variances.rows
        .filter((v) => `${v.location_id}|${v.product_id}` === k && v.source === source)
        .reduce((a, v) => a + v.q, 0);
    for (const ct of sim.club.counters)
      for (const p of sim.club.products) {
        const k = `${ct.shelfId}|${p.id}`;
        const physical =
          (await bal('stock_free', 'AND a.location_id = $3 AND a.product_id = $4', [
            ct.shelfId,
            p.id,
          ])) +
          (await bal('stock_reserved', 'AND a.location_id = $3 AND a.product_id = $4', [
            ct.shelfId,
            p.id,
          ]));
        const expectedPhysical =
          (sim.m.stock.get(k) ?? 0) - vq(k, 'offline_excess') + vq(k, 'count');
        if (physical !== expectedPhysical) {
          stockMismatch++;
          sim.anomalies.push(
            `Stock ${ct.name} ${p.name} : base ${physical} ≠ attendu ${expectedPhysical}`,
          );
        }
      }
    check('stock des comptoirs (produits en écart non expliqué)', 0, stockMismatch);
    const [unbalanced] = (
      await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM (SELECT 1 FROM club.ledger_entry e JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE e.club_id = $1 GROUP BY e.tx_id, a.unit, a.product_id HAVING sum(e.amount) <> 0) x`,
        [sim.club.id],
      )
    ).rows;
    check('transactions déséquilibrées', 0, unbalanced?.n);
    const [neg] = (
      await c.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM club.ledger_balance WHERE club_id = $1 AND non_negative AND balance < 0',
        [sim.club.id],
      )
    ).rows;
    check('soldes négatifs interdits', 0, neg?.n);
    const [drift] = (
      await c.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM club.ledger_balance b WHERE b.club_id = $1 AND b.balance <> (SELECT coalesce(sum(amount), 0) FROM club.ledger_entry e WHERE e.club_id = b.club_id AND e.account_id = b.account_id)',
        [sim.club.id],
      )
    ).rows;
    check('soldes ≠ somme des écritures', 0, drift?.n);
    const [overpaid] = (
      await c.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM club.order_line WHERE club_id = $1 AND paid_fg + credited_fg > (qty - cancelled_qty) * (unit_price_fg - unit_discount_fg)',
        [sim.club.id],
      )
    ).rows;
    check('lignes payées au-delà du dû', 0, overpaid?.n);
    const [unpaid] = (
      await c.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM club.order_line WHERE club_id = $1 AND status = 'delivered' AND paid_fg + credited_fg <> (qty - cancelled_qty) * (unit_price_fg - unit_discount_fg)",
        [sim.club.id],
      )
    ).rows;
    check('lignes servies non soldées', 0, unpaid?.n);
    await c.query('ROLLBACK');
    return { figures, checks };
  } finally {
    c.release();
  }
}

/** Simulation complète (aussi utilisée comme test de non-régression, en petit format). */
export async function runSimulation(
  opts: { db?: string; ordersPerWaiter?: number; pauseMs?: number; quiet?: boolean } = {},
) {
  const DB = opts.db ?? 'noctis_sim';
  if (opts.ordersPerWaiter !== undefined) ORDERS_PER_WAITER = opts.ordersPerWaiter;
  if (opts.pauseMs !== undefined) PAUSE_MS = opts.pauseMs;
  const t0 = performance.now();
  const boot = new pg.Client({ connectionString: adminUrl('test', 'postgres') });
  await boot.connect();
  await boot.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await boot.query(`CREATE DATABASE ${DB} TEMPLATE template0 ENCODING 'UTF8'`);
  await boot.end();
  await migrate(adminUrl('test', DB));
  const seeded = await seed(adminUrl('test', DB), appUrl('test', DB));
  const pool = createPool(appUrl('test', DB), 30);
  const admin = createPool(adminUrl('test', DB), 4);
  const sims = Object.values(seeded.fixtures.clubs).map(
    (club, i) => new ClubSim(club, pool, 1000 + i),
  );
  if (!opts.quiet)
    console.info(
      `Base ${DB} prête (${Math.round(performance.now() - t0)} ms). Soirée simulée : ${ORDERS_PER_WAITER} commandes par serveur, pause moyenne ${PAUSE_MS} ms.`,
    );

  const tService = performance.now();
  await Promise.all(sims.map((s) => s.open()));
  await Promise.all(
    sims.flatMap((s) => [
      ...s.club.waiters.map((w, i) => s.waiterLoop(w, i)),
      ...s.club.counters.map((ct) =>
        s.counterLoop(
          ct.id,
          Math.ceil((ORDERS_PER_WAITER * s.club.waiters.length) / s.club.counters.length / 4),
        ),
      ),
      s.offlineCounterScenario(),
    ]),
  );
  const serviceMs = performance.now() - tService;
  const closings = await Promise.all(sims.map((s) => s.close()));
  const results = [];
  for (const [i, s] of sims.entries()) {
    const rec = await reconcile(s, admin);
    const ms = s.metrics.filter((m) => !m.replay).map((m) => m.ms);
    const byType: Record<string, { n: number; p50: number; p95: number }> = {};
    for (const t of new Set(s.metrics.map((m) => m.type))) {
      const xs = s.metrics.filter((m) => m.type === t && !m.replay).map((m) => m.ms);
      byType[t] = { n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95) };
    }
    const server = await admin.query<{ p50: number; p95: number; p99: number }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95,
              percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) AS p99 FROM club.operation WHERE club_id = $1`,
      [s.club.id],
    );
    results.push({
      serverProcessingMs: server.rows[0],
      club: s.club.name,
      plan: s.club.plan,
      waiters: s.club.waiters.length,
      counters: s.club.counters.length,
      operations: ms.length,
      replays: s.metrics.filter((m) => m.replay).length,
      offlineCaptured: s.offlineOps,
      latencyMs: { p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99) },
      closingMs: Math.round(s.closingMs),
      expectedRejections: Object.fromEntries(s.expectedRejections),
      anomalies: s.anomalies,
      closing: closings[i],
      reconciliation: rec,
      byType,
    });
  }
  const all = sims.flatMap((s) => s.metrics.filter((m) => !m.replay));
  const summary = {
    scenario: SCENARIO,
    when: new Date().toISOString(),
    ordersPerWaiter: ORDERS_PER_WAITER,
    pauseMs: PAUSE_MS,
    totalOperations: all.length,
    serviceSeconds: Math.round(serviceMs / 100) / 10,
    throughputOpsPerSec: Math.round(
      all.filter((m) => m.type !== 'night.close_final').length / (serviceMs / 1000),
    ),
    latencyMs: {
      p50: pct(
        all.map((m) => m.ms),
        50,
      ),
      p95: pct(
        all.map((m) => m.ms),
        95,
      ),
      p99: pct(
        all.map((m) => m.ms),
        99,
      ),
    },
    results,
  };
  await pool.end();
  await admin.end();
  return summary;
}

async function main(): Promise<void> {
  const summary = await runSimulation();
  const results = summary.results;
  const dir = join(ROOT, '.local', 'sim');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${RESULT_NAME}.json`);
  writeFileSync(file, JSON.stringify(summary, null, 2));
  for (const r of results) {
    const failed = Object.entries(
      (r.reconciliation as { checks: Record<string, { ok: boolean; model: unknown; db: unknown }> })
        .checks,
    ).filter(([, v]) => !v.ok);
    console.info(
      `${r.club.padEnd(14)} ops ${String(r.operations).padStart(5)}  bout en bout p50 ${r.latencyMs.p50} / p95 ${r.latencyMs.p95} ms  traitement base p50 ${Math.round(r.serverProcessingMs?.p50 ?? 0)} / p95 ${Math.round(r.serverProcessingMs?.p95 ?? 0)} ms  clôture ${r.closingMs} ms  anomalies ${r.anomalies.length}  contrôles en échec ${failed.length}`,
    );
    for (const [k, v] of failed)
      console.info(`   ✗ ${k} : modèle ${JSON.stringify(v.model)} / base ${JSON.stringify(v.db)}`);
    for (const a of r.anomalies.slice(0, 10)) console.info(`   ! ${a}`);
  }
  console.info(
    `Total ${summary.totalOperations} opérations en ${summary.serviceSeconds} s de service — ${summary.throughputOpsPerSec} op/s — p50 ${summary.latencyMs.p50} ms, p95 ${summary.latencyMs.p95} ms`,
  );
  console.info(`Détail : ${file}`);
  if (SCENARIO) {
    // Historique des passages de référence : une ligne par passage, comparable d'une version à l'autre.
    const line = {
      scenario: SCENARIO,
      when: summary.when,
      version: gitVersion(),
      operations: summary.totalOperations,
      opsPerSec: summary.throughputOpsPerSec,
      p50: summary.latencyMs.p50,
      p95: summary.latencyMs.p95,
      p99: summary.latencyMs.p99,
      anomalies: results.reduce((a, r) => a + r.anomalies.length, 0),
    };
    appendFileSync(join(dir, 'history.jsonl'), `${JSON.stringify(line)}\n`);
    const previous = readFileSync(join(dir, 'history.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as typeof line)
      .filter((l) => l.scenario === SCENARIO);
    console.info(`\nHistorique ${SCENARIO} (${SCENARIOS[SCENARIO].label}) :`);
    for (const h of previous.slice(-6))
      console.info(
        `  ${h.when.slice(0, 16)}  ${h.version.padEnd(9)} ${String(h.operations).padStart(6)} ops  ${String(h.opsPerSec).padStart(4)} op/s  p50 ${h.p50} ms  p95 ${h.p95} ms  anomalies ${h.anomalies}`,
      );
  }
}

function gitVersion(): string {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'inconnue';
}

if (import.meta.main)
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
