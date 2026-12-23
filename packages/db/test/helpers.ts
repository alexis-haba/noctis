import type { OperationEnvelope } from '@noctis/domain';
import type pg from 'pg';
import { expect } from 'vitest';
import { adminUrl, appUrl } from '../src/config.ts';
import { applyOperation, payloadHash, type ApplyResult } from '../src/engine/apply.ts';
import { buildFixtures, type FxClub } from '../src/fixtures.ts';
import { Device, newId } from '../src/ops.ts';
import { createPool } from '../src/pool.ts';

export const fx = buildFixtures();
export { newId, Device };

export function pools(): { app: pg.Pool; admin: pg.Pool; close: () => Promise<void> } {
  const app = createPool(appUrl('test'), 20);
  const admin = createPool(adminUrl('test'), 4);
  return {
    app,
    admin,
    close: async () => Promise.all([app.end(), admin.end()]).then(() => undefined),
  };
}

/**
 * D34/D35 : confirmation personnelle du responsable (depuis SON appareil `approver`) pour l'opération
 * EXACTE `target` (identifiant + empreinte de son contenu).
 */
export function grantFor(
  approver: Device,
  target: OperationEnvelope,
  permissionKey: string,
  extra: { maxAmountFg?: number; validMinutes?: number; requesterMemberId?: string } = {},
): OperationEnvelope {
  return approver.op('approval.grant', {
    approvalId: newId(),
    targetOperationId: target.id,
    targetHash: payloadHash(target),
    permissionKey,
    requesterMemberId: extra.requesterMemberId ?? target.memberId,
    validMinutes: extra.validMinutes ?? 15,
    ...(extra.maxAmountFg !== undefined ? { maxAmountFg: extra.maxAmountFg } : {}),
  });
}

export async function apply(pool: pg.Pool, op: OperationEnvelope): Promise<ApplyResult> {
  return applyOperation(pool, op);
}

export async function ok(pool: pg.Pool, op: OperationEnvelope): Promise<ApplyResult> {
  const r = await applyOperation(pool, op);
  expect(r.status, `${op.type} : ${r.errorCode ?? ''} ${JSON.stringify(r.result)}`).toBe('applied');
  return r;
}

/** Requête administrateur (contourne la RLS : réservé aux vérifications des tests). */
export async function sql<T extends object = Record<string, unknown>>(
  pool: pg.Pool,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await pool.query<T & Record<string, unknown>>(text, params)).rows;
}

export interface Night {
  club: FxClub;
  nightId: string;
  gp: Device;
  shifts: Map<string, string>; // counterId → shiftId
  managerDevices: Map<string, Device>; // counterId → appareil du titulaire
}

/** Termine la soirée en cours éventuelle, puis ouvre une soirée avec un poste par comptoir. */
export async function openNight(
  app: pg.Pool,
  admin: pg.Pool,
  club: FxClub,
  label = 'Soirée de test',
  /** Ouverture datée dans le passé (coupures longues) : soirée et postes saisis à cette heure. */
  at?: Date,
): Promise<Night> {
  const when = at ? { at, offline: true } : {};
  const gp = new Device(club.id, club.headManager);
  const running = await sql<{ id: string }>(
    admin,
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [club.id],
  );
  // Appareil distinct pour terminer la soirée précédente : une ouverture antidatée ne recule pas son horloge.
  const closer = new Device(club.id, club.headManager);
  for (const r of running) await ok(app, closer.op('night.end_service', { nightId: r.id }));
  const nightId = newId();
  await ok(app, gp.op('night.open', { nightId, label, openingMode: 'manager' }, when));
  const shifts = new Map<string, string>();
  const managerDevices = new Map<string, Device>();
  for (const ct of club.counters) {
    const dev = ct.holder === club.headManager ? gp : new Device(club.id, ct.holder);
    const shiftId = newId();
    await ok(
      app,
      dev.op(
        'shift.open',
        {
          shiftId,
          nightId,
          counterId: ct.id,
          holderMemberId: ct.holder,
          kind: 'regular',
        },
        when,
      ),
    );
    shifts.set(ct.id, shiftId);
    managerDevices.set(ct.id, dev);
  }
  return { club, nightId, gp, shifts, managerDevices };
}

export const product = (club: FxClub, key: string) => {
  const p = club.products.find((x) => x.key === key);
  if (!p) throw new Error(`Produit ${key}`);
  return p;
};

/** Crée une commande d'une ligne sur une nouvelle facture ; renvoie les identifiants. */
export async function quickOrder(
  app: pg.Pool,
  n: Night,
  waiter: Device,
  opts: { productKey?: string; qty?: number; counterIndex?: number; tableIndex?: number } = {},
): Promise<{
  tabId: string;
  orderId: string;
  lineId: string;
  counterId: string;
  amountFg: number;
}> {
  const p = product(n.club, opts.productKey ?? 'skol');
  const counter = n.club.counters[opts.counterIndex ?? 0];
  const table = n.club.tables[opts.tableIndex ?? 0];
  if (!counter || !table) throw new Error('Comptoir ou table');
  const tabId = newId();
  const orderId = newId();
  const lineId = newId();
  const r = await ok(
    app,
    waiter.op('order.create', {
      orderId,
      nightId: n.nightId,
      counterId: counter.id,
      tab: { tabId, isNew: true, tableId: table.id },
      lines: [{ lineId, saleFormatId: p.formatId, qty: opts.qty ?? 2 }],
    }),
  );
  const lines = r.result['lines'] as { unitPriceFg: number }[];
  return {
    tabId,
    orderId,
    lineId,
    counterId: counter.id,
    amountFg: (lines[0]?.unitPriceFg ?? 0) * (opts.qty ?? 2),
  };
}

/** Accepte et remet une ligne par le titulaire du comptoir. */
export async function acceptAndDeliver(
  app: pg.Pool,
  n: Night,
  counterId: string,
  lineId: string,
  qty: number,
): Promise<void> {
  const m = n.managerDevices.get(counterId);
  if (!m) throw new Error('Gérant du comptoir');
  await ok(app, m.op('line.decide', { decisions: [{ lineId, accept: true }] }));
  await ok(app, m.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId, qty }] }));
}

export async function balanceOf(
  admin: pg.Pool,
  clubId: string,
  kind: string,
  where: Record<string, string> = {},
): Promise<number> {
  const conds = Object.entries(where).map(([k], i) => `a.${k} = $${i + 3}`);
  const r = await sql<{ s: number }>(
    admin,
    `SELECT coalesce(sum(b.balance), 0)::bigint AS s FROM club.account_balance b
       JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
      WHERE b.club_id = $1 AND a.kind = $2 ${conds.length ? 'AND ' + conds.join(' AND ') : ''}`,
    [clubId, kind, ...Object.values(where)],
  );
  return r[0]?.s ?? 0;
}

/** Membre créé pour un test (les membres du seed servent aussi aux tests de charge). */
export async function freshMember(admin: pg.Pool, clubId: string, role: string): Promise<string> {
  const accountId = newId();
  const memberId = newId();
  await sql(
    admin,
    `INSERT INTO platform.account (id, display_name, is_demo) VALUES ($1, 'Membre de test', true)`,
    [accountId],
  );
  await sql(
    admin,
    `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at) VALUES ($1, $2, $3, 'Membre de test', now() - interval '1 day')`,
    [clubId, memberId, accountId],
  );
  await sql(
    admin,
    `INSERT INTO club.member_role_period (club_id, member_id, role, valid) VALUES ($1, $2, $3, tstzrange(now() - interval '1 day', NULL))`,
    [clubId, memberId, role],
  );
  return memberId;
}
