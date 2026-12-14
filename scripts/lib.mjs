// Utilitaires partagés par les scripts d'environnement NOCTIS.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LOCAL = join(ROOT, '.local');

/** Lit .env (s'il existe) puis l'environnement ; l'environnement l'emporte. */
export function loadEnv() {
  const env = {
    NOCTIS_DB_BACKEND: 'auto',
    NOCTIS_PG_DEV_PORT: '55432',
    NOCTIS_PG_TEST_PORT: '55433',
    NOCTIS_REDIS_PORT: '56379',
    NOCTIS_API_PORT: '3180',
    NOCTIS_WEB_PORT: '5180',
    NOCTIS_LAB_PORT: '5190',
    NOCTIS_PG_BIN: 'C:/Program Files/PostgreSQL/18/bin',
  };
  const file = join(ROOT, '.env');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*([^#]*?)\s*(#.*)?$/.exec(line);
      if (m) env[m[1]] = m[2];
    }
  }
  for (const k of Object.keys(env)) if (process.env[k]) env[k] = process.env[k];
  return env;
}
