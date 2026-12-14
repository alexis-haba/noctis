// Non-régression (demandée au point B) : une petite soirée simulée des trois clubs, rapprochée du modèle de
// référence. Zéro anomalie et tous les contrôles justes, comme la simulation complète (pnpm sim:night).
import { expect, it } from 'vitest';
import { runSimulation } from '../sim/night.ts';

it('soirée simulée (3 clubs, 3 commandes par serveur) : aucune anomalie, rapprochement exact', async () => {
  const summary = await runSimulation({
    db: 'noctis_sim_regression',
    ordersPerWaiter: 3,
    quiet: true,
  });
  for (const r of summary.results) {
    expect(r.anomalies, r.club).toEqual([]);
    const checks = (r.reconciliation as { checks: Record<string, { ok: boolean }> }).checks;
    const failed = Object.entries(checks)
      .filter(([, v]) => !v.ok)
      .map(([k]) => k);
    expect(failed, r.club).toEqual([]);
    expect(Object.keys(checks).length).toBeGreaterThanOrEqual(15);
  }
  expect(summary.totalOperations).toBeGreaterThan(500);
}, 300_000);
