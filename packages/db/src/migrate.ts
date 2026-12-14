// Exécuteur de migrations SQL (ADR 0008) : ordre lexical, une transaction par fichier,
// somme de contrôle SHA-256 ; une migration appliquée ne doit jamais changer.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { ROOT, adminUrl, localSecret, type Instance } from './config.ts';

export const MIGRATIONS_DIR = join(ROOT, 'packages', 'db', 'migrations');

export interface MigrationFile {
  version: string;
  name: string;
  sql: string;
  checksum: string;
}

export function migrationFiles(): MigrationFile[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((f) => {
      const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8').replace(/\r\n/g, '\n');
      return {
        version: f.slice(0, 4),
        name: f,
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    });
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
  ms: number;
}

/** Applique les migrations manquantes ; refuse toute migration déjà appliquée dont le contenu a changé. */
export async function migrate(url: string): Promise<MigrateResult> {
  const t0 = performance.now();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const applied: string[] = [];
  const skipped: string[] = [];
  try {
    await client.query('SET client_min_messages = warning');
    await client.query(`CREATE TABLE IF NOT EXISTS public.noctis_migration (
      version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(), duration_ms integer NOT NULL)`);
    await client.query('SELECT pg_advisory_lock(7428001)');
    const done = new Map(
      (
        await client.query<{ version: string; checksum: string }>(
          'SELECT version, checksum FROM public.noctis_migration',
        )
      ).rows.map((r) => [r.version, r.checksum]),
    );
    for (const m of migrationFiles()) {
      const known = done.get(m.version);
      if (known !== undefined) {
        if (known !== m.checksum)
          throw new Error(
            `Migration ${m.name} modifiée après application (somme de contrôle différente).`,
          );
        skipped.push(m.name);
        continue;
      }
      const t = performance.now();
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query(
          'INSERT INTO public.noctis_migration (version, name, checksum, duration_ms) VALUES ($1, $2, $3, $4)',
          [m.version, m.name, m.checksum, Math.round(performance.now() - t)],
        );
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Échec de ${m.name} : ${(e as Error).message}`, { cause: e });
      }
      applied.push(m.name);
    }
    // Mot de passe du rôle applicatif (local, jamais versionné) ; rôles propres à l'instance NOCTIS.
    const pw = localSecret('pg-app-password').replace(/'/g, "''");
    await client.query(`ALTER ROLE noctis_app PASSWORD '${pw}'`);
  } finally {
    await client.query('SELECT pg_advisory_unlock_all()').catch(() => undefined);
    await client.end();
  }
  return { applied, skipped, ms: Math.round(performance.now() - t0) };
}

async function main(): Promise<void> {
  const arg = process.argv[2] ?? 'dev';
  if (arg !== 'dev' && arg !== 'test') throw new Error('Instance : dev | test');
  const instance: Instance = arg;
  const r = await migrate(adminUrl(instance));
  console.info(
    `Migrations ${instance} : ${r.applied.length} appliquée(s), ${r.skipped.length} déjà en place (${r.ms} ms).`,
  );
  for (const a of r.applied) console.info(`  + ${a}`);
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
