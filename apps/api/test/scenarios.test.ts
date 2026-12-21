// Scénarios prioritaires du point C, de bout en bout par l'API (chemin de la future synchronisation).
import { seal } from '@noctis/db';
import { approvalCode, approvalStep } from '@noctis/domain';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
import {
  call,
  Device,
  fx,
  loginToClub,
  newId,
  pw,
  person,
  startApp,
  type Session,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

type ClubSession = Session & { memberId: string; clubId: string };
interface Result {
  status: string;
  errorCode: string | null;
  result: Record<string, unknown>;
  replay: boolean;
}

/** Appareil lié à une session : l'auteur et l'appareil des opérations sont ceux de la session. */
function deviceOf(s: ClubSession, seqStart = 0): Device {
  const d = new Device(s.clubId, s.memberId, s.deviceId);
  (d as unknown as { seq: number }).seq = seqStart;
  return d;
}

async function send(
  s: ClubSession,
  op: unknown,
): Promise<{ status: number; r?: Result; code?: string }> {
  const res = await call(t, 'POST', '/club/operations', {
    token: s.accessToken,
    body: { operations: [op] },
  });
  const results = res.body['results'] as Result[] | undefined;
  return {
    status: res.status,
    ...(results?.[0] ? { r: results[0] } : {}),
    ...(res.body.error ? { code: res.body.error.code } : {}),
  };
}
async function sendOk(s: ClubSession, op: unknown): Promise<Result> {
  const x = await send(s, op);
  expect(x.r?.status, JSON.stringify(x)).toBe('applied');
  return x.r!;
}

const horizon = fx.clubs.horizon;
let hm: ClubSession;
let hmDev: Device;
let nightId: string;
let shiftId: string;
const counter = horizon.counters[0]!;

beforeAll(async () => {
  hm = await loginToClub(t, 'horizon', horizon.headManager);
  hmDev = deviceOf(hm);
  // Termine une éventuelle soirée en cours (base partagée avec les autres fichiers de test).
  const running = await t.admin.query<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
    [horizon.id],
  );
  for (const r of running.rows) await sendOk(hm, hmDev.op('night.end_service', { nightId: r.id }));
  nightId = newId();
  shiftId = newId();
  await sendOk(
    hm,
    hmDev.op('night.open', { nightId, label: 'Soirée API', openingMode: 'manager' }),
  );
  await sendOk(
    hm,
    hmDev.op('shift.open', {
      shiftId,
      nightId,
      counterId: counter.id,
      holderMemberId: horizon.headManager,
      kind: 'regular',
    }),
  );
});

const orderPayload = () => ({
  orderId: newId(),
  nightId,
  counterId: counter.id,
  tab: { tabId: newId(), isNew: true, tableId: horizon.tables[0]!.id },
  lines: [{ lineId: newId(), saleFormatId: horizon.products[0]!.formatId, qty: 1 }],
});

describe('changement de téléphone (S06)', () => {
  it('les saisies restées sur l’ancien téléphone repartent après reconnexion, une seule fois', async () => {
    const waiter = horizon.waiters[40]!;
    const a = await loginToClub(t, 'horizon', waiter);
    const devA = deviceOf(a);
    const pending = devA.op('order.create', orderPayload(), {
      offline: true,
      at: new Date(Date.now() - 60_000),
    });
    // Nouveau téléphone : la session A est révoquée.
    const b = await loginToClub(t, 'horizon', waiter);
    const refused = await send(a, pending);
    expect(refused.status).toBe(401);
    expect(refused.code).toBe('SESSION_REPLACED');
    expect(
      (await t.admin.query('SELECT 1 FROM club.operation WHERE id = $1', [pending.id])).rowCount,
    ).toBe(0);
    // Retour sur l'ancien téléphone (mot de passe) : l'opération part, puis son renvoi est un simple rejeu.
    const a2 = await loginToClub(t, 'horizon', waiter, undefined, a.deviceId);
    const first = await send(a2, pending);
    expect(first.r?.status).toBe('applied');
    const again = await send(a2, pending);
    expect(again.r).toMatchObject({ status: 'applied', replay: true });
    expect((await send(b, deviceOf(b).op('order.create', orderPayload()))).code).toBe(
      'SESSION_REPLACED',
    );
  });
});

describe('appareil emprunté (S40)', () => {
  it('le collègue qui emprunte le téléphone n’agit qu’en son nom ; le titulaire déconnecté est refusé', async () => {
    const owner1 = await loginToClub(t, 'horizon', horizon.waiters[41]!);
    const pendingOfOwner = deviceOf(owner1).op('order.create', orderPayload(), { offline: true });
    expect((await call(t, 'POST', '/auth/logout', { token: owner1.accessToken })).status).toBe(204);
    expect((await call(t, 'GET', '/club', { token: owner1.accessToken })).status).toBe(401);
    // Le collègue se connecte sur le même téléphone.
    const borrower = await loginToClub(
      t,
      'horizon',
      horizon.waiters[42]!,
      undefined,
      owner1.deviceId,
    );
    const forged = await send(borrower, { ...pendingOfOwner, deviceSeq: 900 });
    expect(forged.status).toBe(403);
    expect(forged.code).toBe('AUTHOR_MISMATCH');
    await sendOk(borrower, deviceOf(borrower, 50).op('order.create', orderPayload()));
    // Le code court de l'appareil est celui de l'appareil, pas de la personne (D12).
    const reg = await t.admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM club.device_registration WHERE club_id = $1 AND device_id = $2',
      [horizon.id, owner1.deviceId],
    );
    expect(reg.rows[0]?.n).toBe(1);
  });
});

describe('révocation hors ligne (S76, D21)', () => {
  it('appareil perdu : saisies hors ligne reçues en quarantaine, saisies nouvelles bloquées, reconnexion refusée', async () => {
    const waiter = horizon.waiters[43]!;
    const s = await loginToClub(t, 'horizon', waiter);
    const dev = deviceOf(s);
    const offline = dev.op('order.create', orderPayload(), {
      offline: true,
      at: new Date(Date.now() - 120_000),
    });
    await sendOk(
      hm,
      hmDev.op('device.revoke', { deviceId: s.deviceId, reason: 'Téléphone perdu' }),
    );
    // Plus d'accès aux données…
    const read = await call(t, 'GET', '/club', { token: s.accessToken });
    expect(read.body.error?.code).toBe('SESSION_REVOKED');
    // … mais les saisies en attente sont reçues et mises en quarantaine, jamais supprimées.
    const drained = await send(s, offline);
    expect(drained.r).toMatchObject({ status: 'quarantined', errorCode: 'DEVICE_REVOKED' });
    const q = await t.admin.query('SELECT 1 FROM club.quarantine_item WHERE operation_id = $1', [
      offline.id,
    ]);
    expect(q.rowCount).toBe(1);
    const fresh = await send(s, dev.op('order.create', orderPayload()));
    expect(fresh.r).toMatchObject({ status: 'rejected', errorCode: 'DEVICE_REVOKED' });
    // Le rafraîchissement reste possible pour vider la boîte d'envoi, sans rouvrir l'accès.
    const r = await call(t, 'POST', '/auth/refresh', { body: { refreshToken: s.refreshToken } });
    expect(r.status).toBe(200);
    expect((await call(t, 'GET', '/club', { token: String(r.body['accessToken']) })).status).toBe(
      401,
    );
    // Reconnexion par mot de passe sur l'appareil révoqué : refusée.
    const p = person('horizon', waiter);
    const relog = await call(t, 'POST', '/auth/login', {
      body: { phone: p.phone, password: pw('mot-de-passe-de-test'), deviceId: s.deviceId },
    });
    expect(relog.body.error?.code).toBe('DEVICE_REVOKED');
  });

  it('membre retiré : plus d’accès au club ; ses saisies en attente sont conservées pour examen', async () => {
    const waiter = horizon.waiters[44]!;
    const s = await loginToClub(t, 'horizon', waiter);
    const dev = deviceOf(s);
    const offline = dev.op('order.create', orderPayload(), {
      offline: true,
      at: new Date(Date.now() - 60_000),
    });
    const o = await loginToClub(t, 'horizon', horizon.owner);
    await sendOk(
      o,
      deviceOf(o).op('member.remove', { memberId: waiter, reason: 'Fin de contrat' }),
    );
    expect((await call(t, 'GET', '/club', { token: s.accessToken })).status).toBe(404);
    const drained = await send(s, offline);
    expect(drained.r).toMatchObject({ status: 'quarantined', errorCode: 'MEMBER_INACTIVE' });
    const me = await call(t, 'GET', '/me', { token: s.accessToken });
    expect((me.body['clubs'] as { status: string }[])[0]?.status).toBe('left');
    expect(
      (
        await call(t, 'POST', '/session/club', {
          token: s.accessToken,
          body: { clubId: horizon.id },
        })
      ).status,
    ).toBe(404);
  });
});

describe('changement de rôle, missions temporaires et diagnostic des droits (0.10)', () => {
  it('le patron voit les droits effectifs et leur origine ; un serveur ne voit que les siens', async () => {
    const o = await loginToClub(t, 'horizon', horizon.owner);
    const w = await loginToClub(t, 'horizon', horizon.waiters[45]!);
    const mine = await call(t, 'GET', `/club/rights/${w.memberId}`, { token: w.accessToken });
    expect(mine.status).toBe(200);
    expect(
      (await call(t, 'GET', `/club/rights/${horizon.headManager}`, { token: w.accessToken }))
        .status,
    ).toBe(403);
    // Promotion par le patron (opération journalisée).
    await sendOk(
      o,
      deviceOf(o).op('member.role_change', {
        memberId: w.memberId,
        role: 'manager',
        reason: 'Promotion',
      }),
    );
    const diag = await call(t, 'GET', `/club/rights/${w.memberId}`, { token: o.accessToken });
    const rights = diag.body['rights'] as { key: string; status: string; origin: string }[];
    expect(diag.body['role']).toBe('manager');
    expect(rights).toHaveLength(161); // 153 lignes de la matrice v1 + D36, D41 (consignes et entitlements Pro), D46
    expect(rights.find((r) => r.key === 's59.compter_le_magasin')).toMatchObject({
      status: 'conditional',
    });
    expect(rights.find((r) => r.key === 's41.consolider_et_verrouiller_la_soiree')).toMatchObject({
      status: 'denied',
    });
    expect(rights.find((r) => r.key === 'd41.ecrire_une_consigne_prioritaire')).toMatchObject({
      status: 'allowed',
    });
  });

  it('mission de remplacement du gérant principal : visible pendant sa durée, aucun droit après', async () => {
    const o = await loginToClub(t, 'horizon', horizon.owner);
    const manager = horizon.managers[2]!;
    await sendOk(
      o,
      deviceOf(o, 100).op('mission.assign', {
        missionId: newId(),
        memberId: manager,
        kind: 'head_manager_replacement',
        nightId,
        validFrom: new Date(Date.now() - 60_000).toISOString(),
        validTo: new Date(Date.now() + 5 * 60_000).toISOString(),
        reason: 'Gérant principal en congé',
      }),
    );
    const key = 's41.consolider_et_verrouiller_la_soiree';
    const during = await call(t, 'GET', `/club/rights/${manager}`, { token: o.accessToken });
    expect(
      (during.body['rights'] as { key: string; status: string; origin: string }[]).find(
        (r) => r.key === key,
      ),
    ).toMatchObject({
      status: 'allowed',
      origin: 'mission de remplacement du gérant principal',
    });
    expect((during.body['missions'] as unknown[]).length).toBeGreaterThan(0);
    t.clock.offsetMs = 10 * 60_000; // mission échue, jeton d'accès encore valide (15 min)
    try {
      const after = await call(t, 'GET', `/club/rights/${manager}`, { token: o.accessToken });
      expect(
        (after.body['rights'] as { key: string; status: string }[]).find((r) => r.key === key)
          ?.status,
      ).toBe('denied');
      expect(after.body['missions']).toEqual([]);
    } finally {
      t.clock.offsetMs = 0;
    }
  });
});

describe('changement d’abonnement (Super Admin, D19, D22)', () => {
  const baobab = fx.clubs.baobab;
  let staffToken = '';
  beforeAll(async () => {
    const accountId = newId();
    const phone = '+224611000777';
    const secret = randomBytes(20);
    await t.admin.query(
      `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Facturation (fictif)', $2, true)`,
      [accountId, phone],
    );
    await t.admin.query(
      `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at) VALUES ($1, 'billing', $2, now())`,
      [accountId, seal(secret, `totp:${accountId}`)],
    );
    const { hashSecret } = await import('../src/crypto.ts');
    await t.admin.query('UPDATE platform.account SET password_hash = $2 WHERE id = $1', [
      accountId,
      await hashSecret(pw('facturation-noctis-1')),
    ]);
    const r = await call(t, 'POST', '/auth/login', {
      body: {
        phone,
        password: pw('facturation-noctis-1'),
        deviceId: newId(),
        totp: totpAt(secret, totpStep(Date.now())),
      },
    });
    staffToken = String(r.body['accessToken']);
  });

  it('Standard → Pro → Standard : l’action Pro suit la formule, y compris par la synchronisation', async () => {
    const o = await loginToClub(t, 'baobab', baobab.owner);
    const dev = deviceOf(o);
    const scheduled = () =>
      dev.op('price.set', {
        priceId: newId(),
        saleFormatId: baobab.products[0]!.formatId,
        priceFg: 17_000,
        validFrom: new Date(Date.now() + 86_400_000).toISOString(),
      });
    const refused = await send(o, scheduled());
    expect(refused.r).toMatchObject({ status: 'rejected', errorCode: 'RIGHT_DENIED' });
    const up = await call(t, 'POST', `/platform/clubs/${baobab.id}/subscription`, {
      token: staffToken,
      body: { plan: 'pro', reason: 'Passage à Pro demandé par le patron' },
    });
    expect(up.body).toMatchObject({ plan: 'pro', previous: 'standard' });
    await sendOk(o, scheduled());
    const down = await call(t, 'POST', `/platform/clubs/${baobab.id}/subscription`, {
      token: staffToken,
      body: { plan: 'standard', reason: 'Retour à Standard' },
    });
    expect(down.status).toBe(200);
    expect((await send(o, scheduled())).r?.errorCode).toBe('RIGHT_DENIED');
    const audit = await t.admin.query(
      "SELECT 1 FROM platform.platform_audit WHERE club_id = $1 AND action = 'subscription.plan'",
      [baobab.id],
    );
    expect(audit.rowCount).toBe(2);
    const events = await t.admin.query(
      "SELECT actor_account_id FROM platform.subscription_event WHERE club_id = $1 AND kind = 'plan_changed'",
      [baobab.id],
    );
    expect(
      events.rows.every((e: { actor_account_id: string | null }) => e.actor_account_id !== null),
    ).toBe(true);
  });

  it('un profil de plateforme ne lit aucune donnée métier d’un club', async () => {
    expect(
      (await call(t, 'GET', `/club/members/${baobab.owner}`, { token: staffToken })).status,
    ).toBe(409);
    expect(
      (await call(t, 'POST', '/session/club', { token: staffToken, body: { clubId: baobab.id } }))
        .status,
    ).toBe(404);
  });
});

describe('D33 : ce que chaque serveur détient et doit remettre à chaque comptoir', () => {
  it('encaissé → remis (en transit) → compté avec écart ; la facture du client reste payée', async () => {
    const w = await loginToClub(t, 'horizon', horizon.waiters[46]!);
    const dev = deviceOf(w);
    const order = orderPayload();
    await sendOk(w, dev.op('order.create', order));
    const line = order.lines[0]!;
    await sendOk(
      hm,
      hmDev.op('line.decide', { decisions: [{ lineId: line.lineId, accept: true }] }),
    );
    await sendOk(
      hm,
      hmDev.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId: line.lineId, qty: 1 }],
      }),
    );
    const price = horizon.products[0]!.priceFg;
    await sendOk(
      w,
      dev.op('payment.record', {
        paymentId: newId(),
        tabId: order.tab.tabId,
        method: 'cash',
        amountFg: price,
        allocations: [{ lineId: line.lineId, amountFg: price }],
      }),
    );
    const p1 = await call(t, 'GET', '/club/position', { token: w.accessToken });
    expect(p1.body).toMatchObject({ heldFg: price, inTransitFg: 0 });
    expect((p1.body['counters'] as unknown[])[0]).toMatchObject({
      counterId: counter.id,
      collectedFg: price,
      toHandOverFg: price,
    });
    const transferId = newId();
    await sendOk(
      w,
      dev.op('money.transfer.declare', {
        transferId,
        kind: 'cash_handover',
        nightId,
        toShiftId: shiftId,
        amountFg: price,
      }),
    );
    const p2 = await call(t, 'GET', '/club/position', { token: w.accessToken });
    expect(p2.body).toMatchObject({ heldFg: 0, inTransitFg: price });
    await sendOk(
      hm,
      hmDev.op('money.transfer.confirm', { transferId, amountReceivedFg: price - 1_000 }),
    );
    const p3 = await call(t, 'GET', '/club/position', { token: w.accessToken });
    expect((p3.body['counters'] as unknown[])[0]).toMatchObject({
      inTransitFg: 0,
      receivedFg: price - 1_000,
      varianceFg: -1_000,
      toHandOverFg: 0,
    });
    // L'écart reste au nom du serveur : la ligne du client n'est pas « dépayée ».
    const l = await t.admin.query<{ paid_fg: number }>(
      'SELECT paid_fg FROM club.order_line WHERE id = $1',
      [line.lineId],
    );
    expect(Number(l.rows[0]?.paid_fg)).toBe(price);
  });
});

describe('D34 : code d’accord calculé sur le téléphone du patron', () => {
  it('le PIN du patron remet la clé d’accord à SON téléphone ; le code accepté vaut pour une opération', async () => {
    const o = await loginToClub(t, 'horizon', horizon.owner);
    const pin = await call(t, 'POST', '/device/pin', {
      token: o.accessToken,
      body: { pin: '739164' },
    });
    const key = Buffer.from(String(pin.body['approvalKey']), 'base64url');
    expect(key.length).toBe(32);
    const w = await loginToClub(t, 'horizon', horizon.waiters[47]!);
    const dev = deviceOf(w);
    const order = orderPayload();
    await sendOk(w, dev.op('order.create', order));
    const line = order.lines[0]!;
    await sendOk(
      hm,
      hmDev.op('line.decide', { decisions: [{ lineId: line.lineId, accept: true }] }),
    );
    await sendOk(
      hm,
      hmDev.op('line.deliver', {
        deliveries: [{ deliveryId: newId(), lineId: line.lineId, qty: 1 }],
      }),
    );
    const opId = newId();
    const code = await approvalCode(key, {
      clubId: horizon.id,
      operationId: opId,
      permissionKey: 's25.accorder_un_credit',
      approverMemberId: horizon.owner,
      step: approvalStep(new Date()),
    });
    const r = await sendOk(
      w,
      dev.op(
        'credit.grant',
        {
          creditId: newId(),
          tabId: order.tab.tabId,
          customerName: 'Client fictif',
          authorization: { mode: 'code', by: horizon.owner, code },
          allocations: [{ lineId: line.lineId, amountFg: horizon.products[0]!.priceFg }],
        },
        { id: opId },
      ),
    );
    expect(r.status).toBe('applied');
    // Aucune trace du code dans les journaux techniques.
    expect(t.logs.join('\n')).not.toContain(code);
  });
});

describe('journaux techniques', () => {
  it('aucun jeton ni numéro de téléphone dans les journaux de ces scénarios', () => {
    const all = t.logs.join('\n');
    expect(all).not.toMatch(/n(at|rt|in)_[\w-]{20,}/);
    expect(all).not.toMatch(/\+224\d{9}/);
    expect(all).not.toContain(pw('mot-de-passe-de-test'));
    expect(all).not.toContain(pw('facturation-noctis-1'));
  });
});

// En dernier : ces connexions ferment les sessions des mêmes comptes ouvertes plus haut (session unique).
describe('D36 : qui consulte le diagnostic des droits', () => {
  it('D36 : patron, associé expressément autorisé, gérant principal pour son équipe (lecture seule)', async () => {
    const o = await loginToClub(t, 'horizon', horizon.owner);
    const hm = await loginToClub(t, 'horizon', horizon.headManager);
    const partner = await loginToClub(t, 'horizon', horizon.partners[0]!);
    const m = await loginToClub(t, 'horizon', horizon.managers[2]!);
    const see = async (s: ClubSession, target: string) =>
      (await call(t, 'GET', `/club/rights/${target}`, { token: s.accessToken })).status;
    // Gérant principal : ses serveurs et ses gérants, jamais le patron ni un associé.
    expect(await see(hm, horizon.waiters[40]!)).toBe(200);
    expect(await see(hm, horizon.managers[1]!)).toBe(200);
    expect(await see(hm, horizon.owner)).toBe(403);
    expect(await see(hm, horizon.partners[1]!)).toBe(403);
    // Un gérant ne consulte que les siens.
    expect(await see(m, horizon.waiters[40]!)).toBe(403);
    expect(await see(m, horizon.managers[2]!)).toBe(200);
    // Associé : refusé tant que le patron ne l'a pas expressément autorisé.
    expect(await see(partner, horizon.waiters[40]!)).toBe(403);
    await sendOk(
      o,
      deviceOf(o).op('permission.adjust', {
        adjustmentId: newId(),
        memberId: partner.memberId,
        permissionKey: 'd36.consulter_les_droits_d_un_membre',
        effect: 'grant',
        validFrom: new Date(Date.now() - 60_000).toISOString(),
        reason: 'Suivi de l’équipe',
      }),
    );
    expect(await see(partner, horizon.waiters[40]!)).toBe(200);
    expect(await see(o, horizon.partners[0]!)).toBe(200);
  });
});

describe('D42 — durée hors ligne pendant une soirée', () => {
  it('échéance = fin prévue de la soirée (06 h du lendemain) + 8 h, recalculée à chaque contact', async () => {
    t.clock.offsetMs = 0;
    const s = await loginToClub(t, 'horizon', horizon.headManager);
    const r = await call(t, 'POST', '/club/sync', {
      token: s.accessToken,
      body: { operations: [], cursor: null },
    });
    expect(r.status).toBe(200);
    const [night] = (
      await t.admin.query<{ d: string }>(
        'SELECT business_date::text AS d FROM club.night WHERE club_id = $1 AND id = $2',
        [horizon.id, nightId],
      )
    ).rows;
    const end = new Date(`${night!.d}T06:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    const now = Date.now();
    const expected = Math.max(end.getTime(), now) + 8 * 3_600_000;
    expect(Math.abs(Date.parse(r.body['offlineUntil'] as string) - expected)).toBeLessThan(10_000);
  });
});
