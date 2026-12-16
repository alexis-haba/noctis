// Galerie HTML AUTONOME (images intégrées, un seul fichier, lisible hors ligne depuis le disque) et archive
// ZIP des captures d'un scénario. Rien n'est publié (D26) : les deux fichiers restent sur ce poste.
// Usage : node apps/web/scripts/gallery-pack.ts <dossier des captures> <titre> [nom de sortie]
//   ex. : node apps/web/scripts/gallery-pack.ts docs/tests/lot1/captures "Lot 1 · première démonstration"
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const [dirArg, titleArg, nameArg] = process.argv.slice(2);
if (!dirArg || !titleArg) throw new Error('Usage : gallery-pack.ts <dossier> <titre> [nom]');
const DIR = resolve(dirArg);
const OUTDIR = dirname(DIR);
const name = nameArg ?? `NOCTIS_${basename(OUTDIR)}_captures`;

interface Shot {
  file: string;
  title: string;
}
const index = readdirSync(DIR).find((f) => /^scenario-.*\.json$/.test(f));
const listed: Shot[] = index
  ? (JSON.parse(readFileSync(join(DIR, index), 'utf8')) as { shots: Shot[] }).shots
  : [];
const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.png') && !f.startsWith('_'))
  .sort();
const shots: Shot[] = files.map((f) => listed.find((s) => s.file === f) ?? { file: f, title: f });

/** Groupe : numéro de scénario lu dans le nom (« L1-04b-… » → « 04 »). */
const groupOf = (f: string) => /^[A-Z0-9]+-(\d+)/.exec(f)?.[1] ?? '—';
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
const data = shots.map((s) => ({
  ...s,
  group: groupOf(s.file),
  src: `data:image/png;base64,${readFileSync(join(DIR, s.file)).toString('base64')}`,
}));
const groups = [...new Set(data.map((d) => d.group))];

const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleArg)}</title>
<style>
:root{color-scheme:dark;--bg:#0F0B1E;--card:#1A1430;--line:#2E2550;--v:#9747FC;--t:#F4F1FF;--m:#A99FCC}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t);font:15px/1.5 Manrope,system-ui,sans-serif}
header{padding:28px 32px 8px}h1{margin:0 0 4px;font-size:26px}p.sub{margin:0;color:var(--m)}
nav{position:sticky;top:0;z-index:2;display:flex;gap:8px;flex-wrap:wrap;padding:12px 32px;background:rgba(15,11,30,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav a{color:var(--t);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:13px}nav a:hover{border-color:var(--v)}
section{padding:16px 32px}h2{font-size:17px;color:var(--m);margin:16px 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}
button.card{all:unset;cursor:pointer;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
button.card:hover,button.card:focus-visible{border-color:var(--v);outline:none}
.thumb{height:220px;background:#000 center top/cover no-repeat}.t{padding:10px 12px;font-size:13px}.f{padding:0 12px 10px;font-size:11px;color:var(--m)}
#lb{position:fixed;inset:0;background:rgba(5,3,12,.96);display:none;flex-direction:column;z-index:9}#lb.on{display:flex}
#lb .bar{display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--line)}#lb .bar span{flex:1}
#lb button{background:var(--card);color:var(--t);border:1px solid var(--line);border-radius:10px;padding:8px 14px;font:inherit;cursor:pointer}
#lb .img{flex:1;overflow:auto;text-align:center;padding:16px}#lb img{max-width:100%;height:auto}
</style></head><body>
<header><h1>${esc(titleArg)}</h1><p class="sub">${String(data.length)} captures réelles de l’application · fichier local, non publié · ← → pour naviguer, Échap pour fermer</p></header>
<nav>${groups.map((g) => `<a href="#g${esc(g)}">Scénario ${esc(g)}</a>`).join('')}</nav>
${groups
  .map(
    (g) =>
      `<section id="g${esc(g)}"><h2>Scénario ${esc(g)}</h2><div class="grid">${data
        .map((d, i) => ({ d, i }))
        .filter(({ d }) => d.group === g)
        .map(
          ({ d, i }) =>
            `<button class="card" data-i="${String(i)}"><span class="thumb" style="background-image:url('${d.src}')"></span><span class="t">${esc(d.title)}</span><span class="f">${esc(d.file)}</span></button>`,
        )
        .join('')}</div></section>`,
  )
  .join('')}
<div id="lb" role="dialog" aria-modal="true"><div class="bar"><button id="p">← Précédente</button><span id="cap"></span><button id="n">Suivante →</button><button id="x">Fermer</button></div><div class="img"><img id="im" alt=""></div></div>
<script>
const D=${JSON.stringify(data.map((d) => ({ s: d.src, t: d.title, f: d.file })))};let k=0;
const lb=document.getElementById('lb'),im=document.getElementById('im'),cap=document.getElementById('cap');
function show(i){k=(i+D.length)%D.length;im.src=D[k].s;im.alt=D[k].t;cap.textContent=(k+1)+' / '+D.length+' · '+D[k].t;lb.classList.add('on');lb.querySelector('.img').scrollTop=0}
document.querySelectorAll('button.card').forEach(b=>b.addEventListener('click',()=>show(+b.dataset.i)));
document.getElementById('p').onclick=()=>show(k-1);document.getElementById('n').onclick=()=>show(k+1);document.getElementById('x').onclick=()=>lb.classList.remove('on');
addEventListener('keydown',e=>{if(!lb.classList.contains('on'))return;if(e.key==='Escape')lb.classList.remove('on');if(e.key==='ArrowLeft')show(k-1);if(e.key==='ArrowRight')show(k+1)});
</script></body></html>`;

const htmlPath = join(OUTDIR, `${name}.html`);
writeFileSync(htmlPath, html);
// Archive ZIP : captures, index du scénario et galerie (outil tar de Windows 10+, format zip).
const zipPath = join(OUTDIR, `${name}.zip`);
if (existsSync(zipPath)) rmSync(zipPath);
execFileSync(
  process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar',
  ['-a', '-c', '-f', zipPath, '-C', OUTDIR, basename(DIR), `${name}.html`],
  {
    stdio: 'inherit',
  },
);
console.info(`Galerie : ${htmlPath}\nArchive : ${zipPath}`);
