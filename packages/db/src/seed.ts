// Seed des établissements fictifs D31 (étape 0.8). Données de référence insérées par l'administrateur ;
// stock initial saisi par le moteur d'opérations (comme en exploitation réelle).
import { permissions } from '@noctis/domain';
import pg from 'pg';
import { adminUrl, appUrl, type Instance } from './config.ts';
import { applyOperation } from './engine/apply.ts';
import { buildFixtures, detId, type FxClub, type Fixtures } from './fixtures.ts';
import { Device } from './ops.ts';
import { createPool } from './pool.ts';

const SINCE = '2026-01-01T00:00:00Z';
const ROLE_COLUMNS = ['owner', 'head_manager', 'manager', 'waiter'] as const;

export async function loadPermissionCeilings(c: pg.ClientBase, version = 'v1'): Promise<number> {
  const rows = permissions.MATRIX.flatMap((r) =>
    ROLE_COLUMNS.map((role) => [
      version,
      r.key,
      role,
      r.roles[role],
      r.plan === 'Pro' ? 'Pro' : 'Toutes',
    ]),
  );
  await c.query(
    `INSERT INTO platform.role_permission_ceiling (matrix_version, permission_key, role, cell, plan)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
     ON CONFLICT DO NOTHING`,
    [0, 1, 2, 3, 4].map((i) => rows.map((r) => r[i])),
  );
  return rows.length;
}

async function insertClub(c: pg.ClientBase, club: FxClub): Promise<void> {
  await c.query(
    `INSERT INTO platform.club (id, name, entry_regime, status, is_demo) VALUES ($1, $2, $3, 'active', true)`,
    [club.id, club.name, club.entryRegime],
  );
  await c.query(
    `INSERT INTO platform.subscription (club_id, plan, phase) VALUES ($1, $2, 'active')`,
    [club.id, club.plan],
  );
  for (const m of club.members) {
    await c.query(
      `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at) VALUES ($1, $2, $3, $4, $5)`,
      [club.id, m.id, m.person.accountId, m.person.name, SINCE],
    );
    await c.query(
      `INSERT INTO club.member_role_period (club_id, id, member_id, role, valid) VALUES ($1, $2, $3, $4, tstzrange($5, NULL))`,
      [club.id, detId(`role:${club.key}:${m.id}`), m.id, m.role, SINCE],
    );
  }
  // Associés : délégations explicites du patron (S02, D14) pour les consultations de direction.
  for (const p of club.partners) {
    for (const key of ['s34.modifier_les_prix_par_espace', 's55.lire_le_resultat_global']) {
      await c.query(
        `INSERT INTO club.permission_adjustment (club_id, member_id, permission_key, effect, valid, author_member_id, reason)
         VALUES ($1, $2, $3, 'grant', tstzrange($4, NULL), $5, 'Délégation du patron (seed D31)')`,
        [club.id, p, key, SINCE, club.owner],
      );
    }
  }
  // Mission magasin (S60) confiée à un serveur, désignée par le gérant principal.
  await c.query(
    `INSERT INTO club.mission (club_id, id, member_id, kind, valid, designated_by, reason)
     VALUES ($1, $2, $3, 'storeroom', tstzrange($4, NULL), $5, 'Magasinier (seed D31)')`,
    [club.id, detId(`mission:${club.key}:storeroom`), club.storekeeper, SINCE, club.headManager],
  );
  for (const [i, a] of club.areas.entries())
    await c.query('INSERT INTO club.area (club_id, id, name, sort) VALUES ($1, $2, $3, $4)', [
      club.id,
      a.id,
      a.name,
      i,
    ]);
  const vipArea = club.areas.find((a) => a.vip);
  if (!vipArea) throw new Error('Espace VIP manquant');
  await c.query(
    'INSERT INTO club.vip_section (club_id, id, area_id, name) VALUES ($1, $2, $3, $4)',
    [club.id, club.vipSectionId, vipArea.id, 'Carré VIP'],
  );
  await c.query(
    `INSERT INTO club.venue_table (club_id, id, area_id, vip_section_id, label, capacity)
     SELECT $1, t.id, t.area, t.vip, t.label, 6 FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[]) AS t(id, area, vip, label)`,
    [
      club.id,
      club.tables.map((t) => t.id),
      club.tables.map((t) => t.areaId),
      club.tables.map((t) => (t.vip ? club.vipSectionId : null)),
      club.tables.map((t) => t.label),
    ],
  );
  const salle = club.areas[0];
  for (const ct of club.counters) {
    await c.query(
      'INSERT INTO club.counter (club_id, id, name, default_area_id) VALUES ($1, $2, $3, $4)',
      [club.id, ct.id, ct.name, salle?.id ?? null],
    );
    await c.query(
      `INSERT INTO club.stock_location (club_id, id, kind, counter_id, name) VALUES ($1, $2, 'counter_shelf', $3, $4)`,
      [club.id, ct.shelfId, ct.id, `Étagère ${ct.name}`],
    );
  }
  for (const [i, s] of club.storerooms.entries())
    await c.query(
      `INSERT INTO club.stock_location (club_id, id, kind, name) VALUES ($1, $2, 'storeroom', $3)`,
      [club.id, s, `Magasin ${i + 1}`],
    );
  await c.query(
    `INSERT INTO club.money_account (club_id, id, kind, label) VALUES ($1, $2, 'safe', 'Coffre')`,
    [club.id, club.safeId],
  );
  await c.query(
    `INSERT INTO club.money_account (club_id, id, kind, label, official_number) VALUES ($1, $2, 'mobile_money', 'Orange Money', '+224600999999')`,
    [club.id, club.mobileMoneyId],
  );
  for (const p of club.products) {
    await c.query(
      `INSERT INTO club.product (club_id, id, name, category) VALUES ($1, $2, $3, $4)`,
      [club.id, p.id, p.name, p.category],
    );
    await c.query(
      `INSERT INTO club.sale_format (club_id, id, product_id, label, kind, units_out) VALUES ($1, $2, $3, $4, 'unit', 1)`,
      [club.id, p.formatId, p.id, p.name],
    );
    await c.query(
      `INSERT INTO club.price (club_id, id, sale_format_id, price_fg, valid_from) VALUES ($1, $2, $3, $4, $5)`,
      [club.id, detId(`price:${club.key}:${p.key}:base`), p.formatId, p.priceFg, SINCE],
    );
    await c.query(
      `INSERT INTO club.price (club_id, id, sale_format_id, vip_section_id, price_fg, valid_from) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        club.id,
        detId(`price:${club.key}:${p.key}:vip`),
        p.formatId,
        club.vipSectionId,
        p.vipPriceFg,
        SINCE,
      ],
    );
  }
}

export interface SeedResult {
  fixtures: Fixtures;
  created: boolean;
  /** Opérations du seed appliquées lors de cet appel (les autres étaient déjà là : rejouées à l'identique). */
  added: number;
  ms: number;
}

/**
 * Seed déterministe (D31). Sur une base déjà remplie, seule la phase « opérations » est rejouée : chaque
 * opération a un identifiant fixe, donc ce qui existe est rejoué à l'identique (aucun doublon, rien d'effacé)
 * et ce qui manque est ajouté. C'est ainsi qu'une base de développement plus ancienne reçoit les affectations
 * de stock (étape 0.10) sans être recréée.
 */
export async function seed(admin: string, app: string): Promise<SeedResult> {
  const t0 = performance.now();
  const fx = buildFixtures();
  const created = await baseRows(admin, fx);
  const added = await seedOperations(app, fx);
  return { fixtures: fx, created, added, ms: Math.round(performance.now() - t0) };
}

/** Données de référence (administrateur), seulement si la base est vide. Renvoie vrai si elles ont été créées. */
async function baseRows(admin: string, fx: Fixtures): Promise<boolean> {
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  try {
    await loadPermissionCeilings(c);
    const exists = await c.query('SELECT 1 FROM platform.club WHERE id = $1', [fx.clubs.baobab.id]);
    if (exists.rowCount) return false;
    await c.query('BEGIN');
    await c.query(
      `INSERT INTO platform.account (id, display_name, phone_e164, is_demo)
       SELECT id, name, phone, true FROM unnest($1::uuid[], $2::text[], $3::text[]) AS t(id, name, phone)`,
      [
        fx.people.map((p) => p.accountId),
        fx.people.map((p) => p.name),
        fx.people.map((p) => p.phone),
      ],
    );
    for (const club of Object.values(fx.clubs)) await insertClub(c, club);
    await c.query('COMMIT');
    return true;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

/** Opérations initiales (affectations de stock, stock d'ouverture) ; renvoie le nombre d'opérations ajoutées. */
async function seedOperations(app: string, fx: Fixtures): Promise<number> {
  let added = 0;
  const pool = createPool(app, 4);
  try {
    for (const club of Object.values(fx.clubs)) {
      const dev = new Device(club.id, club.headManager, detId(`device:${club.key}:seed`));
      const at = new Date('2026-01-01T12:00:00Z');
      // Affectations de stock (étape 0.10) : le gérant principal sur tous les emplacements ; chaque gérant
      // sur l'étagère de son comptoir et les magasins. Désignées par le patron.
      const ownerDev = new Device(club.id, club.owner, detId(`device:${club.key}:seed-owner`));
      const assignments = [
        ...[...club.storerooms, ...club.counters.map((ct) => ct.shelfId)].map((loc) => ({
          member: club.headManager,
          loc,
        })),
        ...club.counters
          .filter((ct) => ct.holder !== club.headManager)
          .flatMap((ct) =>
            [ct.shelfId, ...club.storerooms].map((loc) => ({ member: ct.holder, loc })),
          ),
      ];
      for (const a of assignments) {
        const key = `${club.key}:${a.member}:${a.loc}`;
        const res = await applyOperation(
          pool,
          ownerDev.op(
            'stock.assign',
            {
              assignmentId: detId(`stock-assignment:${key}`),
              memberId: a.member,
              locationId: a.loc,
              validFrom: new Date(SINCE).toISOString(),
              reason: 'Affectation initiale (seed D31)',
            },
            { at, id: detId(`op:stock-assign:${key}`) },
          ),
        );
        if (res.status !== 'applied')
          throw new Error(`Affectation refusée (${club.key}) : ${res.errorCode ?? '?'}`);
        if (!res.replay) added++;
      }
      const receipts = [
        ...club.storerooms.map((loc, i) => ({
          loc,
          key: `storeroom${i}`,
          qty: (p: FxClub['products'][number]) => p.initialStoreroom,
        })),
        ...club.counters.map((ct, i) => ({
          loc: ct.shelfId,
          key: `counter${i}`,
          qty: (p: FxClub['products'][number]) => p.initialCounter,
        })),
      ];
      for (const r of receipts) {
        const res = await applyOperation(
          pool,
          dev.op(
            'stock.receive',
            {
              receiptId: detId(`receipt:${club.key}:${r.key}`),
              locationId: r.loc,
              lines: club.products.map((p) => ({
                productId: p.id,
                qty: r.qty(p),
                unitCostFg: p.unitCostFg,
              })),
            },
            { at, id: detId(`op:receipt:${club.key}:${r.key}`) },
          ),
        );
        if (res.status !== 'applied')
          throw new Error(
            `Stock initial refusé (${club.key}) : ${res.errorCode ?? '?'} ${JSON.stringify(res.result)}`,
          );
        if (!res.replay) added++;
      }
    }
  } finally {
    await pool.end();
  }
  return added;
}

async function main(): Promise<void> {
  const arg = process.argv[2] ?? 'dev';
  if (arg !== 'dev' && arg !== 'test') throw new Error('Instance : dev | test');
  const instance: Instance = arg;
  const r = await seed(adminUrl(instance), appUrl(instance));
  const counts = Object.values(r.fixtures.clubs).map(
    (c) =>
      `${c.name} : ${c.members.length} membres, ${c.tables.length} tables, ${c.counters.length} comptoirs`,
  );
  console.info(
    r.created
      ? `Seed ${instance} créé (${r.ms} ms)`
      : `Seed ${instance} déjà en place : ${r.added} opération(s) manquante(s) ajoutée(s), rien d'effacé (${r.ms} ms)`,
  );
  for (const l of counts) console.info(`  ${l}`);
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
