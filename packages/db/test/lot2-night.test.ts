// Lot 2 · D54 : fin prévue d'une soirée (établissement, soirée particulière), distincte de la clôture métier.
import { afterAll, describe, expect, it } from 'vitest';
import { Device, apply, fx, newId, ok, openNight, pools, sql } from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.baobab;
afterAll(close);

const plannedOf = async (nightId: string) =>
  (
    await sql<{ p: Date; status: string }>(
      admin,
      'SELECT planned_end_at AS p, status FROM club.night WHERE id = $1',
      [nightId],
    )
  )[0];

describe('D54 · fin prévue', () => {
  it('heure de l’établissement à l’ouverture (06:00 par défaut, puis réglage versionné)', async () => {
    const gp = new Device(club.id, club.headManager);
    await ok(app, gp.op('club.planned_end', { settingId: newId(), plannedEnd: '05:00' }));
    const n = await openNight(app, admin, club, 'Fin prévue');
    const r = await plannedOf(n.nightId);
    const [bd] = await sql<{ d: string }>(
      admin,
      'SELECT business_date::text AS d FROM club.night WHERE id = $1',
      [n.nightId],
    );
    const next = new Date(`${bd!.d}T05:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    expect(r?.p.toISOString()).toBe(next.toISOString());
    // Retour au défaut pour les autres tests.
    await ok(app, gp.op('club.planned_end', { settingId: newId(), plannedEnd: '06:00' }));
  });

  it('heure différente pour une soirée particulière ; rien n’est fermé ; un serveur ne la change pas', async () => {
    const n = await openNight(app, admin, club, 'Soirée longue');
    await ok(app, n.gp.op('night.planned_end', { nightId: n.nightId, plannedEnd: '08:30' }));
    const r = await plannedOf(n.nightId);
    expect(r?.p.toISOString().slice(11, 16)).toBe('08:30');
    expect(r?.status).toBe('operating');
    const w = new Device(club.id, club.waiters[0]!);
    const denied = await apply(
      app,
      w.op('night.planned_end', { nightId: n.nightId, plannedEnd: '03:00' }),
    );
    expect(denied.errorCode).toBe('RIGHT_DENIED');
    const bad = await apply(
      app,
      n.gp.op('night.planned_end', { nightId: n.nightId, plannedEnd: '25:00' }),
    );
    expect(bad.errorCode).toBe('VALIDATION');
  });
});
