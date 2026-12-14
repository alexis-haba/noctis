// Restauration (étape 0.7) : sauvegarde complète pg_dump → pg_restore, puis export/import d'un établissement.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportClub, fingerprint, importClub } from '../src/backup.ts';
import { adminUrl, appUrl, instancePort, localSecret, pgBin } from '../src/config.ts';
import { migrate } from '../src/migrate.ts';
import { applyOperation } from '../src/engine/apply.ts';
import { createPool } from '../src/pool.ts';
import {
  Device,
  acceptAndDeliver,
  fx,
  newId,
  ok,
  openNight,
  pools,
  quickOrder,
} from './helpers.ts';

const { app, admin, close } = pools();
const dir = mkdtempSync(join(tmpdir(), 'noctis-restore-'));
const env = { ...process.env, PGPASSWORD: localSecret('pg-admin-password') };
const conn = ['-h', '127.0.0.1', '-p', instancePort('test'), '-U', 'noctis_admin'];

async function recreate(db: string): Promise<void> {
  const c = new pg.Client({ connectionString: adminUrl('test', 'postgres') });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await c.query(`CREATE DATABASE ${db} TEMPLATE template0 ENCODING 'UTF8'`);
  await c.end();
}

beforeAll(async () => {
  // Données réelles de service dans les deux établissements de la même personne (Prestige et Horizon).
  for (const club of [fx.clubs.prestige, fx.clubs.horizon]) {
    const n = await openNight(app, admin, club, 'Avant sauvegarde');
    const w = new Device(club.id, club.waiters[8]!);
    const o = await quickOrder(app, n, w, { qty: 2 });
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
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
  }
});
afterAll(async () => {
  await close();
  rmSync(dir, { recursive: true, force: true });
});

describe('sauvegarde complète', () => {
  it('pg_dump puis pg_restore redonne une base identique, isolée et utilisable', async () => {
    const file = join(dir, 'noctis_test.dump');
    const t0 = performance.now();
    const dump = spawnSync(pgBin('pg_dump'), [...conn, '-d', 'noctis_test', '-Fc', '-f', file], {
      env,
      encoding: 'utf8',
    });
    expect(dump.status, dump.stderr).toBe(0);
    await recreate('noctis_restore_check');
    const restore = spawnSync(
      pgBin('pg_restore'),
      [...conn, '-d', 'noctis_restore_check', '--exit-on-error', file],
      { env, encoding: 'utf8' },
    );
    expect(restore.status, restore.stderr).toBe(0);
    const ms = Math.round(performance.now() - t0);
    console.info(`[restauration] sauvegarde + restauration complètes : ${ms} ms`);

    const before = await fingerprint(adminUrl('test'));
    const after = await fingerprint(adminUrl('test', 'noctis_restore_check'));
    expect(after).toEqual(before);

    // La base restaurée garde l'isolation et accepte de nouvelles opérations (idempotence comprise).
    const pool = createPool(appUrl('test', 'noctis_restore_check'), 2);
    try {
      const c = await pool.connect();
      const visible = await c.query('SELECT count(*)::int AS n FROM club.member');
      c.release();
      expect(visible.rows[0]).toEqual({ n: 0 });
      const club = fx.clubs.prestige;
      const gp = new Device(club.id, club.headManager);
      const restoredAdmin = new pg.Client({
        connectionString: adminUrl('test', 'noctis_restore_check'),
      });
      await restoredAdmin.connect();
      const nightId = (
        await restoredAdmin.query<{ id: string }>(
          "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
          [club.id],
        )
      ).rows[0]?.id;
      await restoredAdmin.end();
      expect(nightId).toBeDefined();
      const op = gp.op('night.end_service', { nightId });
      const r1 = await applyOperation(pool, op);
      const r2 = await applyOperation(pool, op);
      expect(r1.status).toBe('applied');
      expect(r2).toMatchObject({ status: 'applied', replay: true });
    } finally {
      await pool.end();
    }
  });
});

describe('export et import d’un seul établissement', () => {
  it('export avec somme de contrôle → import dans une base neuve : lignes identiques, autres clubs absents', async () => {
    const club = fx.clubs.horizon;
    const t0 = performance.now();
    const bundle = await exportClub(adminUrl('test'), club.id);
    await recreate('noctis_import_check');
    await migrate(adminUrl('test', 'noctis_import_check'));
    const res = await importClub(adminUrl('test', 'noctis_import_check'), bundle);
    console.info(
      `[export/import] ${club.name} : ${res.rows} lignes en ${Math.round(performance.now() - t0)} ms`,
    );
    expect(await fingerprint(adminUrl('test', 'noctis_import_check'), club.id)).toEqual(
      await fingerprint(adminUrl('test'), club.id),
    );
    const other = await fingerprint(adminUrl('test', 'noctis_import_check'), fx.clubs.prestige.id);
    expect(Object.values(other).every((t) => t.rows === 0)).toBe(true);
  });

  it('un export altéré est refusé avant toute écriture', async () => {
    const bundle = await exportClub(adminUrl('test'), fx.clubs.baobab.id);
    const members = bundle.data['club.member'] ?? [];
    expect(members.length).toBeGreaterThan(0);
    const tampered = { ...bundle, data: { ...bundle.data, 'club.member': members.slice(1) } };
    await recreate('noctis_import_check');
    await migrate(adminUrl('test', 'noctis_import_check'));
    await expect(importClub(adminUrl('test', 'noctis_import_check'), tampered)).rejects.toThrow(
      /somme de contrôle/,
    );
  });
});
