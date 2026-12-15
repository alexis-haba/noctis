// Étape 0.12 : mémo de soirée, opération de démonstration de la chaîne hors ligne (saisie sur le téléphone,
// QR signé, envoi idempotent). Aucune incidence sur l'argent ni le stock.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

export async function memoCreate(
  ctx: OpContext,
  p: Payload<'memo.create'>,
): Promise<HandlerResult> {
  await ctx.require('e012.ecrire_un_memo_de_soiree', {});
  if (p.nightId) {
    const n = await ctx.q('SELECT 1 FROM club.night WHERE club_id = $1 AND id = $2', [
      ctx.clubId,
      p.nightId,
    ]);
    if (n.length === 0) fail('NOT_FOUND', 'Soirée inconnue');
  }
  await ctx.c.query(
    `INSERT INTO club.memo (club_id, id, night_id, author_id, body, written_at, device_id, source, relayed_by,
       operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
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
    ],
  );
  return { nightId: p.nightId ?? null, result: { memoId: p.memoId } };
}
