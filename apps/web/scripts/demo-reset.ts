// Remise à zéro des données FICTIVES de démonstration (base de développement uniquement, D31).
// Garde-fous : refuse toute autre base que noctis_dev et refuse si un établissement ou un compte n'est pas marqué
// « démonstration » (is_demo), ou si un compte n'appartient pas exclusivement à des établissements de démonstration
// (comptes créés par une invitation de démonstration) : aucune donnée réelle n'est jamais supprimée. Les mots de passe de démonstration
// (.local/demo/comptes.json, non versionné) sont conservés. Ensuite, chaque scénario ne laisse que ses propres
// anomalies réalistes (quelques écarts et impayés), au lieu d'accumuler les débris des exécutions passées.
// Usage : node apps/web/scripts/demo-reset.ts
import { adminUrl, createPool, ROOT } from '@noctis/db';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const url = adminUrl('dev');
if (!/:55432\/noctis_dev(\?|$)/.test(url))
  throw new Error('Remise à zéro réservée à la base noctis_dev');
const db = createPool(url, 1);
try {
  const real = await db.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM platform.club WHERE NOT is_demo)
          + (SELECT count(*) FROM platform.account a WHERE NOT a.is_demo AND (
               NOT EXISTS (SELECT 1 FROM club.member m WHERE m.account_id = a.id)
               OR EXISTS (SELECT 1 FROM club.member m JOIN platform.club c ON c.id = m.club_id
                           WHERE m.account_id = a.id AND NOT c.is_demo))) AS n`,
  );
  const n = real.rows[0]?.n ?? 0;
  if (n > 0)
    throw new Error(
      `${String(n)} établissement(s) ou compte(s) non fictif(s) : rien n'est supprimé. Traiter à la main.`,
    );
} catch (e) {
  // Base absente ou pas encore migrée : rien à protéger.
  if (!(e instanceof Error) || !/does not exist|n'existe pas/.test(e.message)) {
    await db.end();
    throw e;
  }
}
await db.end();

// Arguments constants (aucune saisie extérieure) : une commande unique, sans concaténation d'entrées.
const pnpm = (args: string[]) =>
  execSync(`pnpm ${args.join(' ')}`, { cwd: ROOT, stdio: 'inherit' });
execFileSync(process.execPath, [join(ROOT, 'scripts/db.mjs'), 'reset', 'dev'], {
  cwd: ROOT,
  stdio: 'inherit',
});
pnpm(['-s', 'db:migrate']);
pnpm(['-s', 'db:seed']);
pnpm(['-s', 'demo:setup']);
const runs = join(ROOT, '.local/demo/runs.json');
if (existsSync(runs)) rmSync(runs);
console.info('Données de démonstration remises à zéro (base de développement).');
