// Refonte Nuit Indigo : galerie HTML AUTONOME avant/après (images intégrées, un seul fichier lisible hors
// ligne) et archive ZIP des captures réelles, par rôle et par format (ordinateur, tablette, téléphone).
// Rien n'est publié (D26) : les fichiers restent sur ce poste (ignorés par git).
// Usage : node apps/web/scripts/gallery-indigo.ts   (après pnpm demo:indigo avant / apres)
//         node apps/web/scripts/gallery-indigo.ts corrections   (après apres2 et demo:rapprochement :
//         avant/après les corrections, avec les résultats du rapprochement financier)
//         node apps/web/scripts/gallery-indigo.ts lot2   (galerie consolidée : corrections, nouvelles
//         interfaces par rôle et format, scénario lot2d et rapprochement financier)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const DIR = join(ROOT, 'docs/tests/indigo');
const LOT2 = process.argv[2] === 'lot2';
const FIX = LOT2 || process.argv[2] === 'corrections';
const NAME = LOT2
  ? 'NOCTIS_Lot2_galerie_consolidee'
  : FIX
    ? 'NOCTIS_Indigo_corrections'
    : 'NOCTIS_Indigo_captures_avant_apres';
const SCEN = join(ROOT, 'docs/tests/lot2/finalisation');
const [PB, PA] = FIX ? ['apres', 'apres2'] : ['avant', 'apres'];
const [LB, LA] = FIX ? ['Avant correction', 'Après correction'] : ['Avant', 'Après'];

interface Shot {
  file: string;
  title: string;
  role: string;
  format: string;
}
const read = (phase: string) =>
  JSON.parse(readFileSync(join(DIR, phase, 'captures.json'), 'utf8')) as {
    shots: Shot[];
    when: string;
  };
const before = read(PB);
const after = read(PA);

const ROLES: Record<string, string> = {
  '1-serveur': 'Serveur',
  '2-gerant-comptoir': 'Gérant de comptoir',
  '3-gerant-principal': 'Gérant principal',
  '4-patron': 'Patron',
  '5-super-admin': 'Super Admin',
};
const FORMATS = ['ordinateur', 'tablette', 'telephone'] as const;
const FORMAT_LABEL: Record<string, string> = {
  ordinateur: 'Ordinateur 1440 × 900',
  tablette: 'Tablette 1024 × 768',
  telephone: 'Téléphone 390 × 844',
};
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
const img = (phase: string, file: string | undefined, alt: string) =>
  file && existsSync(join(DIR, phase, file))
    ? `<img loading="lazy" alt="${esc(alt)}" src="data:image/png;base64,${readFileSync(join(DIR, phase, file)).toString('base64')}">`
    : `<div class="none">${phase === PB ? 'Nouvel écran' : 'Écran retiré'}</div>`;

/** Écrans : identifiant sans le format (« 01-accueil »), dans l'ordre des captures « après ». */
const screenOf = (s: Shot) =>
  s.file.split('/')[1]?.replace(/-(ordinateur|tablette|telephone)\.png$/, '') ?? '';
let body = '';
for (const [role, label] of Object.entries(ROLES)) {
  const screens = [
    ...new Set([...after.shots, ...before.shots].filter((s) => s.role === role).map(screenOf)),
  ].sort();
  body += `<section class="role" data-role="${role}"><h2>${esc(label)}</h2>`;
  for (const id of screens) {
    const title =
      after.shots.find((s) => s.role === role && screenOf(s) === id)?.title ??
      before.shots.find((s) => s.role === role && screenOf(s) === id)?.title ??
      id;
    body += `<article><h3>${esc(title)}</h3>`;
    for (const f of FORMATS) {
      const file = `${role}/${id}-${f}.png`;
      const b = before.shots.find((s) => s.file === file)?.file;
      const a = after.shots.find((s) => s.file === file)?.file;
      if (!a && !b) continue;
      body += `<div class="pair" data-format="${f}"><p class="fmt">${FORMAT_LABEL[f] ?? f}</p><div class="cols">
        <figure><figcaption>${LB}</figcaption>${img(PB, b, `${title} · ${LB} · ${f}`)}</figure>
        <figure><figcaption>${LA}</figcaption>${img(PA, a, `${title} · ${LA} · ${f}`)}</figure></div></div>`;
    }
    body += '</article>';
  }
  body += '</section>';
}

/** Rapprochement financier (pnpm demo:rapprochement) : rendu du rapport Markdown, tableaux compris. */
const finance = (() => {
  const md = join(ROOT, 'docs/tests/lot2/rapprochement/rapprochement.md');
  if (!FIX || !existsSync(md)) return '';
  const inline = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  let out = '';
  let table = false;
  for (const line of readFileSync(md, 'utf8').split('\n')) {
    if (line.startsWith('|')) {
      if (/^\|[-:|]+\|$/.test(line)) continue;
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => inline(c.trim()));
      out += table ? '' : '<div class="tw"><table>';
      out += `<tr>${cells.map((c) => (table ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`;
      table = true;
      continue;
    }
    if (table) out += '</table></div>';
    table = false;
    if (line.startsWith('# ')) continue;
    else if (line.startsWith('## ')) out += `<h3>${inline(line.slice(3))}</h3>`;
    else if (line.startsWith('- ')) out += `<p class="chk">${inline(line.slice(2))}</p>`;
    else if (line.trim()) out += `<p>${inline(line)}</p>`;
  }
  return `<section class="role" data-role="finance"><h2>Vérifications financières</h2><article>
<h3>Diagnostic des 75 275 000 FG</h3>
<p>Le « reste client » de la synthèse additionnait les boissons <strong>acceptées mais pas encore remises</strong> (réservées) aux créances réelles. La vitrine faisait commander au Bar 3 « toutes les bouteilles de Moët restantes » après un réassort à 40 : 40 Moët acceptées (≈ 72 M FG), aucune remise. D'où 73 730 000 FG de « reste dû » pour 90 000 FG de ventes. Le registre était juste ; l'affichage mélangeait servi et prévisionnel.</p>
<p>Le « transit inclus dans un détenu de 0 FG » était un libellé faux : l'argent en transit est un compte distinct de l'argent détenu par les serveurs. Il est désormais affiché « remis par les serveurs, pas encore compté ».</p>
<p>Corrections : position calculée dans <code>packages/domain</code> (<code>moneyPosition</code>, test par propriétés), synthèse, comptoir et facture distinguant servi, réservé, en attente et total prévisionnel ; niveaux de stock exacts et reproductibles dans chaque démonstration (D72).</p>
</article><article><h3>Rapprochement indépendant (SQL brut, depuis les écritures)</h3>${out}</article></section>`;
})();

/** Lot 2 : planches 04 à 10, D74 et clôture, joués dans l'application (pnpm demo:lot2d, demo:lot2e). */
const scenarioOf = (file: string, heading: string) => {
  const json = join(SCEN, file);
  if (!LOT2 || !existsSync(json)) return '';
  const r = JSON.parse(readFileSync(json, 'utf8')) as {
    when: string;
    ok: boolean;
    steps: string[];
    shots: { file: string; title: string }[];
  };
  const checks = r.steps
    .filter((x) => x.startsWith('✔'))
    .map((x) => `<p class="chk">${esc(x)}</p>`)
    .join('');
  const shots = r.shots
    .map(
      (x) =>
        `<figure class="one"><figcaption>${esc(x.title)}</figcaption><img loading="lazy" alt="${esc(x.title)}" src="data:image/png;base64,${readFileSync(join(SCEN, x.file)).toString('base64')}"></figure>`,
    )
    .join('');
  return `<section class="role" data-role="lot2"><h2>${esc(heading)}</h2>
<article><h3>Vérifications du scénario (${r.ok ? 'réussi' : 'en échec'}, ${esc(r.when.slice(0, 16).replace('T', ' '))} UTC)</h3>${checks}</article>
<article><h3>Écrans du scénario</h3><div class="grid">${shots}</div></article></section>`;
};
const scenario =
  scenarioOf('scenario-lot2d.json', 'Lot 2 · planches 04 à 10 et scénarios métier') +
  scenarioOf(
    'scenario-lot2e.json',
    'Lot 2 · D74 relève, caisse provisoire du serveur désigné, planches 06 et 07, clôture de bout en bout',
  );

const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NOCTIS · ${FIX ? 'Corrections Nuit Indigo' : 'Refonte Nuit Indigo · avant / après'}</title>
<style>
:root{color-scheme:dark;--bg:#080610;--s:#151123;--l:#393249;--t:#f8f7fc;--m:#b9b3c9;--v:#b07cff;--g:#f4c45a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t);font:16px/1.5 Manrope,system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;padding:16px 24px;background:rgb(8 6 16/.95);border-bottom:1px solid var(--l)}
h1{margin:0 0 8px;font-size:1.4rem}h1 span{color:var(--g)}p.meta{margin:0 0 12px;color:var(--m);font-size:.9rem}
nav{display:flex;flex-wrap:wrap;gap:8px}button{min-height:40px;padding:0 14px;border:1px solid var(--l);border-radius:999px;background:var(--s);color:var(--t);font:inherit;cursor:pointer}
button[aria-pressed=true]{background:linear-gradient(90deg,#7b3fe4,#c13fc8);border-color:transparent}
main{padding:24px;max-width:1800px;margin:auto}.role h2{margin:32px 0 8px;color:var(--g);text-transform:uppercase;letter-spacing:.08em;font-size:1rem}
article{margin:0 0 24px;padding:16px;border:1px solid var(--l);border-radius:16px;background:var(--s)}h3{margin:0 0 8px}
.fmt{margin:12px 0 6px;color:var(--m);font-size:.85rem}.cols{display:grid;gap:12px;grid-template-columns:1fr 1fr}
figure{margin:0}figcaption{margin-bottom:4px;font-weight:700;color:var(--v)}img{display:block;width:100%;height:auto;border:1px solid var(--l);border-radius:10px}
.pair[data-format=telephone] .cols{grid-template-columns:repeat(2,minmax(0,390px))}
.none{display:grid;place-items:center;min-height:160px;border:1px dashed var(--l);border-radius:10px;color:var(--m)}
.hide{display:none}.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:8px 0 12px;font-size:.9rem}th,td{padding:6px 10px;border-bottom:1px solid var(--l);text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}.chk{margin:2px 0}code{color:var(--g)}.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}.one img{max-height:900px;object-fit:contain;object-position:top}
</style></head><body>
<header><h1>NOCTIS · ${LOT2 ? 'Lot 2 · galerie consolidée ·' : FIX ? 'Corrections' : 'Refonte'} <span>Nuit Indigo</span> · ${FIX ? 'chiffres, comptoir, responsive' : 'avant / après'}</h1>
<p class="meta">Captures réelles de l’application (Prestige Club en pleine activité : commandes nombreuses, ruptures, trois comptoirs, tables VIP, encaissements, écarts). ${LB} : ${esc(before.when.slice(0, 16).replace('T', ' '))} UTC · ${LA.toLowerCase()} : ${esc(after.when.slice(0, 16).replace('T', ' '))} UTC. Aucun mot de passe ni secret visible. Document local, non publié.</p>
<nav aria-label="Filtres"><span>Rôle :</span>
<button data-r="" aria-pressed="true">Tous</button>${LOT2 ? '<button data-r="lot2" aria-pressed="false">Lot 2</button>' : ''}${FIX ? '<button data-r="finance" aria-pressed="false">Finances</button>' : ''}${Object.entries(
  ROLES,
)
  .map(([r, l]) => `<button data-r="${r}" aria-pressed="false">${esc(l)}</button>`)
  .join('')}
<span style="margin-left:12px">Format :</span><button data-f="" aria-pressed="true">Tous</button>${FORMATS.map(
  (f) => `<button data-f="${f}" aria-pressed="false">${esc(FORMAT_LABEL[f] ?? f)}</button>`,
).join('')}</nav></header>
<main>${scenario}${finance}${body}</main>
<script>
let r='',f='';const apply=()=>{document.querySelectorAll('.role').forEach(s=>s.classList.toggle('hide',!!r&&s.dataset.role!==r));
document.querySelectorAll('.pair').forEach(p=>p.classList.toggle('hide',!!f&&p.dataset.format!==f));
document.querySelectorAll('[data-r]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.r===r)));
document.querySelectorAll('[data-f]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.f===f)));};
document.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>{r=b.dataset.r;apply();});
document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{f=b.dataset.f;apply();});
</script></body></html>`;

const htmlPath = join(DIR, `${NAME}.html`);
writeFileSync(htmlPath, html);
const zipPath = join(DIR, `${NAME}.zip`);
if (existsSync(zipPath)) rmSync(zipPath);
// Captures d'échec (_echec-*) : obsolètes dès que tous les scénarios réussissent ; jamais livrées dans l'archive.
const scenarioRuns = ['scenario-lot2d.json', 'scenario-lot2e.json'].map((x) => join(SCEN, x));
if (
  LOT2 &&
  scenarioRuns.every(
    (x) => existsSync(x) && (JSON.parse(readFileSync(x, 'utf8')) as { ok: boolean }).ok,
  )
)
  for (const x of readdirSync(SCEN)) if (x.startsWith('_echec-')) rmSync(join(SCEN, x));
// Documents de validation joints à l'archive : registre (D75 et suivantes), matrice des critères, résultats des tests.
const DOCS = join(ROOT, 'docs/tests/lot2');
const docs = LOT2
  ? [
      '-C',
      join(ROOT, 'docs'),
      '01_Registre_decisions.md',
      '-C',
      DOCS,
      ...[
        'Lot2_matrice_criteres.md',
        'Lot2_decisions_D75_D85.md',
        'Lot2_resultats_tests.md',
      ].filter((x) => existsSync(join(DOCS, x))),
    ]
  : [];
// Archive ZIP : captures avant/après par rôle, index et galerie (outil tar de Windows 10+, format zip).
execFileSync(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', [
  '-a',
  '-c',
  '--exclude=_echec-*',
  '-f',
  zipPath,
  '-C',
  DIR,
  PB,
  PA,
  `${NAME}.html`,
  ...(FIX ? ['audit', '-C', join(ROOT, 'docs/tests/lot2'), 'rapprochement'] : []),
  ...(LOT2 ? ['finalisation'] : []),
  ...docs,
]);
console.info(`Galerie : ${htmlPath}\nArchive : ${zipPath}`);
