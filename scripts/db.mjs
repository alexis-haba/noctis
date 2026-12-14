// Gestion des bases PostgreSQL de développement et de test NOCTIS (D30).
// Deux moteurs : Docker (préféré) ou binaires PostgreSQL 18 locaux (repli).
// Instances, ports, dossiers et volumes propres à NOCTIS : rien n'est partagé avec d'autres projets.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCAL, ROOT, loadEnv } from './lib.mjs';

const env = loadEnv();
const INSTANCES = {
  dev: { port: env.NOCTIS_PG_DEV_PORT, db: 'noctis_dev', service: 'pg-dev' },
  test: { port: env.NOCTIS_PG_TEST_PORT, db: 'noctis_test', service: 'pg-test' },
};
const ADMIN = 'noctis_admin';
const COMPOSE = ['compose', '-p', 'noctis', '-f', join(ROOT, 'infra/docker/compose.yml')];
const bin = (n) => join(env.NOCTIS_PG_BIN, process.platform === 'win32' ? `${n}.exe` : n);

function dockerAvailable() {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function backend() {
  const wanted = env.NOCTIS_DB_BACKEND;
  if (wanted === 'docker' || wanted === 'local') return wanted;
  return dockerAvailable() ? 'docker' : 'local';
}

/** Mot de passe administrateur local, généré une fois, jamais versionné (.local/). */
export function adminPassword() {
  const file = join(LOCAL, 'secrets', 'pg-admin-password');
  if (!existsSync(file)) {
    mkdirSync(join(LOCAL, 'secrets'), { recursive: true });
    writeFileSync(file, randomBytes(24).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

/** URL de connexion administrateur d'une instance (utilisée par les tests et les migrations). */
export function adminUrl(name) {
  const i = INSTANCES[name];
  return `postgres://${ADMIN}:${encodeURIComponent(adminPassword())}@127.0.0.1:${i.port}/${i.db}`;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')}\n${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

function psql(name, sql, db = 'postgres') {
  const i = INSTANCES[name];
  return run(
    bin('psql'),
    [
      '-X',
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '127.0.0.1',
      '-p',
      i.port,
      '-U',
      ADMIN,
      '-d',
      db,
      '-c',
      sql,
    ],
    {
      env: { ...process.env, PGPASSWORD: adminPassword() },
    },
  );
}

function localUp(name) {
  const i = INSTANCES[name];
  const data = join(LOCAL, 'pg', name);
  if (!existsSync(join(data, 'PG_VERSION'))) {
    mkdirSync(data, { recursive: true });
    const pw = join(LOCAL, 'secrets', 'pg-admin-password');
    adminPassword();
    run(bin('initdb'), [
      '-D',
      data,
      '-U',
      ADMIN,
      '--pwfile',
      pw,
      '--auth=scram-sha-256',
      '--encoding=UTF8',
      '--locale-provider=builtin',
      '--builtin-locale=C.UTF-8',
    ]);
  }
  if (localRunning(name)) return;
  const fsync =
    name === 'test' ? ' -c fsync=off -c synchronous_commit=off -c full_page_writes=off' : '';
  // stdio ignoré : sous Windows, le serveur hérite des tubes et bloquerait l'attente de fin.
  const r = spawnSync(
    bin('pg_ctl'),
    [
      '-D',
      data,
      '-l',
      join(LOCAL, 'pg', `${name}.log`),
      '-w',
      '-t',
      '60',
      'start',
      '-o',
      `-p ${i.port} -c listen_addresses=127.0.0.1 -c timezone=UTC -c lc_messages=C${fsync}`,
    ],
    { stdio: 'ignore' },
  );
  if (r.status !== 0)
    throw new Error(`Démarrage de l'instance ${name} impossible : voir .local/pg/${name}.log`);
  ensureDatabase(name);
}

function localRunning(name) {
  const data = join(LOCAL, 'pg', name);
  if (!existsSync(join(data, 'PG_VERSION'))) return false;
  return spawnSync(bin('pg_ctl'), ['-D', data, 'status'], { stdio: 'ignore' }).status === 0;
}

function localDown(name) {
  if (localRunning(name))
    run(bin('pg_ctl'), ['-D', join(LOCAL, 'pg', name), '-m', 'fast', '-w', 'stop']);
}

function ensureDatabase(name) {
  const i = INSTANCES[name];
  const out = run(
    bin('psql'),
    [
      '-X',
      '-tA',
      '-h',
      '127.0.0.1',
      '-p',
      i.port,
      '-U',
      ADMIN,
      '-d',
      'postgres',
      '-c',
      `SELECT count(*) FROM pg_database WHERE datname='${i.db}'`,
    ],
    {
      env: { ...process.env, PGPASSWORD: adminPassword() },
    },
  );
  if (out.trim() === '0') psql(name, `CREATE DATABASE ${i.db} TEMPLATE template0 ENCODING 'UTF8'`);
}

function dockerUp(services) {
  const r = spawnSync('docker', [...COMPOSE, 'up', '-d', '--wait', ...services], {
    stdio: 'inherit',
    env: { ...process.env, NOCTIS_PG_PASSWORD: adminPassword(), ...env },
  });
  if (r.status !== 0) throw new Error('docker compose up a échoué');
}

export async function status({ quiet = false } = {}) {
  const b = backend();
  const result = {};
  for (const [name, i] of Object.entries(INSTANCES)) {
    let up;
    if (b === 'local') up = localRunning(name);
    else {
      const out = spawnSync('docker', [...COMPOSE, 'ps', '--status', 'running', '-q', i.service], {
        encoding: 'utf8',
      });
      up = Boolean(out.stdout?.trim());
    }
    if (up) result[i.port] = name;
    if (!quiet)
      console.info(
        `${name.padEnd(5)} ${up ? 'démarrée' : 'arrêtée '}  port ${i.port}  base ${i.db}  (moteur : ${b})`,
      );
  }
  return result;
}

async function main() {
  const [cmd = 'status', target] = process.argv.slice(2);
  const names = target ? [target] : Object.keys(INSTANCES);
  const b = backend();
  const t0 = performance.now();
  switch (cmd) {
    case 'up':
      if (b === 'docker') dockerUp(names.map((n) => INSTANCES[n].service));
      else names.forEach(localUp);
      break;
    case 'down':
      if (b === 'docker')
        run('docker', [...COMPOSE, 'stop', ...names.map((n) => INSTANCES[n].service)]);
      else names.forEach(localDown);
      break;
    case 'reset': {
      for (const name of names) {
        if (b === 'docker') dockerUp([INSTANCES[name].service]);
        else localUp(name);
        const i = INSTANCES[name];
        psql(name, `DROP DATABASE IF EXISTS ${i.db} WITH (FORCE)`);
        psql(name, `CREATE DATABASE ${i.db} TEMPLATE template0 ENCODING 'UTF8'`);
        console.info(`Base ${i.db} recréée.`);
      }
      break;
    }
    case 'url':
      console.info(adminUrl(target ?? 'dev'));
      return;
    case 'status':
      break;
    default:
      console.error(`Commande inconnue : ${cmd} (up | down | reset | status | url)`);
      process.exit(1);
  }
  await status();
  console.info(`(${Math.round(performance.now() - t0)} ms)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
