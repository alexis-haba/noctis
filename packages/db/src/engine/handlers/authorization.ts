// D34 : accord nominatif d'un responsable (crédit S25, remise S35, dérogations à venir).
// - own : le responsable est lui-même l'auteur (accord sous sa propre responsabilité) ;
// - confirmation : il a confirmé depuis SON appareil (approval.grant) avant que l'opération n'arrive ;
// - code : code temporaire calculé sur SON appareil pour CETTE opération (usage unique).
// Jamais de PIN permanent du responsable sur le téléphone d'un autre employé.
import { createHash } from 'node:crypto';
import {
  codeBoundEnvelope,
  envelopeSchema,
  hashedContent,
  PAYLOADS,
  verifyApprovalCode,
  type Authorization,
  type Payload,
} from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import { open } from '../../secretbox.ts';
import { securityPolicy } from '../policy.ts';
import type { HandlerResult } from './types.ts';

export interface AuthorizationOutcome {
  mode: Authorization['mode'];
  by: string;
  approvalId: string | null;
}

export const approvalKeyAad = (accountId: string, deviceId: string) =>
  `approval-key:${accountId}:${deviceId}`;

export async function checkAuthorization(
  ctx: OpContext,
  key: string,
  auth: Authorization,
  scope: { nightId?: string; amountFg?: number },
): Promise<AuthorizationOutcome> {
  const nightFact = scope.nightId ? { nightId: scope.nightId } : {};
  if (auth.mode === 'own') {
    if (auth.by !== ctx.actor)
      fail('VALIDATION', "Accord « en son nom propre » : l'auteur doit être le responsable");
    await ctx.require(key, nightFact);
    return { mode: 'own', by: ctx.actor, approvalId: null };
  }
  if (auth.by === ctx.actor)
    fail('VALIDATION', "Accord d'un tiers : le responsable doit être une autre personne");
  // Le responsable doit détenir le droit à l'instant de la saisie.
  await ctx.require(key, nightFact, auth.by);

  if (auth.mode === 'confirmation') {
    const rows = await ctx.q<{
      id: string;
      permission_key: string;
      approver_member_id: string;
      requester_member_id: string;
      approver_device_id: string | null;
      max_amount_fg: number | null;
      expires_at: Date;
      used_at: Date | null;
      target_hash: string | null;
    }>(
      `SELECT id, permission_key, approver_member_id, requester_member_id, approver_device_id, max_amount_fg,
              expires_at, used_at, target_hash
         FROM club.approval WHERE club_id = $1 AND target_operation_id = $2 FOR UPDATE`,
      [ctx.clubId, ctx.env.id],
    );
    const a = rows[0];
    if (!a) return fail('APPROVAL_MISSING', 'Accord du responsable non reçu');
    if (
      a.approver_member_id !== auth.by ||
      a.permission_key !== key ||
      a.requester_member_id !== ctx.actor
    )
      fail('RIGHT_DENIED', 'Accord donné pour une autre opération ou une autre personne');
    if (a.used_at) fail('ALREADY_DONE', 'Accord déjà utilisé');
    // D35 : l'accord vaut pour le contenu EXACT présenté au responsable (montant, bénéficiaire, remise…).
    if (a.target_hash !== ctx.contentHash)
      fail('RIGHT_DENIED', "Accord donné pour un autre contenu que l'opération reçue");
    if (a.expires_at.getTime() < new Date(ctx.at).getTime()) fail('RIGHT_DENIED', 'Accord expiré');
    if (ctx.delayed && a.expires_at.getTime() < new Date(ctx.receivedAt).getTime())
      ctx.rightsChanged('Accord', { approvalId: a.id });
    if (a.max_amount_fg !== null && (scope.amountFg ?? 0) > a.max_amount_fg)
      fail('RIGHT_DENIED', "Montant supérieur à l'accord");
    if (a.approver_device_id !== null && a.approver_device_id === ctx.env.deviceId)
      fail('RIGHT_DENIED', "Accord saisi sur l'appareil du demandeur");
    await ctx.c.query('UPDATE club.approval SET used_at = $3 WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      a.id,
      ctx.at,
    ]);
    return { mode: 'confirmation', by: auth.by, approvalId: a.id };
  }

  // Code temporaire : on cherche la clé d'accord d'un appareil du responsable (jamais celui du demandeur).
  const keys = await ctx.q<{ account_id: string; device_id: string; approval_key_enc: Buffer }>(
    `SELECT b.account_id, b.device_id, b.approval_key_enc
       FROM club.member m JOIN platform.device_binding b ON b.account_id = m.account_id
      WHERE m.club_id = $1 AND m.id = $2 AND b.revoked_at IS NULL AND b.approval_key_enc IS NOT NULL
        AND ($3::uuid IS NULL OR b.device_id <> $3)`,
    [ctx.clubId, auth.by, ctx.env.deviceId ?? null],
  );
  const policy = await securityPolicy(ctx.c, new Date(ctx.receivedAt));
  let device: string | null = null;
  for (const k of keys) {
    const secret = open(k.approval_key_enc, approvalKeyAad(k.account_id, k.device_id));
    const ok = await verifyApprovalCode(
      secret,
      {
        clubId: ctx.clubId,
        operationId: ctx.env.id,
        permissionKey: key,
        approverMemberId: auth.by,
        contentHash: createHash('sha256')
          .update(hashedContent(codeBoundEnvelope(ctx.env)))
          .digest('hex'),
      },
      ctx.at,
      auth.code,
      policy.approvalCodeMinutes,
    );
    if (ok) {
      device = k.device_id;
      break;
    }
  }
  if (!device) return fail('RIGHT_DENIED', "Code d'accord invalide ou expiré");
  const r = await ctx.one<{ id: string }>(
    `INSERT INTO club.approval (club_id, id, mode, permission_key, target_operation_id, approver_member_id,
       requester_member_id, approver_device_id, expires_at, used_at, operation_id)
     VALUES ($1, uuidv7(), 'code', $2, $3, $4, $5, $6, $7, $7, $3) RETURNING id`,
    [ctx.clubId, key, ctx.env.id, auth.by, ctx.actor, device, ctx.at],
    'Accord',
  );
  await ctx.audit('approval.code_used', 'approval', r.id, { key, approver: auth.by });
  return { mode: 'code', by: auth.by, approvalId: r.id };
}

/** Un accord se donne depuis un appareil identifié, jamais depuis celui d'un autre membre (D34). */
async function ownDevice(ctx: OpContext): Promise<string> {
  const device = ctx.env.deviceId;
  if (!device) return fail('VALIDATION', "L'accord se donne depuis un appareil identifié");
  const reg = await ctx.q<{ member_id: string | null }>(
    'SELECT member_id FROM club.device_registration WHERE club_id = $1 AND device_id = $2',
    [ctx.clubId, device],
  );
  const owner = reg[0]?.member_id ?? null;
  if (owner !== null && owner !== ctx.actor)
    fail('RIGHT_DENIED', 'Un accord se donne depuis son propre appareil ou depuis le comptoir');
  return device;
}

/** Accords « confirmation » demandés dans le contenu d'une opération (à toute profondeur). */
function confirmationsIn(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) confirmationsIn(x, out);
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o['mode'] === 'confirmation' && typeof o['by'] === 'string') out.push(o['by']);
    for (const x of Object.values(o)) confirmationsIn(x, out);
  }
  return out;
}

/**
 * D34 : demande d'accord à distance. L'opération visée (contenu exact) est jointe mais n'est pas appliquée :
 * elle partira seule depuis le téléphone du demandeur, une fois l'accord donné. Aucun accord implicite.
 */
export async function approvalRequest(
  ctx: OpContext,
  p: Payload<'approval.request'>,
): Promise<HandlerResult> {
  await ctx.role();
  if (p.approverMemberId === ctx.actor)
    fail('SAME_PERSON', 'On ne se demande pas un accord à soi-même');
  const env = envelopeSchema.safeParse(p.target);
  if (!env.success) return fail('VALIDATION', 'Opération à autoriser invalide');
  const t = env.data;
  if (t.clubId !== ctx.clubId || t.memberId !== ctx.actor || t.deviceId !== ctx.env.deviceId)
    fail('RIGHT_DENIED', 'On ne demande un accord que pour sa propre saisie, depuis son appareil');
  if (t.type.startsWith('approval.')) fail('VALIDATION', 'Opération non soumise à accord');
  if (!PAYLOADS[t.type].safeParse(t.payload).success)
    fail('VALIDATION', 'Contenu de l’opération à autoriser invalide');
  if (!confirmationsIn(t.payload).includes(p.approverMemberId))
    fail('VALIDATION', "L'opération doit nommer ce responsable comme auteur de l'accord");
  const done = await ctx.q('SELECT 1 FROM club.operation WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    t.id,
  ]);
  if (done.length) fail('ALREADY_DONE', 'Opération déjà reçue : plus rien à autoriser');
  const nightId =
    typeof (t.payload as Record<string, unknown>)['nightId'] === 'string'
      ? ((t.payload as Record<string, unknown>)['nightId'] as string)
      : undefined;
  // Le responsable choisi doit détenir le droit (rôle, ajustements de délégation, formule) à cet instant.
  await ctx.require(p.permissionKey, nightId ? { nightId } : {}, p.approverMemberId);
  const policy = await securityPolicy(ctx.c, new Date(ctx.receivedAt));
  // Délai compté depuis la saisie de la demande (une demande restée sur le téléphone ne rajeunit pas).
  const expires = new Date(
    new Date(ctx.at).getTime() + policy.confirmationMinutes * 60_000,
  ).toISOString();
  const hash = createHash('sha256').update(hashedContent(t)).digest('hex');
  await ctx.c.query(
    `INSERT INTO club.approval_request (club_id, id, night_id, permission_key, requester_member_id,
       requester_device_id, approver_member_id, target_operation_id, target_type, target_envelope,
       target_hash, amount_fg, note, expires_at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      ctx.clubId,
      p.requestId,
      nightId ?? null,
      p.permissionKey,
      ctx.actor,
      ctx.env.deviceId ?? null,
      p.approverMemberId,
      t.id,
      t.type,
      t,
      hash,
      p.amountFg ?? null,
      p.note ?? null,
      expires,
      ctx.env.id,
    ],
  );
  await ctx.audit('approval.requested', 'approval_request', p.requestId, {
    key: p.permissionKey,
    approver: p.approverMemberId,
  });
  return { result: { requestId: p.requestId, expiresAt: expires, targetHash: hash } };
}

interface RequestRow {
  permission_key: string;
  requester_member_id: string;
  approver_member_id: string;
  target_operation_id: string;
  target_hash: string;
  night_id: string | null;
  amount_fg: number | null;
  expires_at: Date;
  decided: string | null;
}

async function requestRow(ctx: OpContext, id: string): Promise<RequestRow> {
  const rows = await ctx.q<RequestRow>(
    `SELECT r.permission_key, r.requester_member_id, r.approver_member_id, r.target_operation_id,
            r.target_hash, r.night_id, r.amount_fg, r.expires_at, d.decision AS decided
       FROM club.approval_request r
       LEFT JOIN club.approval_decision d ON d.club_id = r.club_id AND d.request_id = r.id
      WHERE r.club_id = $1 AND r.id = $2`,
    [ctx.clubId, id],
  );
  const r = rows[0];
  if (!r) return fail('NOT_FOUND', "Demande d'accord introuvable");
  if (r.decided) fail('ALREADY_DONE', 'Demande déjà traitée');
  return r;
}

/** D34 : le responsable accepte (accord lié à l'opération exacte) ou refuse avec un motif. */
export async function approvalDecide(
  ctx: OpContext,
  p: Payload<'approval.decide'>,
): Promise<HandlerResult> {
  const r = await requestRow(ctx, p.requestId);
  if (r.approver_member_id !== ctx.actor)
    fail('RIGHT_DENIED', 'Seul le responsable sollicité décide de cette demande');
  const device = await ownDevice(ctx);
  // Délai dépassé (à la saisie ou à la réception) : plus de décision possible, le demandeur redemande.
  if (
    r.expires_at.getTime() < new Date(ctx.at).getTime() ||
    r.expires_at.getTime() < new Date(ctx.receivedAt).getTime()
  )
    fail('APPROVAL_EXPIRED', 'Demande expirée : le demandeur doit en refaire une');
  let approvalId: string | null = null;
  if (p.decision === 'granted') {
    await ctx.require(r.permission_key, r.night_id ? { nightId: r.night_id } : {});
    approvalId = p.approvalId;
    await ctx.c.query(
      `INSERT INTO club.approval (club_id, id, mode, permission_key, target_operation_id, approver_member_id,
         requester_member_id, approver_device_id, max_amount_fg, expires_at, operation_id, target_hash)
       VALUES ($1, $2, 'confirmation', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ctx.clubId,
        approvalId,
        r.permission_key,
        r.target_operation_id,
        ctx.actor,
        r.requester_member_id,
        device,
        r.amount_fg && r.amount_fg > 0 ? r.amount_fg : null,
        r.expires_at,
        ctx.env.id,
        r.target_hash,
      ],
    );
  }
  await ctx.c.query(
    `INSERT INTO club.approval_decision (club_id, request_id, decision, reason, by_member_id, approval_id, at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      ctx.clubId,
      p.requestId,
      p.decision,
      p.decision === 'refused' ? p.reason : null,
      ctx.actor,
      approvalId,
      ctx.at,
      ctx.env.id,
    ],
  );
  await ctx.audit(`approval.${p.decision}`, 'approval_request', p.requestId, {
    key: r.permission_key,
  });
  return { result: { requestId: p.requestId, decision: p.decision, approvalId } };
}

/** D34 : le demandeur retire sa demande non décidée (l'opération ne partira pas). */
export async function approvalCancel(
  ctx: OpContext,
  p: Payload<'approval.cancel'>,
): Promise<HandlerResult> {
  const r = await requestRow(ctx, p.requestId);
  if (r.requester_member_id !== ctx.actor)
    fail('RIGHT_DENIED', 'Seul le demandeur retire sa demande');
  await ctx.c.query(
    `INSERT INTO club.approval_decision (club_id, request_id, decision, reason, by_member_id, at, operation_id)
     VALUES ($1, $2, 'cancelled', $3, $4, $5, $6)`,
    [ctx.clubId, p.requestId, p.reason ?? null, ctx.actor, ctx.at, ctx.env.id],
  );
  await ctx.audit('approval.cancelled', 'approval_request', p.requestId, {});
  return { result: { requestId: p.requestId, decision: 'cancelled' } };
}

/** Confirmation personnelle saisie sur l'appareil du responsable (D34). */
export async function approvalGrant(
  ctx: OpContext,
  p: Payload<'approval.grant'>,
): Promise<HandlerResult> {
  if (p.requesterMemberId === ctx.actor)
    fail('SAME_PERSON', 'On ne se donne pas un accord à soi-même');
  await ownDevice(ctx);
  await ctx.require(p.permissionKey, {});
  const requester = await ctx.q('SELECT 1 FROM club.member WHERE club_id = $1 AND id = $2', [
    ctx.clubId,
    p.requesterMemberId,
  ]);
  if (!requester.length) fail('NOT_FOUND', 'Demandeur introuvable');
  // D35 : 15 minutes au plus (paramètre du Super Admin, borné).
  const policy = await securityPolicy(ctx.c, new Date(ctx.receivedAt));
  const minutes = Math.min(p.validMinutes, policy.confirmationMinutes);
  const expires = new Date(new Date(ctx.at).getTime() + minutes * 60_000).toISOString();
  await ctx.c.query(
    `INSERT INTO club.approval (club_id, id, mode, permission_key, target_operation_id, approver_member_id,
       requester_member_id, approver_device_id, max_amount_fg, expires_at, operation_id, target_hash)
     VALUES ($1, $2, 'confirmation', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.approvalId,
      p.permissionKey,
      p.targetOperationId,
      ctx.actor,
      p.requesterMemberId,
      ctx.env.deviceId,
      p.maxAmountFg ?? null,
      expires,
      ctx.env.id,
      p.targetHash,
    ],
  );
  await ctx.audit('approval.granted', 'approval', p.approvalId, {
    key: p.permissionKey,
    target: p.targetOperationId,
  });
  return { result: { approvalId: p.approvalId, expiresAt: expires } };
}
