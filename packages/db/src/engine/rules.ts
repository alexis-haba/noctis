// D100 : règles de gestion, résolues côté serveur (le serveur fait foi, y compris à la synchronisation).
// Chaîne : emplacement → comptoir → espace (espace par défaut du comptoir) → établissement → valeur recommandée.
// Une règle « prochaine soirée » est lue à l'heure d'ouverture de la soirée en cours (D22 : règles figées).
import {
  resolveRule,
  ruleDef,
  type RuleScope,
  type RuleValue,
  type RuleVersion,
} from '@noctis/domain';
import type { Client } from '../pool.ts';

export interface RulePlace {
  locationId?: string | null;
  counterId?: string | null;
  areaId?: string | null;
}

export async function ruleChain(
  c: Client,
  clubId: string,
  place: RulePlace,
): Promise<{ scope: RuleScope; id: string | null }[]> {
  const chain: { scope: RuleScope; id: string | null }[] = [];
  let counterId = place.counterId ?? null;
  let areaId = place.areaId ?? null;
  if (place.locationId) {
    chain.push({ scope: 'location', id: place.locationId });
    const l = await c.query<{ counter_id: string | null }>(
      'SELECT counter_id FROM club.stock_location WHERE club_id = $1 AND id = $2',
      [clubId, place.locationId],
    );
    counterId = counterId ?? l.rows[0]?.counter_id ?? null;
  }
  if (counterId) {
    chain.push({ scope: 'counter', id: counterId });
    const ct = await c.query<{ default_area_id: string | null }>(
      'SELECT default_area_id FROM club.counter WHERE club_id = $1 AND id = $2',
      [clubId, counterId],
    );
    areaId = areaId ?? ct.rows[0]?.default_area_id ?? null;
  }
  if (areaId) chain.push({ scope: 'area', id: areaId });
  chain.push({ scope: 'club', id: null });
  return chain;
}

export async function ruleVersions(c: Client, clubId: string, key: string): Promise<RuleVersion[]> {
  const r = await c.query<{
    scope: RuleScope;
    scope_id: string | null;
    value: RuleValue | null;
    valid_from: Date;
  }>(
    `SELECT scope, scope_id, value, valid_from FROM club.business_rule WHERE club_id = $1 AND key = $2
      ORDER BY valid_from, id`,
    [clubId, key],
  );
  return r.rows.map((v) => ({
    scope: v.scope,
    scopeId: v.scope_id,
    value: v.value,
    validFrom: v.valid_from.toISOString(),
  }));
}

/** Valeur applicable d'une règle, avec le niveau d'où elle vient. */
export async function ruleAt(
  c: Client,
  clubId: string,
  key: string,
  place: RulePlace,
  at: string,
): Promise<{ value: RuleValue; source: RuleScope | 'recommended' }> {
  const def = ruleDef(key);
  if (!def) throw new Error(`Règle inconnue : ${key}`);
  let when = at;
  if (def.effect === 'next_night') {
    const n = await c.query<{ opened_at: Date }>(
      `SELECT opened_at FROM club.night WHERE club_id = $1 AND status IN ('operating', 'service_ended', 'closed_provisional')
        AND opened_at <= $2::timestamptz ORDER BY opened_at DESC LIMIT 1`,
      [clubId, at],
    );
    if (n.rows[0]) when = n.rows[0].opened_at.toISOString();
  }
  return resolveRule(
    def,
    await ruleChain(c, clubId, place),
    await ruleVersions(c, clubId, key),
    when,
  );
}
