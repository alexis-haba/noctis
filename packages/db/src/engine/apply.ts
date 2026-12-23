// Application idempotente d'une opération (invariant 3, ADR 0006).
// 1. Verrou consultatif sur l'identifiant ; 2. rejeu : même empreinte → même résultat, sinon refus ;
// 3. traitement dans un SAVEPOINT ; 4. la ligne club.operation est écrite en dernier (FK différées).
// Une saisie hors ligne refusée par une règle métier part en quarantaine (D21 : jamais perdue).
import {
  attachmentAdd,
  packagingSave,
  supplierInvoice,
  supplierInvoiceEvent,
  supplierPay,
  supplierSave,
} from './handlers/supply.ts';
import {
  stockCheckRequest,
  stockIncident,
  stockTakeover,
  stockTakeoverBypass,
} from './handlers/takeover.ts';
import { ruleSet } from './handlers/rules.ts';
import {
  bottleLoss,
  bottleMeasure,
  bottleOpen,
  bottleTransfer,
  productPourTolerance,
} from './handlers/bottles.ts';
import {
  catalogAdopt,
  catalogLink,
  catalogPropose,
  catalogRefresh,
  productPhoto,
  productPhotoRefuse,
} from './handlers/library.ts';
import { createHash } from 'node:crypto';
import {
  PAYLOADS,
  envelopeSchema,
  hashedContent,
  operationRescueCode,
  type ErrorCode,
  type OperationEnvelope,
  type OperationType,
} from '@noctis/domain';
import type pg from 'pg';
import { withClub, type Client } from '../pool.ts';
import { OpContext } from './context.ts';
import { OpError, fromPg } from './errors.ts';
import {
  lineCancel,
  refundPay,
  lineCancelDecline,
  lineCancelRequest,
  lineDecide,
  lineServe,
  lineDeliver,
  orderCreate,
  saleDirect,
  tabTransfer,
} from './handlers/service.ts';
import {
  creditGrant,
  expenseRecord,
  moneyTransferConfirm,
  moneyTransferDeclare,
  paymentConfirm,
  paymentRecord,
  varianceReview,
} from './handlers/money.ts';
import {
  nightCloseFinal,
  nightCloseProvisional,
  nightEndService,
  nightOpen,
  nightPlannedEnd,
  clubPlannedEndSet,
  shiftClose,
  shiftHandover,
  shiftHandoverReroute,
  shiftOpen,
} from './handlers/night.ts';
import {
  clubStoreroomMode,
  stockCount,
  stockReceive,
  damageDecide,
  stockVarianceMatch,
  stockRecount,
  clubRemainderMode,
  stockTransferReceive,
  stockTransferSend,
} from './handlers/stock.ts';
import { priceSet, txReverse } from './handlers/admin.ts';
import { memoCreate } from './handlers/memo.ts';
import { reconcileRescue, rescueDeclare } from './handlers/rescue.ts';
import {
  tabShareDecide,
  tabShareRecord,
  tabShareWithdraw,
  tabShareRequest,
} from './handlers/share.ts';
import {
  areaSave,
  counterSave,
  formatSave,
  locationSave,
  productSave,
  favoriteSet,
  tableSave,
} from './handlers/config.ts';
import {
  approvalCancel,
  approvalDecide,
  approvalGrant,
  approvalRequest,
} from './handlers/authorization.ts';
import {
  deviceRevoke,
  memberRemove,
  memberRoleChange,
  missionAssign,
  missionEnd,
  permissionAdjust,
  stockAssign,
  stockAssignDefaults,
  stockAssignmentEnd,
} from './handlers/members.ts';
import type { HandlerResult } from './handlers/types.ts';

type Handler = (ctx: OpContext, payload: never) => Promise<HandlerResult>;

import { quarantineResolve, tabUnpaid } from './handlers/after-close.ts';
import { varianceAssign } from './handlers/followup.ts';

const HANDLERS: Record<OperationType, Handler> = {
  'night.open': nightOpen,
  'night.planned_end': nightPlannedEnd,
  'club.planned_end': clubPlannedEndSet,
  'night.end_service': nightEndService,
  'night.close_provisional': nightCloseProvisional,
  'night.close_final': nightCloseFinal,
  'shift.open': shiftOpen,
  'shift.close': shiftClose,
  'shift.handover': shiftHandover,
  'shift.handover_reroute': shiftHandoverReroute,
  'refund.pay': refundPay,
  'variance.review': varianceReview,
  'quarantine.resolve': (ctx, p) => quarantineResolve(ctx, p, HANDLERS),
  'tab.unpaid': tabUnpaid,
  'variance.assign': varianceAssign,
  'club.storeroom_mode': clubStoreroomMode,
  'stock.receive': stockReceive,
  'damage.decide': damageDecide,
  'stock.variance_match': stockVarianceMatch,
  'stock.recount': stockRecount,
  'product.pour_tolerance': productPourTolerance,
  'rule.set': ruleSet,
  'stock.takeover': stockTakeover,
  'supplier.save': supplierSave,
  'packaging.save': packagingSave,
  'supplier.invoice': supplierInvoice,
  'supplier.invoice_event': supplierInvoiceEvent,
  'supplier.pay': supplierPay,
  'attachment.add': attachmentAdd,
  'stock.incident': stockIncident,
  'stock.check_request': stockCheckRequest,
  'stock.takeover_bypass': stockTakeoverBypass,
  'bottle.open': bottleOpen,
  'bottle.transfer': bottleTransfer,
  'bottle.measure': bottleMeasure,
  'bottle.loss': bottleLoss,
  'club.remainder_mode': clubRemainderMode,
  'stock.transfer.send': stockTransferSend,
  'stock.transfer.receive': stockTransferReceive,
  'stock.count': stockCount,
  'order.create': orderCreate,
  'line.decide': lineDecide,
  'line.deliver': lineDeliver,
  'line.serve': lineServe,
  'line.cancel': lineCancel,
  'line.cancel_request': lineCancelRequest,
  'line.cancel_decline': lineCancelDecline,
  'tab.share_request': tabShareRequest,
  'tab.share_decide': tabShareDecide,
  'tab.share_record': tabShareRecord,
  'tab.share_withdraw': tabShareWithdraw,
  'rescue.declare': rescueDeclare,
  'area.save': areaSave,
  'table.save': tableSave,
  'counter.save': counterSave,
  'location.save': locationSave,
  'product.save': productSave,
  'catalog.adopt': catalogAdopt,
  'product.photo': productPhoto,
  'product.photo_refuse': productPhotoRefuse,
  'catalog.link': catalogLink,
  'catalog.refresh': catalogRefresh,
  'catalog.propose': catalogPropose,
  'favorite.set': favoriteSet,
  'format.save': formatSave,
  'sale.direct': saleDirect,
  'payment.record': paymentRecord,
  'payment.confirm': paymentConfirm,
  'money.transfer.declare': moneyTransferDeclare,
  'money.transfer.confirm': moneyTransferConfirm,
  'credit.grant': creditGrant,
  'expense.record': expenseRecord,
  'price.set': priceSet,
  'tx.reverse': txReverse,
  'tab.transfer': tabTransfer,
  'member.role_change': memberRoleChange,
  'member.remove': memberRemove,
  'mission.assign': missionAssign,
  'mission.end': missionEnd,
  'permission.adjust': permissionAdjust,
  'stock.assign': stockAssign,
  'stock.assignment_end': stockAssignmentEnd,
  'stock.assign_defaults': stockAssignDefaults,
  'approval.grant': approvalGrant,
  'approval.request': approvalRequest,
  'approval.decide': approvalDecide,
  'approval.cancel': approvalCancel,
  'device.revoke': deviceRevoke,
  'memo.create': memoCreate,
};

export type ApplyStatus = 'applied' | 'rejected' | 'quarantined';

export interface ApplyResult {
  id: string;
  status: ApplyStatus;
  result: Record<string, unknown>;
  errorCode: ErrorCode | null;
  /** Vrai si l'opération avait déjà été traitée (réponse rejouée à l'identique). */
  replay: boolean;
  late: boolean;
}

/** Codes qui ne partent jamais en quarantaine : la saisie elle-même est invalide ou déjà traitée. */
const NEVER_QUARANTINE = new Set<ErrorCode>([
  'VALIDATION',
  'IDEMPOTENCY_CONFLICT',
  'DEVICE_SEQ_CONFLICT',
  'ALREADY_DONE',
]);
const MAX_FUTURE_MS = 10 * 60_000;
/**
 * Heure modifiée à la main : sur un même appareil, les saisies sont numérotées dans l'ordre. Une saisie dont
 * l'heure précède nettement celle d'une saisie ANTÉRIEURE du même appareil trahit une horloge reculée.
 */
const MAX_BACKWARD_MS = 5 * 60_000;

export const payloadHash = (env: OperationEnvelope) =>
  createHash('sha256').update(hashedContent(env)).digest('hex');

async function stored(c: Client, clubId: string, id: string) {
  const r = await c.query<{
    payload_hash: string;
    status: ApplyStatus;
    result: Record<string, unknown>;
    error_code: ErrorCode | null;
    late: boolean;
  }>(
    'SELECT payload_hash, status, result, error_code, late FROM club.operation WHERE club_id = $1 AND id = $2',
    [clubId, id],
  );
  return r.rows[0];
}

export interface ApplyOptions {
  /** Étape 0.12 : membre dont l'appareil a transmis cette opération lue par QR (signature déjà vérifiée). */
  relayedBy?: string;
  /**
   * Étape 0.12 : saisie d'une autre personne restée sur l'appareil qui l'envoie (session de son auteur
   * terminée). Jamais appliquée d'office : quarantaine pour examen (D21).
   */
  carried?: boolean;
}

export async function applyOperation(
  pool: pg.Pool,
  raw: unknown,
  opts: ApplyOptions = {},
): Promise<ApplyResult> {
  const parsed = envelopeSchema.safeParse(raw);
  if (!parsed.success) {
    const id = (raw as { id?: unknown }).id;
    return {
      id: typeof id === 'string' ? id : '',
      status: 'rejected',
      result: { issues: parsed.error.issues.length },
      errorCode: 'VALIDATION',
      replay: false,
      late: false,
    };
  }
  const env = parsed.data;
  const hash = payloadHash(env);
  const t0 = performance.now();
  return withClub(pool, env.clubId, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7427))', [env.id]);
    const prev = await stored(c, env.clubId, env.id);
    if (prev) {
      if (prev.payload_hash !== hash)
        return {
          id: env.id,
          status: 'rejected',
          result: {},
          errorCode: 'IDEMPOTENCY_CONFLICT',
          replay: true,
          late: prev.late,
        } satisfies ApplyResult;
      return {
        id: env.id,
        status: prev.status,
        result: prev.result,
        errorCode: prev.error_code,
        replay: true,
        late: prev.late,
      } satisfies ApplyResult;
    }
    if (env.deviceId !== undefined && env.deviceSeq !== undefined) {
      const seq = await c.query(
        'SELECT 1 FROM club.operation WHERE club_id = $1 AND device_id = $2 AND device_seq = $3',
        [env.clubId, env.deviceId, env.deviceSeq],
      );
      if (seq.rowCount)
        return {
          id: env.id,
          status: 'rejected',
          result: {},
          errorCode: 'DEVICE_SEQ_CONFLICT',
          replay: false,
          late: false,
        } satisfies ApplyResult;
      await c.query(
        `INSERT INTO platform.device (id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET last_seen_at = now()`,
        [env.deviceId],
      );
    }

    // L'auteur doit être membre de cet établissement (RLS) : sinon refus, sans rattacher l'opération à un membre.
    const author = await c.query<{ status: string }>(
      'SELECT status FROM club.member WHERE club_id = $1 AND id = $2',
      [env.clubId, env.memberId],
    );
    const known = author.rowCount === 1;
    // Appareil révoqué (S76) : ses opérations sont conservées pour examen, jamais appliquées d'office.
    const revokedDevice =
      env.deviceId !== undefined &&
      ((
        await c.query(
          'SELECT 1 FROM club.device_registration WHERE club_id = $1 AND device_id = $2 AND revoked_at IS NOT NULL',
          [env.clubId, env.deviceId],
        )
      ).rowCount ?? 0) > 0;
    const ctx = new OpContext(c, env);
    ctx.relayedBy = opts.relayedBy ?? null;
    let status: ApplyStatus = 'applied';
    let result: Record<string, unknown>;
    let errorCode: ErrorCode | null = null;
    let nightId: string | null;
    await c.query('SAVEPOINT op');
    try {
      if (!known) throw new OpError('RIGHT_DENIED', 'Auteur inconnu dans cet établissement');
      // S05 : membre retiré ; l'opération arrivée après le retrait est examinée (date réelle à vérifier).
      if (author.rows[0]?.status === 'left')
        throw new OpError('MEMBER_INACTIVE', 'Membre retiré de cet établissement');
      if (revokedDevice) throw new OpError('DEVICE_REVOKED', 'Appareil révoqué');
      if (opts.carried)
        throw new OpError(
          'CARRIED_BY_OTHER',
          'Saisie restée sur un appareil après la fin de la session de son auteur : à vérifier',
        );
      if (new Date(env.occurredAt).getTime() - Date.now() > MAX_FUTURE_MS)
        throw new OpError('CLOCK_SKEW', 'Heure de saisie dans le futur');
      if (env.deviceId !== undefined && env.deviceSeq !== undefined) {
        const before = await c.query<{ at: Date | null }>(
          `SELECT max(occurred_at) AS at FROM club.operation
            WHERE club_id = $1 AND device_id = $2 AND device_seq < $3`,
          [env.clubId, env.deviceId, env.deviceSeq],
        );
        const prevAt = before.rows[0]?.at;
        if (prevAt && new Date(env.occurredAt).getTime() < prevAt.getTime() - MAX_BACKWARD_MS)
          throw new OpError(
            'CLOCK_SKEW',
            'Heure de saisie antérieure à une saisie précédente de ce téléphone (horloge reculée)',
          );
      }
      const payload = PAYLOADS[env.type].safeParse(env.payload);
      if (!payload.success)
        throw new OpError(
          'VALIDATION',
          `Contenu invalide (${payload.error.issues[0]?.path.join('.') ?? '?'})`,
        );
      const out = await HANDLERS[env.type](ctx, payload.data as never);
      result = out.result;
      nightId = out.nightId ?? null;
      await c.query('RELEASE SAVEPOINT op');
    } catch (e) {
      const err = e instanceof OpError ? e : fromPg(e);
      if (!err) throw e; // erreur technique (dont conflit de sérialisation) : la transaction entière est rejouée
      await c.query('ROLLBACK TO SAVEPOINT op');
      errorCode = err.code;
      result = { message: err.message, ...(err.detail ?? {}) };
      status = env.capturedOffline && !NEVER_QUARANTINE.has(err.code) ? 'quarantined' : 'rejected';
      nightId =
        (env.payload as { nightId?: string } | null)?.nightId ??
        (err.code === 'PERIOD_CLOSED' && typeof err.detail?.['nightId'] === 'string'
          ? err.detail['nightId']
          : null);
      if (nightId) {
        const exists = await c.query('SELECT 1 FROM club.night WHERE club_id = $1 AND id = $2', [
          env.clubId,
          nightId,
        ]);
        if (!exists.rowCount) nightId = null;
      }
    }
    // D51 : code de secours de la saisie, calculé comme sur le téléphone (identité de la saisie).
    const rescue = await operationRescueCode(env.clubId, env.id);
    const inserted = await c.query<{ result: Record<string, unknown> }>(
      `INSERT INTO club.operation (club_id, id, device_id, device_seq, member_id, type, schema_version, payload, payload_hash,
         night_id, occurred_at, clock_offset_ms, captured_offline, source, status, late, result, error_code, duration_ms, rescue_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
       RETURNING result`,
      [
        env.clubId,
        env.id,
        env.deviceId ?? null,
        env.deviceSeq ?? null,
        known ? env.memberId : null,
        env.type,
        env.schemaVersion,
        JSON.stringify(env.payload),
        hash,
        nightId,
        env.occurredAt,
        env.clockOffsetMs ?? null,
        env.capturedOffline,
        env.source,
        status,
        ctx.late && status === 'applied',
        result,
        errorCode,
        Math.round(performance.now() - t0),
        rescue,
      ],
    );
    if (status === 'quarantined') {
      await c.query(
        `INSERT INTO club.quarantine_item (club_id, operation_id, reason_code, detail) VALUES ($1, $2, $3, $4)`,
        [env.clubId, env.id, errorCode, result],
      );
    }
    // D45 : une déclaration par code qui attendait cette saisie est rapprochée (aucun effet financier).
    if (status === 'applied') await reconcileRescue(c, env.clubId, env.id, rescue, ctx.at);
    // Réponse sous sa forme stockée : un rejeu renverra exactement la même chose.
    const storedResult = inserted.rows[0]?.result ?? result;
    return {
      id: env.id,
      status,
      result: storedResult,
      errorCode,
      replay: false,
      late: ctx.late && status === 'applied',
    };
  });
}
