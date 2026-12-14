// Connexions aux instances NOCTIS (D30) : ports et mots de passe locaux, jamais versionnés (.local/secrets).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LOCAL = join(ROOT, '.local');

export type Instance = 'dev' | 'test';

function readEnv(): Record<string, string> {
  const env: Record<string, string> = { NOCTIS_PG_DEV_PORT: '55432', NOCTIS_PG_TEST_PORT: '55433' };
  const file = join(ROOT, '.env');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*([^#]*?)\s*(#.*)?$/.exec(line);
      if (m?.[1] !== undefined && m[2] !== undefined) env[m[1]] = m[2];
    }
  }
  for (const k of Object.keys(env)) {
    const v = process.env[k];
    if (v) env[k] = v;
  }
  return env;
}

/** Secret local généré une fois (mode 600). */
export function localSecret(name: string): string {
  const file = join(LOCAL, 'secrets', name);
  if (!existsSync(file)) {
    mkdirSync(join(LOCAL, 'secrets'), { recursive: true });
    writeFileSync(file, randomBytes(24).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

function target(instance: Instance): { port: string; db: string } {
  const env = readEnv();
  return instance === 'dev'
    ? { port: env['NOCTIS_PG_DEV_PORT'] ?? '55432', db: 'noctis_dev' }
    : { port: env['NOCTIS_PG_TEST_PORT'] ?? '55433', db: 'noctis_test' };
}

/** Administrateur : migrations, seed, sauvegardes. Jamais utilisé par l'application. */
export function adminUrl(instance: Instance, db?: string): string {
  const t = target(instance);
  return `postgres://noctis_admin:${encodeURIComponent(localSecret('pg-admin-password'))}@127.0.0.1:${t.port}/${db ?? t.db}`;
}

/** Rôle applicatif : soumis à la RLS (NOBYPASSRLS), sans DELETE. */
export function appUrl(instance: Instance, db?: string): string {
  const t = target(instance);
  return `postgres://noctis_app:${encodeURIComponent(localSecret('pg-app-password'))}@127.0.0.1:${t.port}/${db ?? t.db}`;
}

export function instancePort(instance: Instance): string {
  return target(instance).port;
}

/** Binaire PostgreSQL 18 local (pg_dump, pg_restore…), propre à NOCTIS (D30). */
export function pgBin(name: string): string {
  const dir =
    process.env['NOCTIS_PG_BIN'] ??
    readEnv()['NOCTIS_PG_BIN'] ??
    'C:/Program Files/PostgreSQL/18/bin';
  return join(dir, process.platform === 'win32' ? `${name}.exe` : name);
}
