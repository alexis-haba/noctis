// D34 : accord nominatif d'un responsable (crédit S25, remise S35, dérogations à venir).
// - own : le responsable est lui-même l'auteur (accord sous sa propre responsabilité) ;
// - confirmation : il a confirmé depuis SON appareil (approval.grant) avant que l'opération n'arrive ;
// - code : code temporaire calculé sur SON appareil pour CETTE opération (usage unique).
// Jamais de PIN permanent du responsable sur le téléphone d'un autre employé.
import { verifyApprovalCode, type Authorization, type Payload } from '@noctis/domain';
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

/** Confirmation personnelle saisie sur l'appareil du responsable (D34). */
export async function approvalGrant(
  ctx: OpContext,
  p: Payload<'approval.grant'>,
): Promise<HandlerResult> {
  if (p.requesterMemberId === ctx.actor)
    fail('SAME_PERSON', 'On ne se donne pas un accord à soi-même');
  if (!ctx.env.deviceId) fail('VALIDATION', "L'accord se donne depuis un appareil identifié");
  // Pas depuis l'appareil enregistré au nom d'un autre membre (le téléphone du demandeur notamment).
  const reg = await ctx.q<{ member_id: string | null }>(
    'SELECT member_id FROM club.device_registration WHERE club_id = $1 AND device_id = $2',
    [ctx.clubId, ctx.env.deviceId],
  );
  const owner = reg[0]?.member_id ?? null;
  if (owner !== null && owner !== ctx.actor)
    fail('RIGHT_DENIED', 'Un accord se donne depuis son propre appareil ou depuis le comptoir');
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
