// Étape 0.10 : fonctions, missions, ajustements de droits, affectations de stock, révocation d'appareil.
// Toutes ces écritures sont des opérations (journal, idempotence, audit) et passent par le contrôle unique.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

async function memberRow(ctx: OpContext, memberId: string) {
  return ctx.one<{ id: string; account_id: string; status: string }>(
    'SELECT id, account_id, status FROM club.member WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, memberId],
    'Membre',
  );
}

/**
 * D37 : le gérant principal reçoit des affectations EXPLICITES sur tous les emplacements actifs, sauf les
 * réserves privées. Elles sont créées à sa nomination (origine « head_manager ») ; le patron peut ensuite les
 * terminer une par une, ou en ajouter (stock.assign). Renvoie le nombre d'affectations créées.
 */
async function assignHeadManagerDefaults(ctx: OpContext, memberId: string): Promise<number> {
  const r = await ctx.c.query(
    `INSERT INTO club.stock_assignment (club_id, id, member_id, location_id, valid, designated_by, reason,
       operation_id, origin)
     SELECT l.club_id, uuidv7(), $2, l.id, tstzrange($3::timestamptz, NULL), $4,
            'Nomination du gérant principal (D37)', $5, 'head_manager'
       FROM club.stock_location l
      WHERE l.club_id = $1 AND l.active AND NOT l.private
        AND NOT EXISTS (SELECT 1 FROM club.stock_assignment a
                         WHERE a.club_id = l.club_id AND a.member_id = $2 AND a.location_id = l.id
                           AND a.ended_at IS NULL AND (upper(a.valid) IS NULL OR upper(a.valid) > $3::timestamptz))`,
    [ctx.clubId, memberId, ctx.at, ctx.actor, ctx.env.id],
  );
  return r.rowCount ?? 0;
}

/** D37 : opération explicite (activation d'une invitation de gérant principal, ou rattrapage). */
export async function stockAssignDefaults(
  ctx: OpContext,
  p: Payload<'stock.assign_defaults'>,
): Promise<HandlerResult> {
  if ((await ctx.role()) !== 'owner')
    fail('RIGHT_DENIED', 'Seul le patron affecte le gérant principal au stock');
  const m = await memberRow(ctx, p.memberId);
  if (m.status === 'left') fail('MEMBER_INACTIVE', 'Membre retiré');
  if ((await ctx.roleOf(p.memberId)) !== 'head_manager')
    fail('VALIDATION', 'Affectations par défaut réservées au gérant principal');
  const created = await assignHeadManagerDefaults(ctx, p.memberId);
  await ctx.audit('stock.assign_defaults', 'member', p.memberId, { created }, p.reason);
  return { result: { memberId: p.memberId, created } };
}

/** S04 : changer la fonction d'un membre. L'historique est daté (le passé garde l'ancienne fonction). */
export async function memberRoleChange(
  ctx: OpContext,
  p: Payload<'member.role_change'>,
): Promise<HandlerResult> {
  await ctx.require('s04.affecter_un_employe_deja_inscrit', {});
  if (p.memberId === ctx.actor) fail('SAME_PERSON', 'On ne change pas sa propre fonction');
  const m = await memberRow(ctx, p.memberId);
  if (m.status === 'left') fail('MEMBER_INACTIVE', 'Membre retiré');
  const actorRole = await ctx.role();
  const current = await ctx.roleOf(p.memberId);
  if (current === 'owner' || p.role === 'owner')
    fail('RIGHT_DENIED', 'La fonction de patron change par une cession (S08)');
  if (
    (p.role === 'partner' || p.role === 'head_manager' || current === 'head_manager') &&
    actorRole !== 'owner'
  )
    fail('RIGHT_DENIED', 'Seul le patron nomme un associé ou un gérant principal');
  if (current === p.role) fail('ALREADY_DONE', 'Fonction inchangée');
  await ctx.c.query(
    `UPDATE club.member_role_period SET valid = tstzrange(lower(valid), $3::timestamptz)
      WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz`,
    [ctx.clubId, p.memberId, ctx.at],
  );
  await ctx.c.query(
    `INSERT INTO club.member_role_period (club_id, member_id, role, valid, set_by)
     VALUES ($1, $2, $3, tstzrange($4::timestamptz, NULL), $5)`,
    [ctx.clubId, p.memberId, p.role, ctx.at, ctx.actor],
  );
  // D37 : affectations créées à la nomination, terminées quand il quitte la fonction.
  let assigned = 0;
  if (p.role === 'head_manager') assigned = await assignHeadManagerDefaults(ctx, p.memberId);
  if (current === 'head_manager')
    await ctx.c.query(
      `UPDATE club.stock_assignment SET ended_at = $3, ended_by = $4, end_reason = 'Fin de la fonction de gérant principal',
              end_operation_id = $5
        WHERE club_id = $1 AND member_id = $2 AND origin = 'head_manager' AND ended_at IS NULL`,
      [ctx.clubId, p.memberId, ctx.at, ctx.actor, ctx.env.id],
    );
  await ctx.audit(
    'member.role_change',
    'member',
    p.memberId,
    { from: current, to: p.role, stockAssignments: assigned },
    p.reason,
  );
  return { result: { memberId: p.memberId, role: p.role, stockAssignments: assigned } };
}

/**
 * S05 : retirer une affectation. L'accès au club cesse ; missions et affectations de stock prennent fin ;
 * les opérations de ce membre qui arriveront encore sont conservées en quarantaine (S05, D21).
 */
export async function memberRemove(
  ctx: OpContext,
  p: Payload<'member.remove'>,
): Promise<HandlerResult> {
  await ctx.require('s05.retirer_une_affectation', {});
  if (p.memberId === ctx.actor) fail('SAME_PERSON', 'On ne se retire pas soi-même');
  const m = await memberRow(ctx, p.memberId);
  if (m.status === 'left') fail('ALREADY_DONE', 'Membre déjà retiré');
  if ((await ctx.roleOf(p.memberId)) === 'owner')
    fail('RIGHT_DENIED', 'Le patron ne peut pas être retiré (S08)');
  await ctx.c.query(
    `UPDATE club.member SET status = 'left', left_at = $3, left_reason = $4 WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.memberId, ctx.at, p.reason],
  );
  await ctx.c.query(
    `UPDATE club.member_role_period SET valid = tstzrange(lower(valid), $3::timestamptz)
      WHERE club_id = $1 AND member_id = $2 AND valid @> $3::timestamptz`,
    [ctx.clubId, p.memberId, ctx.at],
  );
  await ctx.c.query(
    `UPDATE club.mission SET ended_at = $3, ended_by = $4, end_reason = 'Retrait du membre', end_operation_id = $5
      WHERE club_id = $1 AND member_id = $2 AND ended_at IS NULL AND (upper(valid) IS NULL OR upper(valid) > $3)`,
    [ctx.clubId, p.memberId, ctx.at, ctx.actor, ctx.env.id],
  );
  await ctx.c.query(
    `UPDATE club.stock_assignment SET ended_at = $3, ended_by = $4, end_reason = 'Retrait du membre', end_operation_id = $5
      WHERE club_id = $1 AND member_id = $2 AND ended_at IS NULL`,
    [ctx.clubId, p.memberId, ctx.at, ctx.actor, ctx.env.id],
  );
  // D53 : les ajustements de droits personnels prennent fin avec le retrait ; une réactivation ne les
  // rend pas (ceux qui commençaient plus tard sont fermés à leur propre début).
  await ctx.c.query(
    `UPDATE club.permission_adjustment
        SET valid = tstzrange(lower(valid), greatest(lower(valid) + interval '1 microsecond', $3::timestamptz))
      WHERE club_id = $1 AND member_id = $2 AND (upper(valid) IS NULL OR upper(valid) > $3::timestamptz)`,
    [ctx.clubId, p.memberId, ctx.at],
  );
  await ctx.audit('member.remove', 'member', p.memberId, {}, p.reason);
  return { result: { memberId: p.memberId, status: 'left' } };
}

/** Clé de la matrice qui autorise la désignation, par type de mission. */
function designationKey(kind: Payload<'mission.assign'>['kind']): string {
  switch (kind) {
    case 'ticket_sale':
    case 'ticket_control':
      return 's53.designer_les_responsables_des_entrees';
    case 'payment_validator':
      return 's71.designer_les_valideurs_financiers';
    default:
      return 's03.attribuer_un_remplacement';
  }
}

const MAX_MISSION_MS = 36 * 3600_000;

export async function missionAssign(
  ctx: OpContext,
  p: Payload<'mission.assign'>,
): Promise<HandlerResult> {
  await ctx.require(designationKey(p.kind), {});
  const from = new Date(p.validFrom).getTime();
  const to = new Date(p.validTo).getTime();
  if (!(to > from)) fail('VALIDATION', 'Période de mission vide');
  if (to - from > MAX_MISSION_MS) fail('VALIDATION', 'Une mission est temporaire (36 h au plus)');
  const m = await memberRow(ctx, p.memberId);
  if (m.status === 'left') fail('MEMBER_INACTIVE', 'Membre retiré');
  const role = await ctx.roleOf(p.memberId);
  if (p.kind === 'head_manager_replacement') {
    // D32 : désignée par le patron, à un gérant existant, pour UNE soirée.
    if ((await ctx.role()) !== 'owner')
      fail('RIGHT_DENIED', 'Le remplaçant du gérant principal est désigné par le patron');
    if (role !== 'manager')
      fail('VALIDATION', 'Le remplaçant du gérant principal doit être un gérant du club');
    const nightId =
      p.nightId ?? fail('VALIDATION', 'Mission limitée à une soirée : soirée requise');
    const n = await ctx.night(nightId, { mode: 'read' });
    if (n.status === 'closed_final')
      fail('PERIOD_CLOSED', 'Soirée déjà clôturée', { nightId: n.id });
  }
  if (p.kind === 'replacement' && !p.replacesMemberId)
    fail('VALIDATION', 'Personne remplacée requise');
  // D78 : la caisse provisoire est une mission explicite, limitée au comptoir concerné.
  if (p.kind === 'provisional_till' && !p.counterId)
    fail('VALIDATION', 'Caisse provisoire : comptoir requis');
  await ctx.c.query(
    `INSERT INTO club.mission (club_id, id, member_id, kind, night_id, counter_id, replaces_member_id, valid,
       designated_by, reason, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, tstzrange($8::timestamptz, $9::timestamptz), $10, $11, $12)`,
    [
      ctx.clubId,
      p.missionId,
      p.memberId,
      p.kind,
      p.nightId ?? null,
      p.counterId ?? null,
      p.replacesMemberId ?? null,
      p.validFrom,
      p.validTo,
      ctx.actor,
      p.reason ?? null,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'mission.assign',
    'mission',
    p.missionId,
    { kind: p.kind, member: p.memberId, nightId: p.nightId ?? null, validTo: p.validTo },
    p.reason,
  );
  return { nightId: p.nightId ?? null, result: { missionId: p.missionId } };
}

export async function missionEnd(
  ctx: OpContext,
  p: Payload<'mission.end'>,
): Promise<HandlerResult> {
  const m = await ctx.one<{ kind: Payload<'mission.assign'>['kind']; ended_at: Date | null }>(
    'SELECT kind, ended_at FROM club.mission WHERE club_id = $1 AND id = $2 FOR UPDATE',
    [ctx.clubId, p.missionId],
    'Mission',
  );
  await ctx.require(designationKey(m.kind), {});
  if (m.ended_at) fail('ALREADY_DONE', 'Mission déjà terminée');
  await ctx.c.query(
    `UPDATE club.mission SET ended_at = $3, ended_by = $4, end_reason = $5, end_operation_id = $6
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.missionId, ctx.at, ctx.actor, p.reason, ctx.env.id],
  );
  await ctx.audit('mission.end', 'mission', p.missionId, {}, p.reason);
  return { result: { missionId: p.missionId } };
}

/**
 * D14 : ajustement individuel. « grant » seulement sur une case « Sur accord » (associé : délégation du patron) ;
 * le plafond est garanti en base (trigger permission_adjustment_ceiling). Seul le patron accorde.
 */
export async function permissionAdjust(
  ctx: OpContext,
  p: Payload<'permission.adjust'>,
): Promise<HandlerResult> {
  if ((await ctx.role()) !== 'owner')
    fail('RIGHT_DENIED', 'Seul le patron accorde ou restreint un droit individuel');
  if ((await ctx.roleOf(p.memberId)) === 'partner')
    await ctx.require('s02.deleguer_des_droits_a_un_associe', {});
  if (p.memberId === ctx.actor) fail('SAME_PERSON', 'On ne modifie pas ses propres droits');
  await ctx.c.query(
    `INSERT INTO club.permission_adjustment (club_id, id, member_id, permission_key, effect, valid, author_member_id,
       reason, operation_id)
     VALUES ($1, $2, $3, $4, $5, tstzrange($6::timestamptz, $7::timestamptz), $8, $9, $10)`,
    [
      ctx.clubId,
      p.adjustmentId,
      p.memberId,
      p.permissionKey,
      p.effect,
      p.validFrom,
      p.validTo ?? null,
      ctx.actor,
      p.reason,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'permission.adjust',
    'permission_adjustment',
    p.adjustmentId,
    { key: p.permissionKey, effect: p.effect, member: p.memberId },
    p.reason,
  );
  return { result: { adjustmentId: p.adjustmentId } };
}

/** Affectation d'un gérant (ou d'un responsable de magasin) à un emplacement de stock. */
export async function stockAssign(
  ctx: OpContext,
  p: Payload<'stock.assign'>,
): Promise<HandlerResult> {
  await ctx.require('s04.affecter_un_employe_deja_inscrit', {});
  const m = await memberRow(ctx, p.memberId);
  if (m.status === 'left') fail('MEMBER_INACTIVE', 'Membre retiré');
  const role = await ctx.roleOf(p.memberId);
  if (role !== 'manager' && role !== 'head_manager')
    fail('VALIDATION', 'Affectation de stock réservée aux gérants (sinon : mission de magasin)');
  const loc = await ctx.one<{ private: boolean }>(
    'SELECT private FROM club.stock_location WHERE club_id = $1 AND id = $2 AND active',
    [ctx.clubId, p.locationId],
    'Emplacement',
  );
  // D37 : les affectations du gérant principal et l'accès aux réserves privées relèvent du patron seul.
  if ((role === 'head_manager' || loc.private) && (await ctx.role()) !== 'owner')
    fail('RIGHT_DENIED', 'Seul le patron affecte le gérant principal ou une réserve privée');
  await ctx.c.query(
    `INSERT INTO club.stock_assignment (club_id, id, member_id, location_id, valid, designated_by, reason, operation_id)
     VALUES ($1, $2, $3, $4, tstzrange($5::timestamptz, $6::timestamptz), $7, $8, $9)`,
    [
      ctx.clubId,
      p.assignmentId,
      p.memberId,
      p.locationId,
      p.validFrom,
      p.validTo ?? null,
      ctx.actor,
      p.reason ?? null,
      ctx.env.id,
    ],
  );
  await ctx.audit('stock.assign', 'stock_assignment', p.assignmentId, {
    member: p.memberId,
    location: p.locationId,
  });
  return { result: { assignmentId: p.assignmentId } };
}

export async function stockAssignmentEnd(
  ctx: OpContext,
  p: Payload<'stock.assignment_end'>,
): Promise<HandlerResult> {
  await ctx.require('s04.affecter_un_employe_deja_inscrit', {});
  const a = await ctx.one<{ ended_at: Date | null; member_id: string; private: boolean }>(
    `SELECT a.ended_at, a.member_id, l.private FROM club.stock_assignment a
       JOIN club.stock_location l ON l.club_id = a.club_id AND l.id = a.location_id
      WHERE a.club_id = $1 AND a.id = $2 FOR UPDATE OF a`,
    [ctx.clubId, p.assignmentId],
    'Affectation',
  );
  if (a.ended_at) fail('ALREADY_DONE', 'Affectation déjà terminée');
  if (
    ((await ctx.roleOf(a.member_id)) === 'head_manager' || a.private) &&
    (await ctx.role()) !== 'owner'
  )
    fail('RIGHT_DENIED', 'Seul le patron retire une affectation du gérant principal');
  await ctx.c.query(
    `UPDATE club.stock_assignment SET ended_at = $3, ended_by = $4, end_reason = $5, end_operation_id = $6
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, p.assignmentId, ctx.at, ctx.actor, p.reason, ctx.env.id],
  );
  await ctx.audit('stock.assignment_end', 'stock_assignment', p.assignmentId, {}, p.reason);
  return { result: { assignmentId: p.assignmentId } };
}

/**
 * S76 : révoquer un appareil perdu. Les sessions ouvertes sur cet appareil par des membres du club sont
 * révoquées ; les opérations qu'il enverra encore sont conservées en quarantaine (jamais supprimées, D21).
 */
export async function deviceRevoke(
  ctx: OpContext,
  p: Payload<'device.revoke'>,
): Promise<HandlerResult> {
  await ctx.require('s76.revoquer_un_appareil_perdu', {});
  const r = await ctx.one<{ id: string; revoked_at: Date | null }>(
    'SELECT id, revoked_at FROM club.device_registration WHERE club_id = $1 AND device_id = $2 FOR UPDATE',
    [ctx.clubId, p.deviceId],
    'Appareil',
  );
  if (r.revoked_at) fail('ALREADY_DONE', 'Appareil déjà révoqué');
  await ctx.c.query(
    `UPDATE club.device_registration SET revoked_at = $3, revoked_by = $4, revoked_reason = $5
      WHERE club_id = $1 AND id = $2`,
    [ctx.clubId, r.id, ctx.at, ctx.actor, p.reason],
  );
  const accounts = `SELECT account_id FROM club.member WHERE club_id = $1`;
  await ctx.c.query(
    `UPDATE platform.session SET revoked_at = now(), revoke_reason = 'device_revoked'
      WHERE device_id = $2 AND revoked_at IS NULL AND account_id IN (${accounts})`,
    [ctx.clubId, p.deviceId],
  );
  await ctx.c.query(
    `UPDATE platform.device_binding SET revoked_at = now(), revoked_reason = 'device_revoked'
      WHERE device_id = $2 AND revoked_at IS NULL AND account_id IN (${accounts})`,
    [ctx.clubId, p.deviceId],
  );
  await ctx.audit('device.revoke', 'device_registration', r.id, { deviceId: p.deviceId }, p.reason);
  return { result: { deviceId: p.deviceId, revoked: true } };
}
