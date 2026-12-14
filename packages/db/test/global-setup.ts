import pg from 'pg';
import { adminUrl, appUrl } from '../src/config.ts';
import { migrate } from '../src/migrate.ts';
import { seed } from '../src/seed.ts';

/** Recrée noctis_test, applique les migrations et le seed D31. */
export default async function setup(): Promise<void> {
  const c = new pg.Client({ connectionString: adminUrl('test', 'postgres') });
  try {
    await c.connect();
  } catch {
    throw new Error('Instance de test injoignable : lancer « pnpm db:up » (port 55433).');
  }
  await c.query('DROP DATABASE IF EXISTS noctis_test WITH (FORCE)');
  await c.query("CREATE DATABASE noctis_test TEMPLATE template0 ENCODING 'UTF8'");
  await c.end();
  await migrate(adminUrl('test'));
  await seed(adminUrl('test'), appUrl('test'));
}
