// Galerie HTML LOCALE des captures réelles et des comparaisons avec les maquettes (point D).
// Un seul fichier, à ouvrir dans un navigateur depuis le disque : aucune publication (D26).
// Chaque écran porte un statut : Terminé, Simulé (fonction réelle, envoi simulé) ou Incomplet.
// Usage : node apps/web/scripts/gallery.ts (après demo:captures)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const DIR = join(ROOT, 'docs/tests/point-D');

type Status = 'done' | 'simulated' | 'partial';
interface Item {
  src: string;
  title: string;
  group: string;
  status: Status;
  note: string;
}

/** Statut de chaque écran : ce qui est simulé ou incomplet est dit, sans exception. */
const STATUS: Record<string, [Status, string]> = {
  '06a': ['simulated', 'Parcours réel ; l’e-mail est déposé par le fournisseur simulé (D38).'],
  '06b': [
    'simulated',
    'Code réel (5 min, usage unique) ; le SMS est simulé, aucun envoi réel (D38).',
  ],
  '06c': ['simulated', 'Vérification réelle côté serveur (5 essais) ; SMS simulé.'],
  '06f': [
    'partial',
    'Écran réel ; le lien affiché sur la capture est fictif. L’écran du responsable qui crée le lien viendra avec la gestion d’équipe (Lot 1) ; l’API est prête et testée.',
  ],
  '11d': ['simulated', 'Vérification réelle de l’adresse ; e-mail simulé.'],
  '04e': [
    'partial',
    'Accueil provisoire du Lot 0 : le service (commandes, encaissements) arrive au Lot 1. La boîte d’envoi y est réelle depuis l’étape 0.12.',
  ],
  '07d': ['partial', 'Accueil provisoire du Lot 0 (voir 04e).'],
  '09c': ['partial', 'Accueil provisoire du Lot 0 (voir 04e).'],
  '10b': [
    'partial',
    'Espace plateforme réduit aux paramètres de sécurité ; le module Super Admin complet est prévu plus tard.',
  ],
  '10c': ['done', 'Clé 2FA FICTIVE affichée pour la capture (la vraie clé n’apparaît nulle part).'],
  '13a': [
    'done',
    'Synchronisation réelle (signature, chiffrement, envoi). Saisie d’essai : mémo de soirée ; les commandes arrivent au Lot 1.',
  ],
  '13c': [
    'partial',
    'Vérification réelle de la signature, hors ligne. Le scénario colle le texte du QR : la lecture par la caméra reste à essayer sur téléphones réels.',
  ],
};

function groupOf(file: string): string {
  const n = file.slice(0, 2);
  return (
    {
      '01': 'Connexion',
      '02': 'Connexion',
      '03': 'Activation',
      '04': 'Code PIN',
      '05': 'Déverrouillage',
      '06': 'Mot de passe oublié',
      '07': 'Téléphone emprunté',
      '08': 'Session remplacée',
      '09': 'Hors ligne',
      '10': 'Super Admin',
      '11': 'Compte',
      '12': 'Composants',
      '13': 'Scénario 0.12 : deux appareils, coupure Internet',
      '14': 'Scénario 0.12 : deux appareils, coupure Internet',
    }[n] ?? 'Autres'
  );
}

const shots = JSON.parse(readFileSync(join(DIR, 'captures/index.json'), 'utf8')) as {
  file: string;
  title: string;
}[];
// Scénario 0.12 (deux appareils pendant une coupure) : captures ajoutées si le scénario a été joué.
const scenario = join(DIR, 'captures/scenario-0.12.json');
if (existsSync(scenario))
  shots.push(
    ...(JSON.parse(readFileSync(scenario, 'utf8')) as { shots: { file: string; title: string }[] })
      .shots,
  );
const pairs = JSON.parse(readFileSync(join(DIR, 'comparaisons/index.json'), 'utf8')) as {
  file: string;
  title: string;
  mock: string;
  note: string;
}[];

const items: Item[] = [
  ...[...shots]
    .sort((a, b) => a.file.localeCompare(b.file))
    .map((s): Item => {
      const st = STATUS[s.file.slice(0, 3)] ?? ['done', ''];
      return {
        src: `captures/${s.file}`,
        title: s.title,
        group: groupOf(s.file),
        status: st[0],
        note: st[1],
      };
    }),
  ...pairs.map((p): Item => ({
    src: `comparaisons/${p.file}`,
    title: `${p.title} — maquette ${p.mock}`,
    group: 'Comparaisons avec les maquettes',
    status: 'done',
    note: p.note,
  })),
];

const count = (st: Status) => items.filter((i) => i.status === st).length;

const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOCTIS — point D : captures réelles et comparaisons</title>
<style>
:root{--bg:#0b0719;--panel:#150f2b;--line:#2e2750;--text:#f3f0ff;--muted:#b8b0d6;--violet:#9747fc;--mint:#81f7bb;--amber:#fd9f3c;--coral:#fe605f}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 Manrope,system-ui,-apple-system,"Segoe UI",sans-serif}
header{position:sticky;top:0;z-index:5;background:rgb(11 7 25/.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);padding:18px 28px}
h1{margin:0 0 4px;font-size:22px}
.sub{margin:0;color:var(--muted);font-size:14px}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.filters button{min-height:40px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--text);font:inherit;font-size:14px;cursor:pointer}
.filters button[aria-pressed=true]{border-color:var(--violet);background:rgb(151 71 252/.2)}
main{padding:20px 28px 60px;max-width:1500px;margin:0 auto}
h2{font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:30px 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.card{display:grid;gap:8px;padding:10px;border-radius:14px;border:1px solid var(--line);background:var(--panel);cursor:pointer;text-align:left;color:inherit;font:inherit}
.card:hover,.card:focus-visible{border-color:var(--violet);outline:none}
.thumb{height:260px;border-radius:10px;background:#000 center/contain no-repeat}
.card.wide .thumb{height:200px}
.t{font-size:14px;font-weight:700}
.badge{justify-self:start;font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px;border:1px solid}
.done{color:var(--mint);border-color:rgb(129 247 187/.4);background:rgb(129 247 187/.08)}
.simulated{color:var(--amber);border-color:rgb(253 159 60/.4);background:rgb(253 159 60/.08)}
.partial{color:var(--coral);border-color:rgb(254 96 95/.4);background:rgb(254 96 95/.08)}
dialog{width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#05030c;color:var(--text)}
dialog::backdrop{background:rgb(0 0 0/.7)}
.lb{display:grid;grid-template-rows:auto 1fr auto;height:100%}
.lb-top{display:flex;align-items:center;gap:14px;padding:12px 18px;border-bottom:1px solid var(--line)}
.lb-top .t{font-size:16px;flex:1}
.lb-top button,.nav button{min-width:48px;min-height:48px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--text);font:inherit;font-size:18px;cursor:pointer}
.stage{overflow:auto;display:grid;place-items:center;padding:16px}
.stage img{max-width:100%;max-height:calc(100vh - 170px);border-radius:10px;cursor:zoom-in}
.stage.zoom{place-items:start center}
.stage.zoom img{max-width:none;max-height:none;cursor:zoom-out}
.nav{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 18px;border-top:1px solid var(--line)}
.note{color:var(--muted);font-size:14px;flex:1;text-align:center}
.count{color:var(--muted);font-size:13px;min-width:70px;text-align:right}
</style></head><body>
<header>
  <h1>NOCTIS — point D : interfaces réelles</h1>
  <p class="sub">Captures prises par Chromium sur l’application servie localement, contre l’API et la base de développement. Aucune retouche, aucune publication. Cliquez sur une image pour l’agrandir ; flèches ← → pour naviguer, clic pour zoomer, Échap pour fermer.</p>
  <div class="filters" role="group" aria-label="Filtrer par statut">
    <button type="button" data-f="all" aria-pressed="true">Tout (${String(items.length)})</button>
    <button type="button" data-f="done" aria-pressed="false">Terminé (${String(count('done'))})</button>
    <button type="button" data-f="simulated" aria-pressed="false">Simulé (${String(count('simulated'))})</button>
    <button type="button" data-f="partial" aria-pressed="false">Incomplet (${String(count('partial'))})</button>
  </div>
</header>
<main id="main"></main>
<dialog id="lb" aria-label="Agrandissement"><div class="lb">
  <div class="lb-top"><span class="t" id="lbTitle"></span><span id="lbBadge" class="badge"></span><button type="button" id="close" aria-label="Fermer">✕</button></div>
  <div class="stage" id="stage"><img id="lbImg" alt=""></div>
  <div class="nav"><button type="button" id="prev" aria-label="Écran précédent">←</button><span class="note" id="lbNote"></span><span class="count" id="lbCount"></span><button type="button" id="next" aria-label="Écran suivant">→</button></div>
</div></dialog>
<script>
const ITEMS = ${JSON.stringify(items)};
const LABEL = { done: 'Terminé', simulated: 'Simulé', partial: 'Incomplet' };
let filter = 'all', list = [], idx = 0;
const main = document.getElementById('main'), lb = document.getElementById('lb'), stage = document.getElementById('stage');
function esc(s){return s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function render(){
  list = ITEMS.filter(i => filter === 'all' || i.status === filter);
  const groups = [...new Set(list.map(i => i.group))];
  main.innerHTML = groups.map(g => '<h2>'+esc(g)+'</h2><div class="grid">' + list.map((i,n)=>[i,n]).filter(([i])=>i.group===g).map(([i,n]) =>
    '<button type="button" class="card'+(i.src.startsWith('comparaisons')?' wide':'')+'" data-n="'+n+'"><span class="thumb" style="background-image:url(\\''+i.src+'\\')"></span><span class="t">'+esc(i.title)+'</span><span class="badge '+i.status+'">'+LABEL[i.status]+'</span></button>').join('') + '</div>').join('');
}
function show(n){
  idx = (n + list.length) % list.length; const i = list[idx];
  document.getElementById('lbImg').src = i.src; document.getElementById('lbImg').alt = i.title;
  document.getElementById('lbTitle').textContent = i.title;
  const b = document.getElementById('lbBadge'); b.className = 'badge ' + i.status; b.textContent = LABEL[i.status];
  document.getElementById('lbNote').textContent = i.note;
  document.getElementById('lbCount').textContent = (idx+1) + ' / ' + list.length;
  stage.classList.remove('zoom'); stage.scrollTo(0,0);
  if (!lb.open) lb.showModal();
}
main.addEventListener('click', e => { const c = e.target.closest('.card'); if (c) show(Number(c.dataset.n)); });
document.querySelector('.filters').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f;
  document.querySelectorAll('.filters button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); render();
});
document.getElementById('prev').onclick = () => show(idx - 1);
document.getElementById('next').onclick = () => show(idx + 1);
document.getElementById('close').onclick = () => lb.close();
document.getElementById('lbImg').onclick = () => stage.classList.toggle('zoom');
document.addEventListener('keydown', e => { if (!lb.open) return; if (e.key === 'ArrowRight') show(idx + 1); if (e.key === 'ArrowLeft') show(idx - 1); });
let x0 = null; stage.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
stage.addEventListener('touchend', e => { if (x0 === null || stage.classList.contains('zoom')) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) show(idx + (dx < 0 ? 1 : -1)); x0 = null; });
render();
</script>
</body></html>
`;
writeFileSync(join(DIR, 'galerie.html'), html);
console.info(
  `Galerie : ${String(items.length)} images (${String(count('done'))} terminées, ${String(count('simulated'))} simulées, ${String(count('partial'))} incomplètes) → ${join(DIR, 'galerie.html')}`,
);
