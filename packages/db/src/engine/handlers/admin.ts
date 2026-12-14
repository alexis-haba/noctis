// Prix (S34) et régularisations (S42) : jamais de modification, toujours une nouvelle écriture nommée.
import type { Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

/** Nouveau tarif à partir de l'instant de saisie ; les lignes déjà commandées gardent leur prix figé. */
export async function priceSet(ctx: OpContext, p: Payload<'price.set'>): Promise<HandlerResult> {
  await ctx.require('s34.modifier_les_prix_par_espace', {});
  const validFrom = p.validFrom ?? ctx.at;
  if (new Date(validFrom).getTime() < new Date(ctx.at).getTime())
    fail('VALIDATION', 'Un prix ne prend pas effet dans le passé');
  if (p.validFrom !== undefined && new Date(validFrom).getTime() > new Date(ctx.at).getTime())
    await ctx.require('s34.programmer_des_prix_horaires', {}); // fonction Pro (entitlement)
  if (p.priceFg === 0 && !p.zeroReason) fail('VALIDATION', 'Motif obligatoire pour un prix nul');
  await ctx.c.query(
    `INSERT INTO club.price (club_id, id, sale_format_id, area_id, vip_section_id, price_fg, zero_reason, valid_from, set_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx.clubId,
      p.priceId,
      p.saleFormatId,
      p.areaId ?? null,
      p.vipSectionId ?? null,
      p.priceFg,
      p.zeroReason ?? null,
      validFrom,
      ctx.actor,
    ],
  );
  await ctx.audit('price.set', 'price', p.priceId, {
    saleFormatId: p.saleFormatId,
    priceFg: p.priceFg,
  });
  return { result: { priceId: p.priceId } };
}

/**
 * Contre-passation d'une transaction du registre (proposée par un gérant, validée par le patron).
 * L'original reste lisible ; une transaction n'est contre-passée qu'une fois ; une contre-passation
 * ne se contre-passe pas (on saisit une nouvelle opération).
 */
export async function txReverse(ctx: OpContext, p: Payload<'tx.reverse'>): Promise<HandlerResult> {
  await ctx.require('s42.valider_une_regularisation', {});
  const proposerRole = await ctx.roleOf(p.requestedBy);
  await ctx.require(
    's42.proposer_une_correction_apres_cloture',
    { assigned: proposerRole === 'head_manager' || proposerRole === 'manager' },
    p.requestedBy,
  );
  const tx = await ctx.one<{
    id: string;
    night_id: string | null;
    reverses_tx_id: string | null;
    kind: string;
  }>(
    'SELECT id, night_id, reverses_tx_id, kind FROM club.ledger_tx WHERE club_id = $1 AND id = $2',
    [ctx.clubId, p.txId],
    'Transaction',
  );
  if (tx.reverses_tx_id) fail('VALIDATION', 'Une contre-passation ne se contre-passe pas');
  const done = await ctx.q(
    'SELECT 1 FROM club.ledger_tx WHERE club_id = $1 AND reverses_tx_id = $2',
    [ctx.clubId, tx.id],
  );
  if (done.length > 0) fail('ALREADY_DONE', 'Transaction déjà contre-passée');
  const entries = await ctx.q<{ account_id: string; amount: number; value_fg: number | null }>(
    'SELECT account_id, amount, value_fg FROM club.ledger_entry WHERE club_id = $1 AND tx_id = $2 ORDER BY id',
    [ctx.clubId, tx.id],
  );
  await ctx.ledger.lock(...entries.map((e) => e.account_id));
  const reversal = await ctx.ledger.post(
    'reversal',
    {
      nightId: tx.night_id,
      occurredAt: ctx.at,
      operationId: ctx.env.id,
      reverses: tx.id,
      memo: p.reason,
      source: ['regularization', p.regularizationId],
    },
    entries.map((e) => ({
      account: e.account_id,
      amount: -e.amount,
      ...(e.value_fg === null ? {} : { valueFg: -e.value_fg }),
    })),
  );
  await ctx.c.query(
    `INSERT INTO club.regularization (club_id, id, night_id, original_tx_id, reversal_tx_id, reason, requested_by, approved_by, at, operation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ctx.clubId,
      p.regularizationId,
      tx.night_id,
      tx.id,
      reversal,
      p.reason,
      p.requestedBy,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  return { nightId: tx.night_id, result: { reversalTxId: reversal } };
}
