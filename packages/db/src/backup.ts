// Sauvegarde et restauration (étape 0.7) :
// - empreinte par table (nombre de lignes + MD5 ordonné) pour comparer deux bases ;
// - export d'un seul établissement (toutes ses lignes + dépendances plateforme) avec somme de contrôle,
//   et import dans une base migrée (déclencheurs suspendus le temps de la copie, puis contrôles).
import { createHash } from 'node:crypto';
import pg from 'pg';

export type Fingerprint = Record<string, { rows: number; md5: string }>;

async function clubTables(c: pg.ClientBase): Promise<string[]> {
  const r = await c.query<{ t: string }>(
    "SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'club' AND c.relkind = 'r' ORDER BY 1",
  );
  return r.rows.map((x) => x.t);
}

/** Empreinte de toutes les tables club (filtrées sur un établissement si demandé) et de la plateforme. */
export async function fingerprint(url: string, clubId?: string): Promise<Fingerprint> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const out: Fingerprint = {};
    const tables = [
      ...(await clubTables(c)).map((t) => `club.${t}`),
      ...(clubId
        ? []
        : [
            'platform.club',
            'platform.subscription',
            'platform.subscription_event',
            'platform.account',
          ]),
    ];
    for (const t of tables) {
      const where = clubId ? 'WHERE club_id = $1' : '';
      const r = await c.query<{ rows: number; md5: string }>(
        `SELECT count(*)::int AS rows, md5(coalesce(string_agg(h, '' ORDER BY h), '')) AS md5
           FROM (SELECT md5(x::text) AS h FROM ${t} x ${where}) s`,
        clubId ? [clubId] : [],
      );
      const row = r.rows[0];
      if (row) out[t] = row;
    }
    return out;
  } finally {
    await c.end();
  }
}

export interface ClubBundle {
  manifest: {
    format: 'noctis-club-export';
    version: 1;
    clubId: string;
    exportedAt: string;
    tables: Record<string, number>;
    sha256: string;
  };
  data: Record<string, unknown[]>;
}

const canonical = (data: Record<string, unknown[]>) =>
  JSON.stringify(
    Object.keys(data)
      .sort()
      .map((k) => [k, data[k]]),
  );

/** Export complet d'un établissement (S07/S80 : réversibilité) ; la somme de contrôle couvre toutes les lignes. */
export async function exportClub(adminUrl: string, clubId: string): Promise<ClubBundle> {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // instantané cohérent
    const data: Record<string, unknown[]> = {};
    for (const t of await clubTables(c)) {
      const r = await c.query<{ j: unknown }>(
        `SELECT to_jsonb(x) AS j FROM club.${t} x WHERE club_id = $1 ORDER BY to_jsonb(x)::text`,
        [clubId],
      );
      data[`club.${t}`] = r.rows.map((x) => x.j);
    }
    const plat: [string, string][] = [
      ['platform.club', 'SELECT to_jsonb(x) AS j FROM platform.club x WHERE id = $1'],
      [
        'platform.subscription',
        'SELECT to_jsonb(x) AS j FROM platform.subscription x WHERE club_id = $1',
      ],
      [
        'platform.subscription_event',
        'SELECT to_jsonb(x) AS j FROM platform.subscription_event x WHERE club_id = $1 ORDER BY id',
      ],
      [
        'platform.account',
        'SELECT to_jsonb(x) AS j FROM platform.account x WHERE id IN (SELECT account_id FROM club.member WHERE club_id = $1) ORDER BY id',
      ],
      [
        'platform.device',
        `SELECT to_jsonb(x) AS j FROM platform.device x WHERE id IN (
           SELECT device_id FROM club.operation WHERE club_id = $1 AND device_id IS NOT NULL
           UNION SELECT device_id FROM club.device_registration WHERE club_id = $1) ORDER BY id`,
      ],
    ];
    for (const [k, q] of plat)
      data[k] = (await c.query<{ j: unknown }>(q, [clubId])).rows.map((x) => x.j);
    await c.query('COMMIT');
    const tables = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
    return {
      manifest: {
        format: 'noctis-club-export',
        version: 1,
        clubId,
        exportedAt: new Date().toISOString(),
        tables,
        sha256: createHash('sha256').update(canonical(data)).digest('hex'),
      },
      data,
    };
  } finally {
    await c.end();
  }
}

/**
 * Import dans une base migrée et vide de cet établissement. La somme de contrôle est vérifiée avant toute écriture.
 * La copie se fait déclencheurs suspendus (les soldes et compteurs importés sont déjà justes) ; on vérifie ensuite
 * l'équilibre du registre et la cohérence des soldes.
 */
export async function importClub(adminUrl: string, bundle: ClubBundle): Promise<{ rows: number }> {
  const sha = createHash('sha256').update(canonical(bundle.data)).digest('hex');
  if (sha !== bundle.manifest.sha256)
    throw new Error('Export corrompu : somme de contrôle invalide');
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  let rows = 0;
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica');
    const order = [
      'platform.account',
      'platform.device',
      'platform.club',
      'platform.subscription',
      'platform.subscription_event',
      ...Object.keys(bundle.data).filter((k) => k.startsWith('club.')),
    ];
    for (const table of order) {
      const items = bundle.data[table] ?? [];
      if (items.length === 0) continue;
      const [schema, name] = table.split('.') as [string, string];
      const cols = (
        await c.query<{ column_name: string }>(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_generated = 'NEVER' ORDER BY ordinal_position",
          [schema, name],
        )
      ).rows.map((x) => `"${x.column_name}"`);
      const identity = (
        await c.query(
          "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND is_identity = 'YES'",
          [schema, name],
        )
      ).rowCount;
      await c.query(
        `INSERT INTO ${table} (${cols.join(', ')}) ${identity ? 'OVERRIDING SYSTEM VALUE' : ''}
         SELECT ${cols.join(', ')} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`,
        [JSON.stringify(items)],
      );
      rows += items.length;
    }
    // Contrôles après copie : registre équilibré et soldes égaux à la somme des écritures.
    const bad = await c.query(
      `SELECT 1 FROM club.ledger_entry e JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE e.club_id = $1 GROUP BY e.tx_id, a.unit, a.product_id HAVING sum(e.amount) <> 0
       UNION ALL
       SELECT 1 FROM club.ledger_balance b WHERE b.club_id = $1
          AND b.balance <> (SELECT coalesce(sum(amount), 0) FROM club.ledger_entry e WHERE e.club_id = b.club_id AND e.account_id = b.account_id)`,
      [bundle.manifest.clubId],
    );
    if (bad.rowCount) throw new Error('Import incohérent : registre déséquilibré');
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
  return { rows };
}
