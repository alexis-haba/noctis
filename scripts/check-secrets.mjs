// Détecte les secrets avant qu'ils n'entrent dans le dépôt (CLAUDE.md : jamais de secrets versionnés).
// Usage : --staged (hook de pré-commit) ou --all (tous les fichiers suivis ou à suivre).
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';
import { scanLine } from './secret-rules.mjs';

const SKIP = /(^|\/)(pnpm-lock\.yaml|\.env\.example)$|\.(png|jpe?g|gif|ico|pdf|xlsx|woff2?)$/i;
// Faux positifs assumés : jeux de test du détecteur lui-même.
const ALLOW = new Set(['scripts/secret-rules.test.ts']);

const mode = process.argv.includes('--staged') ? 'staged' : 'all';
const git = (args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const files =
  mode === 'staged'
    ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    : [...git(['ls-files']), ...git(['ls-files', '--others', '--exclude-standard'])];

let found = 0;
for (const f of files) {
  if (SKIP.test(f) || ALLOW.has(f)) continue;
  let text;
  try {
    if (statSync(join(ROOT, f)).size > 2_000_000) continue;
    text =
      mode === 'staged'
        ? execFileSync('git', ['show', `:${f}`], { cwd: ROOT, encoding: 'utf8' })
        : readFileSync(join(ROOT, f), 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, n) => {
    for (const label of scanLine(line)) {
      found++;
      console.error(`✗ ${f}:${n + 1} — ${label}`);
    }
  });
}
if (found) {
  console.error(
    `\n${found} secret(s) potentiel(s). Retirer la valeur (utiliser .env, non versionné).`,
  );
  process.exit(1);
}
console.info(`Aucun secret détecté (${files.length} fichiers, mode ${mode}).`);
