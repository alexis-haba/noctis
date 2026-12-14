import { adminUrl, appUrl, migrate, seed } from '@noctis/db';
import pg from 'pg';

export const API_TEST_DB = 'noctis_api_test';

/** Recrée la base de test de l'API, applique les migrations et le seed D31. */
export default async function setup(): Promise<void> {
  const c = new pg.Client({ connectionString: adminUrl('test', 'postgres') });
  try {
    await c.connect();
  } catch {
    throw new Error('Instance de test injoignable : lancer « pnpm db:up » (port 55433).');
  }
  await c.query(`DROP DATABASE IF EXISTS ${API_TEST_DB} WITH (FORCE)`);
  await c.query(`CREATE DATABASE ${API_TEST_DB} TEMPLATE template0 ENCODING 'UTF8'`);
  await c.end();
  await migrate(adminUrl('test', API_TEST_DB));
  await seed(adminUrl('test', API_TEST_DB), appUrl('test', API_TEST_DB));
}
