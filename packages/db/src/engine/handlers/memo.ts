// Étape 0.12, puis 1.9 (D41) : consigne de soirée, simple ou prioritaire (ancien mémo). Elle traverse toute la
// chaîne hors ligne (saisie sur le téléphone, QR signé, envoi idempotent). Aucune incidence sur l'argent ni le stock.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

export async function memoCreate(
  ctx: OpContext,
  p: Payload<'memo.create'>,
): Promise<HandlerResult> {
  await ctx.require('e012.ecrire_un_memo_de_soiree', {});
  // D41 (étape 1.9) : une consigne prioritaire est réservée aux responsables.
  if (p.priority) await ctx.require('d41.ecrire_une_consigne_prioritaire', {});
  if (p.nightId) {
    const n = await ctx.q('SELECT 1 FROM club.night WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      p.nightId,
    ]);
    if (n.length === 0) fail('NOT_FOUND', 'Soirée inconnue');
  }
  await ctx.c.query(
    `INSERT INTO club.memo (club_id, id, night_id, author_id, body, written_at, device_id, source, relayed_by,
       operation_id, priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      p.memoId,
      p.nightId ?? null,
      ctx.actor,
      p.body,
      ctx.at,
      ctx.env.deviceId ?? null,
      ctx.relayedBy ? 'qr' : ctx.env.source,
      ctx.relayedBy,
      ctx.env.id,
      p.priority ?? false,
    ],
  );
  return { nightId: p.nightId ?? null, result: { memoId: p.memoId } };
}
