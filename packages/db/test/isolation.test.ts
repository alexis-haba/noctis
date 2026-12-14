// Isolation entre établissements (invariant 2) : tests générés à partir du catalogue PostgreSQL,
// pour que toute nouvelle table soit couverte automatiquement.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Device,
  acceptAndDeliver,
  apply,
  fx,
  newId,
  openNight,
  pools,
  product,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const A = fx.clubs.baobab;
const B = fx.clubs.prestige;
let tables: string[] = [];
let nightA: Night;

beforeAll(async () => {
  tables = (
    await sql<{ t: string }>(
      admin,
      "SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'club' AND c.relkind = 'r' ORDER BY 1",
    )
  ).map((r) => r.t);
  // Des données dans les deux établissements (soirée, commandes, paiements, registre).
  nightA = await openNight(app, admin, A, 'Isolation A');
  const nightB = await openNight(app, admin, B, 'Isolation B');
  for (const n of [nightA, nightB]) {
    const w = new Device(n.club.id, n.club.waiters[1]!);
    const o = await quickOrder(app, n, w, { qty: 1 });
    await acceptAndDeliver(app, n, o.counterId, o.lineId, 1);
  }
});
afterAll(close);

async function asApp<T>(
  clubId: string | null,
  fn: (
    q: (
      text: string,
      p?: unknown[],
    ) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>,
  ) => Promise<T>,
): Promise<T> {
  const c = await app.connect();
  try {
    await c.query('BEGIN');
    if (clubId) await c.query("SELECT set_config('app.club_id', $1, true)", [clubId]);
    return await fn((text, p) => c.query(text, p));
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}

describe('méta-contrôles du schéma', () => {
  it('toutes les tables club ont club_id, la RLS activée ET forcée, et une politique', async () => {
    const bad = await sql(
      admin,
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'club' AND c.relkind = 'r'
          AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
            OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
            OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'club_id' AND NOT a.attisdropped))`,
    );
    expect(bad).toEqual([]);
    expect(tables.length).toBeGreaterThanOrEqual(47);
  });

  it('le rôle applicatif ne contourne pas la RLS, n’est pas propriétaire et n’a aucun DELETE', async () => {
    const [r] = await sql<{ rolbypassrls: boolean; rolsuper: boolean }>(
      admin,
      "SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'noctis_app'",
    );
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false });
    const owned = await sql(
      admin,
      "SELECT tablename FROM pg_tables WHERE tableowner = 'noctis_app'",
    );
    expect(owned).toEqual([]);
    const del = await sql(
      admin,
      "SELECT table_schema, table_name FROM information_schema.role_table_grants WHERE grantee = 'noctis_app' AND privilege_type IN ('DELETE', 'TRUNCATE')",
    );
    expect(del).toEqual([]);
  });

  it('chaque table club refuse la suppression physique (même pour l’administrateur)', async () => {
    const missing = await sql(
      admin,
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'club' AND c.relkind = 'r'
          AND NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                           WHERE t.tgrelid = c.oid AND p.proname IN ('forbid_delete', 'forbid_change') AND (t.tgtype & 8) <> 0)`,
    );
    expect(missing).toEqual([]);
  });
});

describe('accès croisé, table par table', () => {
  it('sans établissement courant : aucune ligne visible dans aucune table', async () => {
    await asApp(null, async (q) => {
      for (const t of tables) {
        const r = await q(`SELECT count(*)::int AS n FROM club.${t}`);
        expect(r.rows[0]?.['n'], t).toBe(0);
      }
    });
  });

  it('établissement A : seules ses lignes sont visibles, et il en possède', async () => {
    await asApp(A.id, async (q) => {
      for (const t of tables) {
        const r = await q(
          `SELECT count(*) FILTER (WHERE club_id <> $1)::int AS foreign, count(*)::int AS total FROM club.${t}`,
          [A.id],
        );
        expect(r.rows[0]?.['foreign'], t).toBe(0);
      }
      const own = await q('SELECT count(*)::int AS n FROM club.order_line');
      expect(own.rows[0]?.['n']).toBeGreaterThan(0);
    });
  });

  it('aucune mise à jour ne touche une ligne d’un autre établissement', async () => {
    await asApp(A.id, async (q) => {
      for (const t of [
        'member',
        'tab',
        'order_line',
        'night',
        'shift',
        'payment',
        'counter',
        'product',
      ]) {
        const r = await q(`UPDATE club.${t} SET club_id = club_id WHERE club_id = $1`, [B.id]);
        expect(r.rowCount, t).toBe(0);
      }
    });
  });

  it('aucune insertion ne peut viser un autre établissement (WITH CHECK)', async () => {
    await asApp(A.id, async (q) => {
      await q('SAVEPOINT s');
      await expect(
        q('INSERT INTO club.area (club_id, name) VALUES ($1, $2)', [B.id, 'Intrusion']),
      ).rejects.toMatchObject({ code: '42501' });
      await q('ROLLBACK TO SAVEPOINT s');
      await expect(
        q(`INSERT INTO club.audit_event (club_id, action, entity) VALUES ($1, 'x', 'y')`, [B.id]),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  it('le schéma platform ne montre que l’établissement courant', async () => {
    await asApp(A.id, async (q) => {
      const clubs = await q('SELECT id FROM platform.club');
      expect(clubs.rows.map((r) => r['id'])).toEqual([A.id]);
      const subs = await q('SELECT club_id FROM platform.subscription');
      expect(subs.rows.map((r) => r['club_id'])).toEqual([A.id]);
    });
  });

  it('une opération de A qui cite un objet de B est refusée (introuvable), sans fuite', async () => {
    const w = new Device(A.id, A.waiters[1]!);
    const r = await apply(
      app,
      w.op('order.create', {
        orderId: newId(),
        nightId: nightA.nightId,
        counterId: B.counters[0]!.id,
        tab: { tabId: newId(), isNew: true },
        lines: [{ lineId: newId(), saleFormatId: product(B, 'skol').formatId, qty: 1 }],
      }),
    );
    expect(r.status).toBe('rejected');
    expect(r.errorCode).toBe('NOT_FOUND');
    expect(JSON.stringify(r.result)).not.toContain(B.name);
  });

  it('une opération ne peut pas usurper un membre d’un autre établissement', async () => {
    const intruder = new Device(A.id, B.headManager);
    const r = await apply(app, intruder.op('night.end_service', { nightId: nightA.nightId }));
    expect(r, JSON.stringify(r)).toMatchObject({ status: 'rejected' });
  });
});
