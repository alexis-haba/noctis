// D100 : héritage des règles de gestion et valeurs recommandées.
import { describe, expect, it } from 'vitest';
import { RULES, resolveRule, ruleDef, ruleValueProblem, type RuleVersion } from './rules.ts';

const mode = ruleDef('stock.takeover.mode')!;
const chain = [
  { scope: 'location' as const, id: 'L1' },
  { scope: 'counter' as const, id: 'C1' },
  { scope: 'area' as const, id: 'A1' },
  { scope: 'club' as const, id: null },
];

describe('D100 · règles de gestion', () => {
  it('chaque règle a une explication, des conséquences et une valeur recommandée valide', () => {
    for (const r of RULES) {
      expect(r.help.length).toBeGreaterThan(10);
      expect(r.consequences.length).toBeGreaterThan(10);
      expect(ruleValueProblem(r, r.recommended)).toBeNull();
    }
    expect(new Set(RULES.map((r) => r.key)).size).toBe(RULES.length);
  });

  it('héritage : emplacement > comptoir > espace > établissement > recommandée', () => {
    const v: RuleVersion[] = [
      { scope: 'club', scopeId: null, value: 'auto', validFrom: '2026-12-01T00:00:00Z' },
      { scope: 'counter', scopeId: 'C1', value: 'strict', validFrom: '2026-12-02T00:00:00Z' },
    ];
    expect(resolveRule(mode, chain, [], '2026-12-23T00:00:00Z')).toEqual({
      value: 'smart',
      source: 'recommended',
    });
    expect(resolveRule(mode, chain, v, '2026-12-23T00:00:00Z')).toEqual({
      value: 'strict',
      source: 'counter',
    });
    expect(resolveRule(mode, chain, v, '2026-12-01T12:00:00Z')).toEqual({
      value: 'auto',
      source: 'club',
    });
    // Retour à l'héritage au niveau du comptoir.
    const reset = [
      ...v,
      { scope: 'counter' as const, scopeId: 'C1', value: null, validFrom: '2026-12-10T00:00:00Z' },
    ];
    expect(resolveRule(mode, chain, reset, '2026-12-23T00:00:00Z').source).toBe('club');
  });

  it('valeurs invalides refusées', () => {
    expect(ruleValueProblem(mode, 'souple')).not.toBeNull();
    expect(ruleValueProblem(ruleDef('stock.pour_tolerance_ml')!, 500)).not.toBeNull();
    expect(ruleValueProblem(ruleDef('stock.takeover.late_check')!, 'oui')).not.toBeNull();
  });
});
