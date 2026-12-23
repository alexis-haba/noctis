// Démonstrations reproductibles après un arrêt brutal.
// Chaque scénario qui clôture une soirée s'inscrit au journal `.local/demo/runs.json` (en cours → terminé).
// Au lancement suivant, une exécution restée « en cours » est reprise : ses soirées sont menées jusqu'à la
// clôture définitive, UNIQUEMENT par le moteur (opérations journalisées, nommées et motivées). Rien n'est
// effacé ni modifié en base. Garde-fous : base de développement seulement, clubs marqués « démonstration »
// (platform.club.is_demo) seulement ; toute autre cible est refusée.
// Usage autonome : node apps/web/scripts/demo-recover.ts (reprend aussi les clôtures provisoires abandonnées).
import {
  adminUrl,
  applyOperation,
  appUrl,
  createPool,
  Device,
  heldCashOf,
  lateCashOf,
  newId,
  unqualifiedDueOf,
} from '@noctis/db';
import type { OperationEnvelope } from '@noctis/domain';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const JOURNAL = join(ROOT, '.local/demo/runs.json');
const REASON = 'Reprise d’une démonstration interrompue';

interface Run {
  name: string;
  clubId: string;
  state: 'running' | 'done';
  startedAt: string;
  nightIds: string[];
}
const readJournal = (): Record<string, Run> =>
  existsSync(JOURNAL) ? (JSON.parse(readFileSync(JOURNAL, 'utf8')) as Record<string, Run>) : {};
const writeJournal = (j: Record<string, Run>) => {
  mkdirSync(dirname(JOURNAL), { recursive: true });
  writeFileSync(JOURNAL, JSON.stringify(j, null, 2));
};

type Pool = ReturnType<typeof createPool>;

/** Refuse toute cible qui n'est pas un club de démonstration de la base de développement. */
async function assertDemoClub(db: Pool, clubId: string): Promise<void> {
  const r = await db.query<{ is_demo: boolean }>(
    'SELECT is_demo FROM platform.club WHERE id = $1',
    [clubId],
  );
  if (r.rows[0]?.is_demo !== true)
    throw new Error('Reprise refusée : club absent ou non marqué « démonstration »');
}

/** Mène une soirée de démonstration jusqu'à la clôture définitive ; renvoie son statut final. */
export async function recoverNight(
  db: Pool,
  app: Pool,
  clubId: string,
  nightId: string,
): Promise<string> {
  await assertDemoClub(db, clubId);
  const one = async <T extends object>(sql: string, p: unknown[]) =>
    (await db.query<T & Record<string, unknown>>(sql, p)).rows;
  const roleOf = async (role: string) =>
    (
      await one<{ id: string }>(
        `SELECT id FROM club.member WHERE club_id = $1 AND status = 'active'
            AND club.role_at(club_id, id, now()) = $2 ORDER BY id LIMIT 1`,
        [clubId, role],
      )
    )[0]?.id;
  const gp = await roleOf('head_manager');
  const owner = await roleOf('owner');
  if (!gp || !owner) throw new Error('Reprise : gérant principal ou patron introuvable');
  const as = (m: string) => new Device(clubId, m);
  const send = async (op: OperationEnvelope) => {
    const r = await applyOperation(app, op);
    return r.status === 'applied';
  };
  const status = async () =>
    (await one<{ s: string }>('SELECT status AS s FROM club.night WHERE id = $1', [nightId]))[0]
      ?.s ?? '';
  /** Premier membre (hors exclu) pour qui l'opération passe. */
  const tryAs = async (
    members: (string | null | undefined)[],
    make: (d: Device) => OperationEnvelope,
  ) => {
    for (const m of members) if (m && (await send(make(as(m))))) return true;
    return false;
  };

  /** Remises d'argent en transit : confirmées au montant déclaré par une autre personne habilitée. */
  const confirmTransfers = async () => {
    for (const t of await one<{ id: string; a: number; by: string; holder: string | null }>(
      `SELECT t.id, t.amount_declared_fg AS a, t.declared_by AS by, s.holder_member_id AS holder
         FROM club.money_transfer t
         JOIN club.ledger_account acc ON acc.club_id = t.club_id AND acc.id = t.to_account_id
         LEFT JOIN club.shift s ON s.club_id = acc.club_id AND s.id = acc.shift_id
        WHERE t.night_id = $1 AND t.status = 'declared'`,
      [nightId],
    ))
      await tryAs(
        [t.holder, gp, owner].filter((m) => m !== t.by),
        (d) => d.op('money.transfer.confirm', { transferId: t.id, amountReceivedFg: t.a }),
      );
  };

  for (let round = 0; round < 3 && (await status()) !== 'closed_final'; round++) {
    if ((await status()) === 'operating') await send(as(gp).op('night.end_service', { nightId }));
    // Lignes acceptées non remises : remises par le titulaire encore présent, sinon annulées (motif).
    for (const l of await one<{
      id: string;
      counter_id: string;
      open: number;
      holder: string | null;
    }>(
      `SELECT l.id, l.counter_id, l.reserved_qty AS open,
              (SELECT s.holder_member_id FROM club.shift s WHERE s.club_id = l.club_id AND s.night_id = l.night_id
                  AND s.counter_id = l.counter_id AND s.closed_at IS NULL LIMIT 1) AS holder
         FROM club.order_line l WHERE l.night_id = $1 AND l.status = 'accepted' AND l.reserved_qty > 0`,
      [nightId],
    ))
      await tryAs([l.holder], (d) =>
        d.op('line.deliver', { deliveries: [{ deliveryId: newId(), lineId: l.id, qty: l.open }] }),
      ).then((ok) =>
        ok
          ? true
          : tryAs([gp, owner], (d) =>
              d.op('line.cancel', {
                cancellationId: newId(),
                lineId: l.id,
                qty: l.open,
                reason: REASON,
              }),
            ),
      );
    await confirmTransfers();
    for (const p of await one<{ id: string }>(
      "SELECT id FROM club.payment WHERE night_id = $1 AND status = 'declared'",
      [nightId],
    ))
      await tryAs([gp, owner], (d) => d.op('payment.confirm', { paymentId: p.id, accept: true }));
    for (const s of await one<{ id: string; q: number }>(
      "SELECT id, qty_sent AS q FROM club.stock_transfer WHERE night_id = $1 AND status = 'sent'",
      [nightId],
    ))
      await tryAs([gp, owner], (d) =>
        d.op('stock.transfer.receive', { transferId: s.id, qtyReceived: s.q }),
      );
    // Remboursements dus au client par la caisse qui a encaissé : versés par son titulaire.
    for (const r of await one<{ id: string; holder: string }>(
      `SELECT d.id, s.holder_member_id AS holder FROM club.refund_due d
         JOIN club.shift s ON s.club_id = d.club_id AND s.id = d.shift_id
        WHERE d.night_id = $1 AND s.closed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM club.refund_payout x WHERE x.club_id = d.club_id AND x.refund_due_id = d.id)`,
      [nightId],
    ))
      await tryAs([r.holder], (d) => d.op('refund.pay', { payoutId: newId(), refundDueId: r.id }));
    // Caisses encore ouvertes : comptées par leur titulaire au solde du registre (aucun écart inventé).
    for (const s of await one<{ id: string; holder: string; bal: number }>(
      `SELECT s.id, s.holder_member_id AS holder,
              coalesce((SELECT sum(b.balance) FROM club.account_balance b JOIN club.ledger_account a
                          ON a.club_id = b.club_id AND a.id = b.account_id
                         WHERE a.club_id = s.club_id AND a.kind = 'drawer' AND a.shift_id = s.id), 0)::bigint AS bal
         FROM club.shift s WHERE s.night_id = $1 AND s.closed_at IS NULL`,
      [nightId],
    ))
      await tryAs([s.holder], (d) =>
        d.op('shift.close', { shiftId: s.id, cashCountId: newId(), countedCashFg: s.bal }),
      );
    // Lignes en attente sans caisse ouverte : refus motivé (D80).
    for (const l of await one<{ id: string }>(
      "SELECT id FROM club.order_line WHERE night_id = $1 AND status = 'pending'",
      [nightId],
    ))
      await tryAs([gp], (d) =>
        d.op('line.decide', { decisions: [{ lineId: l.id, accept: false, reason: REASON }] }),
      );
    // Aucune connexion retenue : le pool sert chaque lecture (sûr même avec une seule connexion).
    {
      const c = db;
      // Espèces tardives : déposées au coffre par l'ancien titulaire, comptées par une autre personne (D77).
      const safe = (
        await one<{ id: string }>(
          "SELECT id FROM club.money_account WHERE club_id = $1 AND kind = 'safe' AND active ORDER BY label LIMIT 1",
          [clubId],
        )
      )[0]?.id;
      for (const l of safe ? await lateCashOf(c, clubId, nightId) : []) {
        const transferId = newId();
        if (
          await send(
            as(l.holderId).op('money.transfer.declare', {
              transferId,
              kind: 'safe_deposit',
              nightId,
              fromShiftId: l.shiftId,
              toMoneyAccountId: safe ?? '',
              amountFg: l.amountFg,
            }),
          )
        )
          await tryAs(
            [owner, gp].filter((m) => m !== l.holderId),
            (d) => d.op('money.transfer.confirm', { transferId, amountReceivedFg: l.amountFg }),
          );
      }
      // Restes dus : qualifiés en impayés à suivre (D83), jamais en dette du personnel.
      for (const u of await unqualifiedDueOf(c, clubId, nightId))
        if (u.remainingFg > 0)
          await tryAs([gp], (d) =>
            d.op('tab.unpaid', { caseId: newId(), tabId: u.tabId, reason: REASON }),
          );
    }
    for (const q of await one<{ id: string }>(
      `SELECT q.operation_id AS id FROM club.quarantine_item q
        JOIN club.operation o ON o.club_id = q.club_id AND o.id = q.operation_id
       WHERE o.night_id = $1 AND q.status = 'open'`,
      [nightId],
    ))
      await tryAs([gp], (d) =>
        d.op('quarantine.resolve', {
          operationId: q.id,
          resolution: 'rejected_with_reason',
          note: REASON,
        }),
      );
    if ((await status()) === 'service_ended')
      await send(as(gp).op('night.close_provisional', { nightId }));
    if ((await status()) === 'closed_provisional')
      await send(as(gp).op('night.close_final', { nightId }));
  }
  if ((await status()) === 'closed_final') {
    // D77 après la définitive : espèces régularisées encore détenues, déposées au coffre puis confirmées.
    const safe = (
      await one<{ id: string }>(
        "SELECT id FROM club.money_account WHERE club_id = $1 AND kind = 'safe' ORDER BY id LIMIT 1",
        [clubId],
      )
    )[0]?.id;
    if (safe)
      for (const h of await heldCashOf(db, clubId, nightId))
        await tryAs([h.holderId], (d) =>
          d.op('money.transfer.declare', {
            transferId: newId(),
            kind: 'safe_deposit',
            nightId,
            ...(h.shiftId ? { fromShiftId: h.shiftId } : {}),
            toMoneyAccountId: safe,
            amountFg: h.amountFg,
          }),
        );
    await confirmTransfers();
  }
  return status();
}

/**
 * À appeler au début d'un scénario : reprend une exécution précédente restée « en cours » (arrêt brutal),
 * puis inscrit la nouvelle. `track` rattache une soirée ouverte par le scénario ; `done` clôt l'inscription.
 */
export async function beginRun(name: string, clubId: string) {
  if (!appUrl('dev').endsWith('/noctis_dev'))
    throw new Error('Reprise : base de développement seulement');
  const db = createPool(adminUrl('dev'), 2);
  const app = createPool(appUrl('dev'), 2);
  try {
    await assertDemoClub(db, clubId);
    const j = readJournal();
    const prev = j[name];
    if (prev?.state === 'running')
      for (const nightId of prev.nightIds) {
        const s = await recoverNight(db, app, prev.clubId, nightId);
        console.info(`Reprise de l’exécution interrompue « ${name} » : soirée ${nightId} → ${s}`);
      }
    j[name] = { name, clubId, state: 'running', startedAt: new Date().toISOString(), nightIds: [] };
    writeJournal(j);
  } finally {
    await db.end();
    await app.end();
  }
  return {
    track(nightId: string) {
      const j = readJournal();
      const run = j[name];
      if (run && !run.nightIds.includes(nightId)) run.nightIds.push(nightId);
      writeJournal(j);
    },
    done() {
      const j = readJournal();
      const run = j[name];
      if (run) run.state = 'done';
      writeJournal(j);
    },
  };
}

// Usage autonome : reprend les exécutions inscrites « en cours » et les clôtures provisoires abandonnées des
// clubs de démonstration.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = createPool(adminUrl('dev'), 2);
  const app = createPool(appUrl('dev'), 2);
  try {
    const j = readJournal();
    const targets = new Map<string, string>();
    for (const run of Object.values(j))
      if (run.state === 'running') for (const n of run.nightIds) targets.set(n, run.clubId);
    for (const r of (
      await db.query<{ id: string; club_id: string }>(
        `SELECT n.id, n.club_id FROM club.night n JOIN platform.club c ON c.id = n.club_id
          WHERE c.is_demo AND (n.status = 'closed_provisional'
             OR (n.status = 'closed_final' AND (
                  EXISTS (SELECT 1 FROM club.money_transfer t WHERE t.club_id = n.club_id AND t.night_id = n.id AND t.status = 'declared')
                  OR EXISTS (SELECT 1 FROM club.account_balance b JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
                              WHERE a.club_id = n.club_id AND a.night_id = n.id AND a.kind = 'waiter_cash' AND b.balance > 0))))`,
      )
    ).rows)
      targets.set(r.id, r.club_id);
    for (const [nightId, clubId] of targets)
      console.info(`Soirée ${nightId} → ${await recoverNight(db, app, clubId, nightId)}`);
    for (const run of Object.values(j)) if (run.state === 'running') run.state = 'done';
    writeJournal(j);
    console.info(`${String(targets.size)} soirée(s) de démonstration reprise(s).`);
  } finally {
    await db.end();
    await app.end();
  }
}
