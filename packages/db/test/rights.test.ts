// Étape 0.10 : droits effectifs (rôle daté + missions + ajustements + formule), D32, D34, affectations de stock.
import { randomBytes } from 'node:crypto';
import { approvalCode, approvalStep } from '@noctis/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvalKeyAad } from '../src/engine/handlers/authorization.ts';
import { decideFor } from '../src/engine/rights.ts';
import { withClub } from '../src/pool.ts';
import { seal } from '../src/secretbox.ts';
import {
  acceptAndDeliver,
  apply,
  Device,
  freshMember,
  fx,
  grantFor,
  newId,
  ok,
  openNight,
  pools,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
afterAll(close);

const minutes = (m: number) => new Date(Date.now() + m * 60_000);

const iso = (d: Date) => d.toISOString();

describe('D32 : clôture en l’absence du gérant principal', () => {
  const club = fx.clubs.prestige;
  const owner = new Device(club.id, club.owner);
  const managerA = new Device(club.id, club.managers[0]!);
  const managerB = new Device(club.id, club.managers[1]!);
  let n: Night;
  beforeAll(async () => {
    n = await openNight(app, admin, club, 'Soirée D32');
  });

  it('sans mission, un gérant ne consolide pas la soirée (matrice v1)', async () => {
    const r = await apply(app, managerB.op('night.end_service', { nightId: n.nightId }));
    expect(r.errorCode).toBe('RIGHT_DENIED');
  });

  it('la mission se donne par le patron, à un gérant existant, pour une soirée', async () => {
    const base = {
      kind: 'head_manager_replacement',
      nightId: n.nightId,
      validFrom: iso(minutes(-1)),
      validTo: iso(minutes(2)),
      reason: 'Gérant principal absent',
    };
    const toWaiter = await apply(
      app,
      owner.op('mission.assign', { ...base, missionId: newId(), memberId: club.waiters[0]! }),
    );
    expect(toWaiter.errorCode).toBe('VALIDATION');
    const byHeadManager = await apply(
      app,
      n.gp.op('mission.assign', { ...base, missionId: newId(), memberId: club.managers[0]! }),
    );
    expect(byHeadManager.errorCode).toBe('RIGHT_DENIED');
    const withoutNight = Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'nightId'));
    const noNight = await apply(
      app,
      owner.op('mission.assign', {
        ...withoutNight,
        missionId: newId(),
        memberId: club.managers[0]!,
      }),
    );
    expect(noNight.errorCode).toBe('VALIDATION');
    await ok(
      app,
      owner.op('mission.assign', { ...base, missionId: newId(), memberId: club.managers[0]! }),
    );
    const audit = await sql(
      admin,
      "SELECT 1 FROM club.audit_event WHERE club_id = $1 AND action = 'mission.assign'",
      [club.id],
    );
    expect(audit.length).toBeGreaterThan(0);
  });

  it('une mission expirée ne laisse aucun droit résiduel', async () => {
    // Saisie 5 min plus tard : la mission (fin à +2 min) est échue.
    const late = await apply(
      app,
      managerA.op('night.end_service', { nightId: n.nightId }, { at: minutes(5) }),
    );
    expect(late.errorCode).toBe('RIGHT_DENIED');
  });

  it('pendant la mission, le remplaçant termine le service et clôture ; l’autre gérant reste refusé', async () => {
    const other = await apply(app, managerB.op('night.end_service', { nightId: n.nightId }));
    expect(other.errorCode).toBe('RIGHT_DENIED');
    await ok(app, managerA.op('night.end_service', { nightId: n.nightId }));
    await ok(app, managerA.op('night.close_provisional', { nightId: n.nightId }));
  });

  it('clôture exceptionnelle par le patron : justification obligatoire, tracée dans la soirée et le rapport', async () => {
    const n2 = await openNight(app, admin, club, 'Soirée D32 exceptionnelle');
    const without = await apply(app, owner.op('night.end_service', { nightId: n2.nightId }));
    expect(without.errorCode).toBe('RIGHT_DENIED');
    const notOwner = await apply(
      app,
      managerB.op('night.end_service', {
        nightId: n2.nightId,
        exceptionalReason: 'Personne pour fermer',
      }),
    );
    expect(notOwner.errorCode).toBe('RIGHT_DENIED');
    const reason = 'Gérant principal hospitalisé, aucun remplaçant joignable';
    await ok(
      app,
      owner.op('night.end_service', { nightId: n2.nightId, exceptionalReason: reason }),
    );
    const report = await ok(
      app,
      owner.op('night.close_provisional', { nightId: n2.nightId, exceptionalReason: reason }),
    );
    expect((report.result['figures'] as Record<string, unknown>)['exceptionalClose']).toEqual({
      by: club.owner,
      reason,
    });
    const [night] = await sql<{ exceptional_close_by: string; exceptional_close_reason: string }>(
      admin,
      'SELECT exceptional_close_by, exceptional_close_reason FROM club.night WHERE id = $1',
      [n2.nightId],
    );
    expect(night).toEqual({ exceptional_close_by: club.owner, exceptional_close_reason: reason });
    const audit = await sql(
      admin,
      "SELECT reason FROM club.audit_event WHERE club_id = $1 AND action = 'night.exceptional_close' AND entity_id = $2",
      [club.id, n2.nightId],
    );
    expect(audit).toHaveLength(2);
  });
});

describe('D34 : accord nominatif (confirmation personnelle ou code à usage unique)', () => {
  const club = fx.clubs.baobab;
  const owner = new Device(club.id, club.owner);
  const waiter = new Device(club.id, club.waiters[1]!);
  const ownerAccount = club.members.find((m) => m.id === club.owner)!.person.accountId;
  const ownerPhone = newId();
  /** Le téléphone du patron : un seul objet, pour que sa numérotation des saisies continue. */
  const ownerDev = new Device(club.id, club.owner, ownerPhone);
  const key = randomBytes(32);
  let n: Night;
  const KEY = 's25.accorder_un_credit';

  beforeAll(async () => {
    n = await openNight(app, admin, club, 'Soirée D34');
    // Téléphone du patron, avec sa clé d'accord (normalement remise à la configuration du PIN, étape 0.9).
    await sql(admin, 'INSERT INTO platform.device (id) VALUES ($1)', [ownerPhone]);
    await sql(
      admin,
      'INSERT INTO platform.device_binding (account_id, device_id, approval_key_enc) VALUES ($1, $2, $3)',
      [ownerAccount, ownerPhone, seal(key, approvalKeyAad(ownerAccount, ownerPhone))],
    );
    // Le téléphone du serveur est enregistré à son nom dans le club.
    await sql(admin, 'INSERT INTO platform.device (id) VALUES ($1) ON CONFLICT DO NOTHING', [
      waiter.id,
    ]);
    await sql(
      admin,
      `INSERT INTO club.device_registration (club_id, device_id, short_code, member_id) VALUES ($1, $2, 'W1', $3)`,
      [club.id, waiter.id, waiter.memberId],
    );
  });

  async function deliveredOrder() {
    const o = await quickOrder(app, n, waiter, { qty: 1 });
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 1);
    return o;
  }
  const credit = (
    o: { tabId: string; lineId: string; amountFg: number },
    authorization: unknown,
  ) => ({
    creditId: newId(),
    tabId: o.tabId,
    customerName: 'Client fictif',
    authorization,
    allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
  });
  const codeFor = (opId: string, at = new Date()) =>
    approvalCode(key, {
      clubId: club.id,
      operationId: opId,
      permissionKey: KEY,
      approverMemberId: club.owner,
      step: approvalStep(at),
    });

  it('code temporaire calculé sur le téléphone du patron : accepté une fois, pour cette opération', async () => {
    const o = await deliveredOrder();
    const opId = newId();
    await ok(
      app,
      waiter.op(
        'credit.grant',
        credit(o, { mode: 'code', by: club.owner, code: await codeFor(opId) }),
        { id: opId },
      ),
    );
    const [c] = await sql<{ authorization_mode: string; granted_by: string }>(
      admin,
      'SELECT authorization_mode, granted_by FROM club.customer_credit WHERE operation_id = $1',
      [opId],
    );
    expect(c).toEqual({ authorization_mode: 'code', granted_by: club.owner });
    // Le même code ne vaut pour aucune autre opération.
    const o2 = await deliveredOrder();
    const reuse = await apply(
      app,
      waiter.op(
        'credit.grant',
        credit(o2, { mode: 'code', by: club.owner, code: await codeFor(opId) }),
      ),
    );
    expect(reuse.errorCode).toBe('RIGHT_DENIED');
  });

  it('un code faux ou trop ancien est refusé', async () => {
    const o = await deliveredOrder();
    const opId = newId();
    const good = await codeFor(opId);
    const wrong = String((Number(good) + 1) % 1_000_000).padStart(6, '0');
    const r = await apply(
      app,
      waiter.op('credit.grant', credit(o, { mode: 'code', by: club.owner, code: wrong }), {
        id: opId,
      }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
    // D35 : code valable 5 minutes. Calculé il y a 7 minutes → refusé.
    const old = newId();
    const r2 = await apply(
      app,
      waiter.op(
        'credit.grant',
        credit(o, {
          mode: 'code',
          by: club.owner,
          code: await codeFor(old, new Date(Date.now() - 7 * 60_000)),
        }),
        { id: old },
      ),
    );
    expect(r2.errorCode).toBe('RIGHT_DENIED');
    // Calculé il y a 3 minutes → encore valable.
    const recent = newId();
    await ok(
      app,
      waiter.op(
        'credit.grant',
        credit(o, {
          mode: 'code',
          by: club.owner,
          code: await codeFor(recent, new Date(Date.now() - 3 * 60_000)),
        }),
        { id: recent },
      ),
    );
  });

  it('une clé d’accord présente sur le téléphone du serveur n’est jamais utilisée (pas de PIN d’autrui)', async () => {
    const borrowedKey = randomBytes(32);
    await sql(
      admin,
      'INSERT INTO platform.device_binding (account_id, device_id, approval_key_enc) VALUES ($1, $2, $3)',
      [ownerAccount, waiter.id, seal(borrowedKey, approvalKeyAad(ownerAccount, waiter.id))],
    );
    const o = await deliveredOrder();
    const opId = newId();
    const code = await approvalCode(borrowedKey, {
      clubId: club.id,
      operationId: opId,
      permissionKey: KEY,
      approverMemberId: club.owner,
      step: approvalStep(new Date()),
    });
    const r = await apply(
      app,
      waiter.op('credit.grant', credit(o, { mode: 'code', by: club.owner, code }), { id: opId }),
    );
    expect(r.errorCode).toBe('RIGHT_DENIED');
  });

  it('confirmation personnelle : absente → refus ; depuis le téléphone du serveur → refus ; plafond respecté', async () => {
    const o = await deliveredOrder();
    const missing = await apply(
      app,
      waiter.op('credit.grant', credit(o, { mode: 'confirmation', by: club.owner })),
    );
    expect(missing.errorCode).toBe('APPROVAL_MISSING');

    const target = waiter.op('credit.grant', credit(o, { mode: 'confirmation', by: club.owner }));
    const onWaiterPhone = new Device(club.id, club.owner, waiter.id);
    // Même appareil physique : la séquence continue (sinon DEVICE_SEQ_CONFLICT, à juste titre).
    const fromWaiterPhone = await apply(app, {
      ...grantFor(onWaiterPhone, target, KEY),
      deviceSeq: 10_000,
    });
    expect(fromWaiterPhone.errorCode).toBe('RIGHT_DENIED');
    // D35 : une confirmation vaut 15 minutes au plus.
    const tooLong = await apply(app, grantFor(ownerDev, target, KEY, { validMinutes: 30 }));
    expect(tooLong.errorCode).toBe('VALIDATION');

    await ok(app, grantFor(ownerDev, target, KEY, { maxAmountFg: 1 }));
    const tooMuch = await apply(app, target);
    expect(tooMuch.errorCode).toBe('RIGHT_DENIED');
  });

  it('D35 : la confirmation est liée au contenu exact (montant ou client modifié → refus)', async () => {
    const o = await deliveredOrder();
    const shown = waiter.op('credit.grant', credit(o, { mode: 'confirmation', by: club.owner }));
    await ok(app, grantFor(ownerDev, shown, KEY));
    // Même identifiant d'opération, client différent de celui présenté au patron.
    const altered = {
      ...shown,
      payload: { ...(shown.payload as Record<string, unknown>), customerName: 'Autre client' },
    };
    const r = await apply(app, altered);
    expect(r.errorCode).toBe('RIGHT_DENIED');
    expect(r.result['message']).toMatch(/autre contenu/);
  });

  it('crédit sous sa propre responsabilité ≠ autorisation donnée à un autre (journal distinct)', async () => {
    // Le patron accorde au gérant principal le droit « Sur accord » d'accorder un crédit (D14).
    await ok(
      app,
      owner.op('permission.adjust', {
        adjustmentId: newId(),
        memberId: club.headManager,
        permissionKey: KEY,
        effect: 'grant',
        validFrom: iso(minutes(-1)),
        reason: 'Délégation crédits',
      }),
    );
    const o = await deliveredOrder();
    const opId = newId();
    await ok(
      app,
      n.gp.op('credit.grant', credit(o, { mode: 'own', by: club.headManager }), { id: opId }),
    );
    const [c] = await sql<{ authorization_mode: string; approval_id: string | null }>(
      admin,
      'SELECT authorization_mode, approval_id FROM club.customer_credit WHERE operation_id = $1',
      [opId],
    );
    expect(c).toEqual({ authorization_mode: 'own', approval_id: null });
    // Un serveur ne peut pas « s'accorder » un crédit en son nom propre.
    const o2 = await deliveredOrder();
    const self = await apply(
      app,
      waiter.op('credit.grant', credit(o2, { mode: 'own', by: waiter.memberId })),
    );
    expect(self.errorCode).toBe('RIGHT_DENIED');
  });

  it('une remise (S35) exige l’accord nominatif d’un responsable', async () => {
    const p = club.products[0]!;
    const order = (auth?: unknown) => ({
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true, tableId: club.tables[0]!.id },
      lines: [{ lineId: newId(), saleFormatId: p.formatId, qty: 1, unitDiscountFg: 1_000 }],
      ...(auth ? { discountAuthorization: auth } : {}),
    });
    const none = await apply(app, waiter.op('order.create', order()));
    expect(none.errorCode).toBe('RIGHT_DENIED');
    const opId = newId();
    const code = await approvalCode(key, {
      clubId: club.id,
      operationId: opId,
      permissionKey: 's35.accorder_une_remise',
      approverMemberId: club.owner,
      step: approvalStep(new Date()),
    });
    await ok(
      app,
      waiter.op('order.create', order({ mode: 'code', by: club.owner, code }), { id: opId }),
    );
  });
});

describe('formule (entitlements) et changement d’abonnement', () => {
  it('une action Pro (prix horaire programmé) est refusée en Standard, acceptée en Pro', async () => {
    const op = (club: (typeof fx.clubs)['baobab']) =>
      new Device(club.id, club.owner).op('price.set', {
        priceId: newId(),
        saleFormatId: club.products[0]!.formatId,
        priceFg: 16_000,
        validFrom: iso(minutes(60 * 24)),
      });
    const std = await apply(app, op(fx.clubs.baobab));
    expect(std.errorCode).toBe('RIGHT_DENIED');
    expect(String(std.result['message'])).toContain('Pro');
    await ok(app, op(fx.clubs.horizon));
    // Prix immédiat : fonction de base, autorisée en Standard.
    await ok(
      app,
      new Device(fx.clubs.baobab.id, fx.clubs.baobab.owner).op('price.set', {
        priceId: newId(),
        saleFormatId: fx.clubs.baobab.products[0]!.formatId,
        priceFg: 15_000,
      }),
    );
  });

  it('passage de Pro à Standard : refus immédiat hors soirée ; la soirée ouverte garde sa formule (D22)', async () => {
    const club = fx.clubs.horizon;
    const n = await openNight(app, admin, club, 'Soirée Pro');
    await sql(admin, "UPDATE platform.subscription SET plan = 'standard' WHERE club_id = $1", [
      club.id,
    ]);
    try {
      const r = await apply(
        app,
        new Device(club.id, club.owner).op('price.set', {
          priceId: newId(),
          saleFormatId: club.products[0]!.formatId,
          priceFg: 16_000,
          validFrom: iso(minutes(60)),
        }),
      );
      expect(r.errorCode).toBe('RIGHT_DENIED');
      const scope = { clubId: club.id, memberId: club.owner, at: new Date().toISOString() };
      const inNight = await withClub(app, club.id, (c) =>
        decideFor(c, { ...scope, nightId: n.nightId }, 's34.programmer_des_prix_horaires', {}),
      );
      const outside = await withClub(app, club.id, (c) =>
        decideFor(c, scope, 's34.programmer_des_prix_horaires', {}),
      );
      expect(inNight.allowed).toBe(true);
      expect(outside.allowed).toBe(false);
    } finally {
      await sql(admin, "UPDATE platform.subscription SET plan = 'pro' WHERE club_id = $1", [
        club.id,
      ]);
    }
  });
});

describe('changement de rôle et affectations de stock', () => {
  const club = fx.clubs.prestige;
  const owner = new Device(club.id, club.owner);
  let w = new Device(club.id, club.waiters[5]!);
  beforeAll(async () => {
    w = new Device(club.id, await freshMember(admin, club.id, 'waiter'));
  });
  const storeroom = club.storerooms[0]!;
  const count = (at?: Date) =>
    w.op(
      'stock.count',
      {
        countId: newId(),
        locationId: storeroom,
        kind: 'spot',
        lines: [{ productId: club.products[0]!.id, countedQty: 0 }],
      },
      at ? { at, offline: true } : {},
    );

  it('promotion, affectation, puis rétrogradation : le droit suit le rôle à l’instant de la saisie', async () => {
    const assign = () =>
      owner.op('stock.assign', {
        assignmentId: newId(),
        memberId: w.memberId,
        locationId: storeroom,
        validFrom: iso(minutes(-10)),
      });
    expect((await apply(app, assign())).errorCode).toBe('VALIDATION'); // serveur : mission, pas affectation
    expect((await apply(app, count())).errorCode).toBe('RIGHT_DENIED');
    const before = minutes(-1);
    await ok(
      app,
      owner.op(
        'member.role_change',
        { memberId: w.memberId, role: 'manager', reason: 'Promotion' },
        { at: minutes(-5) },
      ),
    );
    await ok(app, assign());
    const counted = await ok(app, count(before)); // saisie hors ligne pendant qu'il était gérant
    expect(counted.status).toBe('applied');
    await ok(
      app,
      owner.op('member.role_change', {
        memberId: w.memberId,
        role: 'waiter',
        reason: 'Retour au service',
      }),
    );
    const after = await apply(app, count());
    expect(after.errorCode).toBe('RIGHT_DENIED');
    const roles = await sql<{ role: string }>(
      admin,
      'SELECT role FROM club.member_role_period WHERE club_id = $1 AND member_id = $2 ORDER BY lower(valid)',
      [club.id, w.memberId],
    );
    expect(roles.map((r) => r.role)).toEqual(['waiter', 'manager', 'waiter']);
  });

  it('un gérant n’agit que sur les emplacements qui lui sont affectés', async () => {
    const m = new Device(club.id, club.managers[0]!);
    const own = club.counters.find((c) => c.holder === club.managers[0])!;
    const other = club.counters.find((c) => c.holder === club.managers[1])!;
    const countAt = (loc: string) =>
      m.op('stock.count', {
        countId: newId(),
        locationId: loc,
        kind: 'spot',
        lines: [{ productId: club.products[0]!.id, countedQty: 0 }],
      });
    expect((await apply(app, countAt(other.shelfId))).errorCode).toBe('RIGHT_DENIED');
    await ok(app, countAt(own.shelfId));
    const [a] = await sql<{ id: string }>(
      admin,
      'SELECT id FROM club.stock_assignment WHERE club_id = $1 AND member_id = $2 AND location_id = $3',
      [club.id, club.managers[0], own.shelfId],
    );
    await ok(
      app,
      owner.op('stock.assignment_end', { assignmentId: a!.id, reason: 'Changement de comptoir' }),
    );
    expect((await apply(app, countAt(own.shelfId))).errorCode).toBe('RIGHT_DENIED');
    // Réaffectation (les autres suites utilisent ce gérant).
    await ok(
      app,
      owner.op('stock.assign', {
        assignmentId: newId(),
        memberId: club.managers[0]!,
        locationId: own.shelfId,
        validFrom: new Date().toISOString(),
      }),
    );
  });

  it('seul le patron nomme un gérant principal ; personne ne devient patron par un changement de rôle', async () => {
    const hm = new Device(club.id, club.headManager);
    const r1 = await apply(
      app,
      hm.op('member.role_change', { memberId: w.memberId, role: 'head_manager', reason: 'Essai' }),
    );
    expect(r1.errorCode).toBe('RIGHT_DENIED');
    const r2 = await apply(
      app,
      owner.op('member.role_change', { memberId: w.memberId, role: 'owner', reason: 'Essai' }),
    );
    expect(r2.errorCode).toBe('RIGHT_DENIED');
  });
});

describe('révocations et retraits (S05, S76, D21)', () => {
  const club = fx.clubs.horizon;
  const owner = new Device(club.id, club.owner);
  let n: Night;
  beforeAll(async () => {
    n = await openNight(app, admin, club, 'Soirée révocations');
  });

  it('opération arrivée après le retrait du membre : conservée en quarantaine, jamais appliquée ni perdue', async () => {
    const leaving = new Device(club.id, await freshMember(admin, club.id, 'waiter'));
    const capturedBefore = minutes(-3);
    await ok(
      app,
      owner.op('member.remove', { memberId: leaving.memberId, reason: 'Fin de contrat' }),
    );
    const opId = newId();
    const r = await apply(
      app,
      leaving.op(
        'order.create',
        {
          orderId: newId(),
          nightId: n.nightId,
          counterId: club.counters[0]!.id,
          tab: { tabId: newId(), isNew: true, tableId: club.tables[0]!.id },
          lines: [{ lineId: newId(), saleFormatId: club.products[0]!.formatId, qty: 1 }],
        },
        { at: capturedBefore, offline: true, id: opId },
      ),
    );
    expect(r).toMatchObject({ status: 'quarantined', errorCode: 'MEMBER_INACTIVE' });
    const kept = await sql(admin, 'SELECT 1 FROM club.quarantine_item WHERE operation_id = $1', [
      opId,
    ]);
    expect(kept).toHaveLength(1);
  });

  it('appareil révoqué : saisies hors ligne en quarantaine, saisies en ligne refusées', async () => {
    const w = new Device(club.id, await freshMember(admin, club.id, 'waiter'));
    await sql(admin, 'INSERT INTO platform.device (id) VALUES ($1) ON CONFLICT DO NOTHING', [w.id]);
    await sql(
      admin,
      `INSERT INTO club.device_registration (club_id, device_id, short_code, member_id) VALUES ($1, $2, 'R7', $3)`,
      [club.id, w.id, w.memberId],
    );
    await ok(app, n.gp.op('device.revoke', { deviceId: w.id, reason: 'Téléphone perdu' }));
    const payload = () => ({
      orderId: newId(),
      nightId: n.nightId,
      counterId: club.counters[0]!.id,
      tab: { tabId: newId(), isNew: true, tableId: club.tables[0]!.id },
      lines: [{ lineId: newId(), saleFormatId: club.products[0]!.formatId, qty: 1 }],
    });
    const offline = await apply(
      app,
      w.op('order.create', payload(), { offline: true, at: minutes(-2) }),
    );
    expect(offline).toMatchObject({ status: 'quarantined', errorCode: 'DEVICE_REVOKED' });
    const online = await apply(app, w.op('order.create', payload()));
    expect(online).toMatchObject({ status: 'rejected', errorCode: 'DEVICE_REVOKED' });
    const waiterRevoke = await apply(
      app,
      new Device(club.id, club.waiters[22]!).op('device.revoke', {
        deviceId: w.id,
        reason: 'Essai',
      }),
    );
    expect(waiterRevoke.errorCode).toBe('RIGHT_DENIED');
  });
});

describe('contrôle S72 : transfert électronique arrivé après un règlement de remplacement', () => {
  it('le double paiement est refusé et le paiement électronique reste « à confirmer » pour examen', async () => {
    const club = fx.clubs.horizon;
    const n = await openNight(app, admin, club, 'Soirée S72');
    const w = new Device(club.id, club.waiters[2]!);
    const o = await quickOrder(app, n, w, { qty: 1 });
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 1);
    const mobileId = newId();
    await ok(
      app,
      w.op('payment.record', {
        paymentId: mobileId,
        tabId: o.tabId,
        method: 'mobile_money',
        amountFg: o.amountFg,
        moneyAccountId: club.mobileMoneyId,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      }),
    );
    // Le client, pressé, règle en espèces (règlement de remplacement).
    await ok(
      app,
      w.op('payment.record', {
        paymentId: newId(),
        tabId: o.tabId,
        method: 'cash',
        amountFg: o.amountFg,
        allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
      }),
    );
    const late = await apply(
      app,
      n.gp.op('payment.confirm', { paymentId: mobileId, accept: true }),
    );
    expect(late.errorCode).toBe('OVERPAYMENT');
    const [p] = await sql<{ status: string }>(
      admin,
      'SELECT status FROM club.payment WHERE id = $1',
      [mobileId],
    );
    expect(p?.status).toBe('declared');
    const [l] = await sql<{ paid_fg: number }>(
      admin,
      'SELECT paid_fg FROM club.order_line WHERE id = $1',
      [o.lineId],
    );
    expect(Number(l?.paid_fg)).toBe(o.amountFg);
  });
});

describe('D37 : affectations de stock du gérant principal', () => {
  const club = fx.clubs.prestige;
  const owner = new Device(club.id, club.owner);
  const hm = new Device(club.id, club.headManager);

  it('nomination → tous les emplacements sauf réserves privées ; le patron les retire une par une ; fin de fonction → terminées', async () => {
    const privateLoc = newId();
    await sql(
      admin,
      `INSERT INTO club.stock_location (club_id, id, kind, name, private)
       VALUES ($1, $2, 'storeroom', 'Réserve privée du patron', true)`,
      [club.id, privateLoc],
    );
    const id = await freshMember(admin, club.id, 'manager');
    const r = await ok(
      app,
      owner.op('member.role_change', { memberId: id, role: 'head_manager', reason: 'Nomination' }),
    );
    const active = () =>
      sql<{ id: string; location_id: string; origin: string }>(
        admin,
        `SELECT id, location_id, origin FROM club.stock_assignment
          WHERE club_id = $1 AND member_id = $2 AND ended_at IS NULL`,
        [club.id, id],
      );
    const locations = await sql<{ id: string }>(
      admin,
      'SELECT id FROM club.stock_location WHERE club_id = $1 AND active AND NOT private',
      [club.id],
    );
    const auto = await active();
    expect(auto.map((a) => a.location_id).sort()).toEqual(locations.map((l) => l.id).sort());
    expect(auto.every((a) => a.origin === 'head_manager')).toBe(true);
    expect(auto.some((a) => a.location_id === privateLoc)).toBe(false);
    expect(r.result['stockAssignments']).toBe(locations.length);

    // Seul le patron retire une affectation du gérant principal, une par une.
    const one = auto[0]!;
    const byHm = await apply(
      app,
      hm.op('stock.assignment_end', { assignmentId: one.id, reason: 'Essai' }),
    );
    expect(byHm.errorCode).toBe('RIGHT_DENIED');
    await ok(
      app,
      owner.op('stock.assignment_end', { assignmentId: one.id, reason: 'Tenu par le patron' }),
    );
    expect(await active()).toHaveLength(locations.length - 1);

    // Réserve privée : seul le patron y affecte quelqu'un.
    const toPrivate = (d: Device) =>
      d.op('stock.assign', {
        assignmentId: newId(),
        memberId: club.managers[0]!,
        locationId: privateLoc,
        validFrom: new Date().toISOString(),
        reason: 'Réserve',
      });
    expect((await apply(app, toPrivate(hm))).errorCode).toBe('RIGHT_DENIED');
    await ok(app, toPrivate(owner));

    // Fin de la fonction : les affectations automatiques prennent fin.
    await ok(
      app,
      owner.op('member.role_change', {
        memberId: id,
        role: 'manager',
        reason: 'Fin de nomination',
      }),
    );
    expect(await active()).toHaveLength(0);
  });

  it('les affectations par défaut se créent aussi par opération explicite, par le patron seulement', async () => {
    const id = await freshMember(admin, club.id, 'head_manager');
    const op = (d: Device) =>
      d.op('stock.assign_defaults', { memberId: id, reason: 'Activation de son invitation' });
    expect((await apply(app, op(hm))).errorCode).toBe('RIGHT_DENIED');
    const r = await ok(app, op(owner));
    expect(r.result['created']).toBeGreaterThan(0);
    // Rejouée : rien de plus (aucun doublon).
    const again = await ok(app, op(owner));
    expect(again.result['created']).toBe(0);
  });
});
