// Réveil des appareils : une saisie appliquée réveille aussitôt les attentes de son établissement, pas des autres.
import { describe, expect, it } from 'vitest';
import { nextWake, wakeClub } from '../src/wake.ts';

describe('réveil des attentes longues', () => {
  it('réveil immédiat de l’établissement concerné ; les autres attendent leur délai', async () => {
    const t0 = Date.now();
    let other = false;
    const a = nextWake('club-a', 5_000);
    void nextWake('club-b', 300).then(() => (other = true));
    wakeClub('club-a');
    await a;
    expect(Date.now() - t0).toBeLessThan(100);
    expect(other).toBe(false);
    await nextWake('club-b', 400);
    expect(other).toBe(true);
  });
});
