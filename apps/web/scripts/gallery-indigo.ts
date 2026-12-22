// Refonte Nuit Indigo : galerie HTML AUTONOME avant/après (images intégrées, un seul fichier lisible hors
// ligne) et archive ZIP des captures réelles, par rôle et par format (ordinateur, tablette, téléphone).
// Rien n'est publié (D26) : les fichiers restent sur ce poste (ignorés par git).
// Usage : node apps/web/scripts/gallery-indigo.ts   (après pnpm demo:indigo avant / apres)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const DIR = join(ROOT, 'docs/tests/indigo');
const NAME = 'NOCTIS_Indigo_captures_avant_apres';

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
const before = read('avant');
const after = read('apres');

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
    : `<div class="none">${phase === 'avant' ? 'Nouvel écran (absent avant la refonte)' : 'Écran retiré'}</div>`;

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
        <figure><figcaption>Avant</figcaption>${img('avant', b, `${title} · avant · ${f}`)}</figure>
        <figure><figcaption>Après</figcaption>${img('apres', a, `${title} · après · ${f}`)}</figure></div></div>`;
    }
    body += '</article>';
  }
  body += '</section>';
}

const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NOCTIS · Refonte Nuit Indigo · avant / après</title>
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
.hide{display:none}
</style></head><body>
<header><h1>NOCTIS · Refonte <span>Nuit Indigo</span> · avant / après</h1>
<p class="meta">Captures réelles de l’application (Prestige Club en pleine activité : commandes nombreuses, ruptures, trois comptoirs, tables VIP, encaissements, écarts). Avant : ${esc(before.when.slice(0, 16).replace('T', ' '))} UTC · après : ${esc(after.when.slice(0, 16).replace('T', ' '))} UTC. Aucun mot de passe ni secret visible. Document local, non publié.</p>
<nav aria-label="Filtres"><span>Rôle :</span>
<button data-r="" aria-pressed="true">Tous</button>${Object.entries(ROLES)
  .map(([r, l]) => `<button data-r="${r}" aria-pressed="false">${esc(l)}</button>`)
  .join('')}
<span style="margin-left:12px">Format :</span><button data-f="" aria-pressed="true">Tous</button>${FORMATS.map(
  (f) => `<button data-f="${f}" aria-pressed="false">${esc(FORMAT_LABEL[f] ?? f)}</button>`,
).join('')}</nav></header>
<main>${body}</main>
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
// Archive ZIP : captures avant/après par rôle, index et galerie (outil tar de Windows 10+, format zip).
execFileSync(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', [
  '-a',
  '-c',
  '-f',
  zipPath,
  '-C',
  DIR,
  'avant',
  'apres',
  `${NAME}.html`,
]);
console.info(`Galerie : ${htmlPath}\nArchive : ${zipPath}`);
