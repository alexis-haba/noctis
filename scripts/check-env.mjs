// Vérifie que l'environnement de développement est conforme (D30) sans rien modifier.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { loadEnv } from './lib.mjs';

const env = loadEnv();
let failures = 0;
const ok = (m) => console.info(`  ✓ ${m}`);
const warn = (m) => console.warn(`  ! ${m}`);
const fail = (m) => {
  failures++;
  console.error(`  ✗ ${m}`);
};
const has = (cmd, args = ['--version']) => {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};
const portFree = (port) =>
  new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(Number(port), '127.0.0.1');
  });

console.info('Environnement NOCTIS');
const major = Number(process.versions.node.split('.')[0]);
if (major === 24) ok(`Node ${process.versions.node} (local au projet)`);
else fail(`Node ${process.versions.node} : Node 24 attendu (lancer via pnpm)`);

const docker = has('docker', ['version', '--format', '{{.Server.Version}}']);
if (docker) ok(`Docker ${docker}`);
else warn('Docker indisponible : bases lancées avec les binaires PostgreSQL locaux (repli D30)');

const pgCtl = join(env.NOCTIS_PG_BIN, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl');
if (existsSync(pgCtl)) ok(`Binaires PostgreSQL : ${env.NOCTIS_PG_BIN}`);
else if (!docker) fail('Ni Docker ni binaires PostgreSQL 18 : impossible de lancer une base');

const git = has('git');
if (git) ok(git);
else fail('Git introuvable');

// Ports réservés par d'autres projets du poste (EduGUI, FleetVue, services PostgreSQL) : jamais utilisés par NOCTIS.
const RESERVED = new Map([
  [3105, 'EduGUI'],
  [5432, 'PostgreSQL 18 (service) / EduGUI'],
  [5434, 'PostgreSQL 13 (service)'],
  [5437, 'EduGUI'],
  [3000, 'FleetVue'],
  [4000, 'FleetVue'],
  [5001, 'FleetVue'],
  [8080, 'FleetVue'],
  [8085, 'FleetVue'],
  [9099, 'FleetVue'],
  [9199, 'FleetVue'],
  [9399, 'FleetVue'],
]);
const { status } = await import('./db.mjs');
const running = await status({ quiet: true });
for (const [name, port] of [
  ['PostgreSQL dev', env.NOCTIS_PG_DEV_PORT],
  ['PostgreSQL test', env.NOCTIS_PG_TEST_PORT],
  ['Redis', env.NOCTIS_REDIS_PORT],
  ['API', env.NOCTIS_API_PORT],
  ['Web', env.NOCTIS_WEB_PORT],
  ['Labo hors ligne', env.NOCTIS_LAB_PORT],
]) {
  if (RESERVED.has(Number(port))) {
    fail(
      `Port ${port} réservé à ${RESERVED.get(Number(port))} : choisir un autre port pour ${name} dans .env`,
    );
    continue;
  }
  if (await portFree(port)) ok(`Port ${port} libre (${name})`);
  else if (running[port]) ok(`Port ${port} utilisé par NOCTIS (${name})`);
  else
    fail(
      `Port ${port} déjà utilisé par un autre programme (${name}) : changer la valeur dans .env`,
    );
}

if (failures) {
  console.error(`\n${failures} problème(s).`);
  process.exit(1);
}
console.info('\nEnvironnement conforme.');
