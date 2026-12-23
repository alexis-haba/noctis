// D100 : modification d'une règle de gestion par le patron (ou un associé) ; versionnée, journalisée, jamais
// écrasée. Valeur nulle : retour à l'héritage (au niveau de l'établissement : valeur recommandée).
import { ruleDef, ruleValueProblem, type Payload } from '@noctis/domain';
import type { OpContext } from '../context.ts';
import { fail } from '../errors.ts';
import type { HandlerResult } from './types.ts';

const SCOPE_TABLE = { area: 'area', counter: 'counter', location: 'stock_location' } as const;

export async function writeRule(
  ctx: OpContext,
  r: {
    id: string;
    key: string;
    scope: 'club' | 'area' | 'counter' | 'location';
    scopeId: string | null;
    value: string | number | boolean | null;
    reason?: string | undefined;
  },
): Promise<void> {
  const prev = await ctx.q<{ value: unknown }>(
    `SELECT value FROM club.business_rule WHERE club_id = $1 AND key = $2 AND scope = $3
        AND scope_id IS NOT DISTINCT FROM $4 ORDER BY valid_from DESC, id DESC LIMIT 1`,
    [ctx.clubId, r.key, r.scope, r.scopeId],
  );
  await ctx.c.query(
    `INSERT INTO club.business_rule (club_id, id, key, scope, scope_id, value, previous_value, reason, set_by, valid_from,
       operation_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      ctx.clubId,
      r.id,
      r.key,
      r.scope,
      r.scopeId,
      r.value === null ? null : JSON.stringify(r.value),
      prev[0]?.value === undefined || prev[0].value === null ? null : JSON.stringify(prev[0].value),
      r.reason ?? null,
      ctx.actor,
      ctx.at,
      ctx.env.id,
    ],
  );
  await ctx.audit(
    'rule.set',
    'business_rule',
    r.id,
    { key: r.key, scope: r.scope, scopeId: r.scopeId, from: prev[0]?.value ?? null, to: r.value },
    r.reason,
  );
}

export async function ruleSet(ctx: OpContext, p: Payload<'rule.set'>): Promise<HandlerResult> {
  const role = await ctx.role();
  if (role !== 'owner' && role !== 'partner')
    fail('RIGHT_DENIED', 'Seul le patron (ou un associé) modifie les règles de gestion');
  const def = ruleDef(p.key) ?? fail('VALIDATION', 'Règle inconnue', { field: 'key' });
  if (!def.scopes.includes(p.scope))
    fail('VALIDATION', 'Cette règle ne se personnalise pas à ce niveau', { field: 'scope' });
  if ((p.scope === 'club') !== (p.scopeId === undefined))
    fail('VALIDATION', 'Niveau incomplet', { field: 'scopeId' });
  if (p.scope !== 'club')
    await ctx.one(
      `SELECT 1 FROM club.${SCOPE_TABLE[p.scope]} WHERE club_id = $1 AND id = $2`,
      [ctx.clubId, p.scopeId],
      'Niveau',
    );
  if (p.value !== null) {
    const problem = ruleValueProblem(def, p.value);
    if (problem) fail('VALIDATION', problem, { field: 'value' });
  }
  await writeRule(ctx, {
    id: p.ruleVersionId,
    key: p.key,
    scope: p.scope,
    scopeId: p.scopeId ?? null,
    value: p.value,
    reason: p.reason,
  });
  return { nightId: null, result: { key: p.key, effect: def.effect } };
}
