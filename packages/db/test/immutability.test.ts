// Aucune modification silencieuse d'une opération financière validée (invariant 4).
// Les gardes sont dans la base : elles s'appliquent même à l'administrateur.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { adminUrl } from '../src/config.ts';
import { migrate } from '../src/migrate.ts';
import {
  Device,
  acceptAndDeliver,
  fx,
  newId,
  ok,
  openNight,
  pools,
  quickOrder,
  sql,
  type Night,
} from './helpers.ts';

const { app, admin, close } = pools();
const club = fx.clubs.baobab;
let n: Night;
let lineId = '';
let paymentId = '';

beforeAll(async () => {
  n = await openNight(app, admin, club, 'Immuabilité');
  const w = new Device(club.id, club.waiters[2]!);
  const o = await quickOrder(app, n, w, { qty: 2 });
  await acceptAndDeliver(app, n, o.counterId, o.lineId, 2);
  paymentId = newId();
  await ok(
    app,
    w.op('payment.record', {
      paymentId,
      tabId: o.tabId,
      method: 'cash',
      amountFg: o.amountFg,
      allocations: [{ lineId: o.lineId, amountFg: o.amountFg }],
    }),
  );
  lineId = o.lineId;
});
afterAll(close);

const refused = (p: Promise<unknown>) => expect(p).rejects.toThrow(/NOCTIS_(IMMUTABLE|NO_DELETE)/);

describe('écritures confirmées non modifiables', () => {
  it('registre : ni UPDATE ni DELETE sur ledger_entry, ledger_tx, ledger_account', async () => {
    await refused(
      sql(admin, 'UPDATE club.ledger_entry SET amount = amount + 1 WHERE club_id = $1', [club.id]),
    );
    await refused(sql(admin, 'DELETE FROM club.ledger_entry WHERE club_id = $1', [club.id]));
    await refused(sql(admin, "UPDATE club.ledger_tx SET memo = 'x' WHERE club_id = $1", [club.id]));
    await refused(
      sql(admin, "UPDATE club.ledger_account SET dim_key = 'x' WHERE club_id = $1", [club.id]),
    );
  });

  it('journal d’opérations, audit et prix : figés', async () => {
    await refused(
      sql(admin, "UPDATE club.operation SET status = 'rejected' WHERE club_id = $1", [club.id]),
    );
    await refused(sql(admin, 'DELETE FROM club.operation WHERE club_id = $1', [club.id]));
    await refused(sql(admin, 'UPDATE club.price SET price_fg = 1 WHERE club_id = $1', [club.id]));
  });

  it('un paiement confirmé ne change plus (montant, statut)', async () => {
    await refused(sql(admin, 'UPDATE club.payment SET amount_fg = 1 WHERE id = $1', [paymentId]));
    await refused(
      sql(admin, "UPDATE club.payment SET status = 'rejected', reject_reason = 'x' WHERE id = $1", [
        paymentId,
      ]),
    );
  });

  it('ligne : prix figé, compteurs qui ne reculent pas', async () => {
    await refused(
      sql(admin, 'UPDATE club.order_line SET unit_price_fg = 1 WHERE id = $1', [lineId]),
    );
    await refused(sql(admin, 'UPDATE club.order_line SET paid_fg = 0 WHERE id = $1', [lineId]));
    await refused(
      sql(admin, 'UPDATE club.order_line SET delivered_qty = 0 WHERE id = $1', [lineId]),
    );
  });

  it('équilibre du registre vérifié au COMMIT (transaction déséquilibrée refusée)', async () => {
    const c = await admin.connect();
    try {
      await c.query('BEGIN');
      const [acc] = (
        await c.query<{ id: string }>(
          "SELECT id FROM club.ledger_account WHERE club_id = $1 AND kind = 'sales' LIMIT 1",
          [club.id],
        )
      ).rows;
      const [tx] = (
        await c.query<{ id: string }>(
          "INSERT INTO club.ledger_tx (club_id, kind, occurred_at) VALUES ($1, 'test', now()) RETURNING id",
          [club.id],
        )
      ).rows;
      await c.query(
        'INSERT INTO club.ledger_entry (club_id, tx_id, account_id, amount) VALUES ($1, $2, $3, 1000)',
        [club.id, tx?.id, acc?.id],
      );
      await expect(c.query('COMMIT')).rejects.toThrow(/NOCTIS_LEDGER_UNBALANCED/);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  });

  it('un compte non négatif ne passe jamais sous zéro (dernier rempart)', async () => {
    const c = await admin.connect();
    try {
      await c.query('BEGIN');
      const [free] = (
        await c.query<{ id: string; balance: number }>(
          `SELECT a.id, b.balance FROM club.ledger_account a JOIN club.ledger_balance b ON b.club_id = a.club_id AND b.account_id = a.id
          WHERE a.club_id = $1 AND a.kind = 'stock_free' LIMIT 1`,
          [club.id],
        )
      ).rows;
      const [ext] = (
        await c.query<{ id: string }>(
          "SELECT id FROM club.ledger_account WHERE club_id = $1 AND kind = 'stock_external' AND product_id = (SELECT product_id FROM club.ledger_account WHERE id = $2)",
          [club.id, free?.id],
        )
      ).rows;
      const [tx] = (
        await c.query<{ id: string }>(
          "INSERT INTO club.ledger_tx (club_id, kind, occurred_at) VALUES ($1, 'test', now()) RETURNING id",
          [club.id],
        )
      ).rows;
      await expect(
        c.query(
          'INSERT INTO club.ledger_entry (club_id, tx_id, account_id, amount) VALUES ($1, $2, $3, $4), ($1, $2, $5, $6)',
          [
            club.id,
            tx?.id,
            free?.id,
            -((free?.balance ?? 0) + 1),
            ext?.id,
            (free?.balance ?? 0) + 1,
          ],
        ),
      ).rejects.toMatchObject({ constraint: 'ledger_balance_non_negative' });
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('l’identité d’une soirée ne change pas', async () => {
    await refused(
      sql(admin, "UPDATE club.night SET business_date = '2020-01-01' WHERE id = $1", [n.nightId]),
    );
  });
});

describe('structure', () => {
  it('une clé étrangère ne peut pas relier deux établissements (clés composites)', async () => {
    const other = fx.clubs.prestige;
    await expect(
      sql(
        admin,
        'INSERT INTO club.sale_format (club_id, product_id, label, kind, units_out) VALUES ($1, $2, $3, $4, 1)',
        [club.id, other.products[0]!.id, 'Format croisé', 'unit'],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('D14 : un ajustement au-delà du plafond du rôle est refusé ; une case « Sur accord » est accordable', async () => {
    const insert = (member: string, key: string) =>
      sql(
        admin,
        `INSERT INTO club.permission_adjustment (club_id, member_id, permission_key, effect, valid, author_member_id, reason)
         VALUES ($1, $2, $3, 'grant', tstzrange(now(), NULL), $4, 'Test plafond')`,
        [club.id, member, key, club.owner],
      );
    await expect(insert(club.waiters[0]!, 's34.modifier_les_prix_par_espace')).rejects.toThrow(
      /NOCTIS_RIGHT_CEILING/,
    );
    await expect(insert(club.waiters[0]!, 's24.saisir_une_depense')).resolves.toBeDefined();
  });

  it('une ligne d’audit ne peut être ni modifiée ni supprimée', async () => {
    const [a] = await sql<{ id: string }>(
      admin,
      "INSERT INTO club.audit_event (club_id, action, entity) VALUES ($1, 'test', 'test') RETURNING id",
      [club.id],
    );
    await refused(sql(admin, "UPDATE club.audit_event SET action = 'x' WHERE id = $1", [a!.id]));
    await refused(sql(admin, 'DELETE FROM club.audit_event WHERE id = $1', [a!.id]));
  });
});

describe('migrations', () => {
  it('une migration déjà appliquée dont le contenu change est refusée', async () => {
    const c = new pg.Client({ connectionString: adminUrl('test') });
    await c.connect();
    try {
      await c.query(
        "UPDATE public.noctis_migration SET checksum = 'altérée' WHERE version = '0001'",
      );
      await expect(migrate(adminUrl('test'))).rejects.toThrow(/modifiée après application/);
    } finally {
      await c.query("UPDATE public.noctis_migration SET checksum = $1 WHERE version = '0001'", [
        (await import('../src/migrate.ts')).migrationFiles()[0]?.checksum,
      ]);
      await c.end();
    }
    const again = await migrate(adminUrl('test'));
    expect(again.applied).toEqual([]);
  });
});
