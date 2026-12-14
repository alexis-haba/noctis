// Vérification complète : la « définition de terminé » technique (docs/04_Conventions.md).
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib.mjs';

const steps = [
  ['Environnement', 'pnpm', ['-s', 'env:check']],
  ['Secrets', 'pnpm', ['-s', 'secrets:check']],
  ['Formatage', 'pnpm', ['-s', 'format:check']],
  ['Lint', 'pnpm', ['-s', 'lint']],
  ['Typage', 'pnpm', ['-s', 'typecheck']],
  // Les tests d'intégration utilisent la vraie instance PostgreSQL de test (port 55433), démarrée au besoin.
  ['Bases de données (démarrage)', 'pnpm', ['-s', 'db:up', 'test']],
  ['Tests', 'pnpm', ['-s', 'test']],
  ['Dépendances (vulnérabilités critiques)', 'pnpm', ['-s', 'audit:deps']],
];
const only = process.argv.slice(2);
const results = [];
for (const [label, cmd, args] of steps) {
  if (only.length && !only.some((o) => label.toLowerCase().startsWith(o))) continue;
  console.info(`\n▶ ${label}`);
  const t0 = performance.now();
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  results.push([label, r.status === 0, Math.round(performance.now() - t0)]);
  if (r.status !== 0) break;
}
console.info('\nRésumé');
for (const [label, ok, ms] of results) console.info(`  ${ok ? '✓' : '✗'} ${label} (${ms} ms)`);
process.exit(results.every(([, ok]) => ok) && results.length ? 0 : 1);
