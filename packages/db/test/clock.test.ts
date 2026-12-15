// Consigne du point C : une modification manuelle de l'heure du téléphone ne doit pas permettre de contourner
// les droits hors ligne. L'heure déclarée par l'appareil sert à dater (date métier), jamais seule à autoriser.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, apply, freshMember, fx, newId, ok, pools, sql } from './helpers.ts';

const { app, admin, close } = pools();
afterAll(close);

const club = fx.clubs.prestige;
const owner = new Device(club.id, club.owner);
const minutes = (m: number) => new Date(Date.now() + m * 60_000);
const storeroom = club.storerooms[0]!;

const countOp = (d: Device, at: Date) =>
  d.op(
    'stock.count',
    {
      countId: newId(),
      locationId: storeroom,
      kind: 'spot',
      lines: [{ productId: club.products[0]!.id, countedQty: 0 }],
    },
    { at, offline: true },
  );

describe('heure du téléphone modifiée à la main', () => {
  let manager: Device;
  beforeAll(async () => {
    // Un gérant affecté au magasin depuis une heure.
    const id = await freshMember(admin, club.id, 'waiter');
    manager = new Device(club.id, id);
    await ok(
      app,
      owner.op(
        'member.role_change',
        { memberId: id, role: 'manager', reason: 'Promotion' },
        { at: minutes(-90) },
      ),
    );
    await ok(
      app,
      owner.op('stock.assign', {
        assignmentId: newId(),
        memberId: id,
        locationId: storeroom,
        validFrom: minutes(-80).toISOString(),
        reason: 'Magasin',
      }),
    );
  });

  it('sans changement de droits, une saisie hors ligne ancienne est appliquée (pas de faux positif)', async () => {
    const r = await apply(app, countOp(manager, minutes(-45)));
    expect(r.status).toBe('applied');
  });

  it('rétrogradé, il recule l’heure de son téléphone : la saisie part « à vérifier », jamais appliquée', async () => {
    await ok(
      app,
      owner.op('member.role_change', {
        memberId: manager.memberId,
        role: 'waiter',
        reason: 'Retour au service',
      }),
    );
    // Saisie réelle maintenant, mais heure du téléphone reculée de 30 minutes (quand il était gérant).
    // Autre téléphone : sa numérotation ne trahit pas le recul ; c'est la revérification qui protège.
    const other = new Device(club.id, manager.memberId);
    const r = await apply(app, countOp(other, minutes(-30)));
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'RIGHTS_CHANGED' });
    const [q] = await sql<{ reason_code: string }>(
      admin,
      'SELECT reason_code FROM club.quarantine_item WHERE club_id = $1 AND operation_id = $2',
      [club.id, r.id],
    );
    expect(q?.reason_code).toBe('RIGHTS_CHANGED');
    // Aucune trace dans le stock : le comptage n'a pas été appliqué.
    const [c] = await sql<{ n: number }>(
      admin,
      'SELECT count(*)::int AS n FROM club.stock_count WHERE club_id = $1 AND operation_id = $2',
      [club.id, r.id],
    );
    expect(c?.n).toBe(0);
  });

  it('mission terminée : l’heure reculée ne la ressuscite pas', async () => {
    const id = await freshMember(admin, club.id, 'waiter');
    const w = new Device(club.id, id);
    const missionId = newId();
    await ok(
      app,
      owner.op('mission.assign', {
        missionId,
        memberId: id,
        kind: 'storeroom',
        validFrom: minutes(-60).toISOString(),
        validTo: minutes(120).toISOString(),
        reason: 'Inventaire',
      }),
    );
    await ok(app, owner.op('mission.end', { missionId, reason: 'Inventaire terminé' }));
    // Entrée en magasin (S57 : « Mission » pour un serveur), heure reculée pendant la mission.
    const p = club.products[0]!;
    const r = await apply(
      app,
      w.op(
        'stock.receive',
        {
          receiptId: newId(),
          locationId: storeroom,
          lines: [{ productId: p.id, qty: 1, unitCostFg: p.unitCostFg }],
        },
        { at: minutes(-20), offline: true },
      ),
    );
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'RIGHTS_CHANGED' });
  });

  it('sur le même téléphone, une heure qui recule par rapport aux saisies précédentes est détectée', async () => {
    const id = await freshMember(admin, club.id, 'waiter');
    const phone = new Device(club.id, id);
    // Saisie normale, puis horloge reculée d'une heure : numéro de saisie plus grand, heure plus ancienne.
    await apply(app, countOp(phone, new Date()));
    const r = await apply(app, countOp(phone, minutes(-60)));
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'CLOCK_SKEW' });
  });

  it('une heure avancée au-delà de 10 minutes est refusée (mise de côté si saisie hors ligne)', async () => {
    const r = await apply(app, countOp(new Device(club.id, club.headManager), minutes(60)));
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'CLOCK_SKEW' });
  });
});
