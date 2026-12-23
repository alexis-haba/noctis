// D99 : décision du contrôle exigé à la reprise du stock.
import { describe, expect, it } from 'vitest';
import { takeoverPlan, type TakeoverRules, type TakeoverSituation } from './takeover.ts';

const rules: TakeoverRules = {
  mode: 'smart',
  recountOnHolderChange: true,
  checkUnresolvedVariances: true,
  checkClosureMovements: true,
  fullRecountAfterIncident: true,
  verifyAfterLateSync: true,
  countValidityHours: 72,
};
const base: TakeoverSituation = {
  now: '2026-12-23T20:00:00Z',
  actor: 'g1',
  lastCount: { at: '2026-12-23T05:42:00Z', by: 'g1' },
  previousHolder: 'g1',
  products: ['guinness', 'skol', 'coca'],
  unresolved: [],
  moved: [],
  late: [],
  incident: false,
  ownerRequest: false,
};

describe('D99 · reprise du stock', () => {
  it('B : même gérant, aucun incident → reprise automatique', () => {
    expect(takeoverPlan(rules, base)).toEqual({ required: 'none', products: [], reasons: [] });
  });

  it('B : changement de responsable, incident, demande du patron, comptage absent ou trop ancien → complet', () => {
    expect(takeoverPlan(rules, { ...base, actor: 'g2' }).reasons[0]?.code).toBe('holder_change');
    expect(takeoverPlan(rules, { ...base, incident: true }).required).toBe('full');
    expect(takeoverPlan(rules, { ...base, ownerRequest: true }).reasons[0]?.code).toBe(
      'owner_request',
    );
    expect(takeoverPlan(rules, { ...base, lastCount: null }).reasons[0]?.code).toBe(
      'no_reliable_count',
    );
    expect(takeoverPlan(rules, { ...base, now: '2026-12-27T06:00:00Z' }).reasons[0]?.code).toBe(
      'no_reliable_count',
    );
    expect(takeoverPlan(rules, { ...base, actor: 'g2' }).products).toEqual([
      'guinness',
      'skol',
      'coca',
    ]);
  });

  it('B : contrôle ciblé sur les seuls produits concernés (écart, mouvement, synchronisation tardive)', () => {
    const p = takeoverPlan(rules, {
      ...base,
      unresolved: ['guinness'],
      moved: ['skol'],
      late: ['skol'],
    });
    expect(p.required).toBe('targeted');
    expect(p.products.sort()).toEqual(['guinness', 'skol']);
    expect(p.reasons.map((r) => r.code)).toEqual([
      'unresolved_variance',
      'closure_movement',
      'late_sync',
    ]);
  });

  it('règles personnalisées : désactivées, aucune exigence ; incident sans recomptage complet → ciblé', () => {
    const off = { ...rules, recountOnHolderChange: false, checkClosureMovements: false };
    expect(takeoverPlan(off, { ...base, actor: 'g2', moved: ['skol'] }).required).toBe('none');
    const p = takeoverPlan(
      { ...rules, fullRecountAfterIncident: false },
      { ...base, incident: true },
    );
    expect(p.required).toBe('targeted');
  });

  it('A : reprise automatique même après un changement de responsable ; C : toujours complet', () => {
    expect(takeoverPlan({ ...rules, mode: 'auto' }, { ...base, actor: 'g2' }).required).toBe(
      'none',
    );
    expect(takeoverPlan({ ...rules, mode: 'strict' }, base)).toMatchObject({
      required: 'full',
      reasons: [{ code: 'strict' }],
    });
  });
});
