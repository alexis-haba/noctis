// D64 (A2) : maintenance programmée par le Super Admin, lue par les appareils, distincte d'une coupure.
import { seal } from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpAt, totpStep } from '../src/crypto.ts';
import {
  call,
  fx,
  loginToClub,
  newId,
  pw,
  setPassword,
  startApp,
  type TestApp,
} from './helpers.ts';

let t: TestApp;
const accountId = newId();
const phone = '+224611350064';
const secret = randomBytes(20);
let sa = '';
const opened: string[] = [];

beforeAll(async () => {
  t = await startApp();
  await t.admin.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, 'Super Admin (fictif)', $2, true)`,
    [accountId, phone],
  );
  await t.admin.query(
    `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
     VALUES ($1, 'owner', $2, now())`,
    [accountId, seal(secret, `totp:${accountId}`)],
  );
  const pass = pw('super-admin-d64');
  await setPassword(t, accountId, pass);
  const r = await call(t, 'POST', '/auth/login', {
    body: { phone, password: pass, deviceId: newId(), totp: totpAt(secret, totpStep(Date.now())) },
  });
  sa = String(r.body['accessToken']);
});

afterAll(async () => {
  // Jamais de maintenance laissée ouverte pour les fichiers suivants.
  for (const id of opened)
    await call(t, 'POST', `/platform/maintenance/${id}/end`, {
      token: sa,
      body: { reason: 'Fin du test' },
    });
  await t.close();
});

const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe('maintenance programmée (D64)', () => {
  it('annoncée, puis en cours : routes métier en 503 « MAINTENANCE » ; connexion et état restent lisibles', async () => {
    const waiter = await loginToClub(t, 'horizon', fx.clubs.horizon.waiters[30]!);
    const before = await call(t, 'GET', '/status');
    expect(before.status).toBe(200);
    expect((before.body['maintenance'] as { active: unknown }).active).toBeNull();

    // Réservée au Super Admin, avec motif et message ; journalisée.
    const denied = await call(t, 'POST', '/platform/maintenance', {
      token: waiter.accessToken,
      body: { reason: 'x', message: 'y', startsAt: iso(0), endsAt: iso(60_000) },
    });
    expect(denied.status).toBeGreaterThanOrEqual(403);
    const bad = await call(t, 'POST', '/platform/maintenance', {
      token: sa,
      body: { reason: 'Migration', message: 'Mise à jour', startsAt: iso(0), endsAt: iso(-1) },
    });
    expect(bad.status).toBe(400);

    const later = await call(t, 'POST', '/platform/maintenance', {
      token: sa,
      body: {
        reason: 'Mise à jour du serveur',
        message: 'Mise à jour de NOCTIS : retour prévu à 05 h.',
        startsAt: iso(3_600_000),
        endsAt: iso(7_200_000),
      },
    });
    expect(later.status).toBe(201);
    opened.push(String(later.body['id']));
    const announced = (await call(t, 'GET', '/status')).body['maintenance'] as {
      active: unknown;
      upcoming: { message: string } | null;
    };
    expect(announced.active).toBeNull();
    expect(announced.upcoming?.message).toContain('Mise à jour');
    // Annoncée seulement : le service continue.
    expect((await call(t, 'GET', '/club', { token: waiter.accessToken })).status).toBe(200);

    // Chevauchement refusé.
    const overlap = await call(t, 'POST', '/platform/maintenance', {
      token: sa,
      body: {
        reason: 'Doublon',
        message: 'Doublon',
        startsAt: iso(3_000_000),
        endsAt: iso(4_000_000),
      },
    });
    expect(overlap.status).toBe(409);

    const now = await call(t, 'POST', '/platform/maintenance', {
      token: sa,
      body: {
        reason: 'Correctif urgent',
        message: 'Maintenance en cours : vos saisies restent sur le téléphone.',
        startsAt: iso(-1_000),
        endsAt: iso(600_000),
      },
    });
    expect(now.status).toBe(201);
    const id = String(now.body['id']);
    opened.push(id);

    const info = await call(t, 'GET', '/club', { token: waiter.accessToken });
    expect(info.status).toBe(503);
    expect(info.body.error?.code).toBe('MAINTENANCE');
    expect(info.body.error?.message).toContain('Maintenance en cours');
    expect(info.body.error).toHaveProperty('endsAt');
    const sync = await call(t, 'POST', '/club/sync', {
      token: waiter.accessToken,
      body: { operations: [], cursor: null },
    });
    expect(sync.body.error?.code).toBe('MAINTENANCE');
    const status = (await call(t, 'GET', '/status')).body['maintenance'] as {
      active: { id: string } | null;
    };
    expect(status.active?.id).toBe(id);
    // Le Super Admin garde la main.
    const list = await call(t, 'GET', '/platform/maintenance', { token: sa });
    expect((list.body['rows'] as { id: string }[]).map((r) => r.id)).toContain(id);

    // Clôture avec motif : le service reprend ; la fenêtre reste dans l'historique ; double clôture refusée.
    const end = await call(t, 'POST', `/platform/maintenance/${id}/end`, {
      token: sa,
      body: { reason: 'Correctif déployé' },
    });
    expect(end.status).toBe(200);
    expect((await call(t, 'GET', '/club', { token: waiter.accessToken })).status).toBe(200);
    const again = await call(t, 'POST', `/platform/maintenance/${id}/end`, {
      token: sa,
      body: { reason: 'Encore' },
    });
    expect(again.status).toBe(409);
    const audit = await t.admin.query<{ action: string }>(
      `SELECT action FROM platform.platform_audit WHERE target_type = 'maintenance' AND target_id = $1 ORDER BY at`,
      [id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['maintenance.schedule', 'maintenance.end']);
    await expect(
      t.admin.query(`UPDATE platform.maintenance SET message = 'x' WHERE id = $1`, [id]),
    ).rejects.toThrow();
  });
});
