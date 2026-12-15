// Planches de comparaison : maquette de référence (gauche) ↔ capture réelle de l'interface (droite).
// Les maquettes sont lues sans modification (sources en lecture seule) ; seul un cadrage est appliqué.
// Usage : node apps/web/scripts/compare.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const MOCKS = 'C:/Users/cecea/Downloads/NOCTIS_Projet_complet/NOCTIS/06_Images';
const SHOTS = join(ROOT, 'docs/tests/point-D/captures');
const OUT = join(ROOT, 'docs/tests/point-D/comparaisons');
mkdirSync(OUT, { recursive: true });

type Rect = [x: number, y: number, w: number, h: number];
interface Pair {
  file: string;
  title: string;
  mock: string;
  crop: Rect;
  shot: string;
  note: string;
}
const PAIRS: Pair[] = [
  {
    file: '01-connexion-ordinateur',
    title: 'Connexion sur ordinateur',
    mock: '043_Connexion_NOCTIS_ambiance_nocturne.png',
    crop: [0, 0, 1586, 992],
    shot: '01-connexion-ordinateur.png',
    note: 'Photo de la maquette 043 sans son logo imprimé ; logo D6 vectoriel superposé. Ajouts : case « Téléphone emprunté » (D35, maquette 161), « Activer mon compte » en lien.',
  },
  {
    file: '02-connexion-mobile',
    title: 'Connexion sur mobile',
    mock: '162_Connexion_NOCTIS_et_deverrouillage_hors_ligne.png',
    crop: [190, 60, 530, 930],
    shot: '02-connexion-mobile.png',
    note: 'Mise en page 162 ; logo D6 et violet G2 (#9747FC) au lieu du magenta G3, conformément à l’harmonisation.',
  },
  {
    file: '03-activation',
    title: 'Activation par invitation',
    mock: '164_Activation_dinvitation_serveur_NOCTIS.png',
    crop: [175, 0, 1190, 1024],
    shot: '03c-activation-prete.png',
    note: 'Les deux écrans de 164 réunis en un : l’invitation (club, rôle, auteur) puis le mot de passe. Pas de code SMS : D11 réserve les SMS à la récupération.',
  },
  {
    file: '04-creation-pin',
    title: 'Création et confirmation du PIN',
    mock: '042_Triptyque_dauthentification_NOCTIS.png',
    crop: [525, 15, 485, 990],
    shot: '04b-pin-confirmation.png',
    note: 'Pavé 3 × 4, 6 points, « Gardez ce code secret » ; étape de confirmation ajoutée.',
  },
  {
    file: '05-deverrouillage',
    title: 'Déverrouillage par PIN',
    mock: '162_Connexion_NOCTIS_et_deverrouillage_hors_ligne.png',
    crop: [815, 60, 530, 930],
    shot: '05-deverrouillage-pin.png',
    note: 'PIN à 6 chiffres (D11) au lieu de 4 sur la maquette ; essais restants affichés (D35).',
  },
  {
    file: '06-mot-de-passe-oublie',
    title: 'Mot de passe oublié',
    mock: '042_Triptyque_dauthentification_NOCTIS.png',
    crop: [1030, 15, 490, 990],
    shot: '06-mot-de-passe-oublie.png',
    note: 'Écran conforme ; choix SMS ou e-mail vérifié, procédure assistée en bas (D38). SMS simulé en démonstration.',
  },
  {
    file: '07-telephone-emprunte',
    title: 'Téléphone emprunté',
    mock: '169_Deux_etats_du_telephone_emprunte.png',
    crop: [190, 60, 545, 930],
    shot: '07b-remplacer-la-session.png',
    note: 'Conforme à 169 (D39) : « Session active ailleurs », l’autre session n’est fermée qu’après « Remplacer la session » ; délai de 2 min affiché.',
  },
  {
    file: '08-session-remplacee',
    title: 'Session remplacée',
    mock: '128_Connexion_securisee_sur_telephone_emprunte.png',
    crop: [815, 60, 545, 930],
    shot: '08-session-remplacee.png',
    note: 'La maquette montre l’écran du nouvel appareil ; l’interface montre aussi celui de l’ancien téléphone, qui apprend la fermeture.',
  },
  {
    file: '09-connexion-hors-ligne',
    title: 'Connexion hors ligne',
    mock: '162_Connexion_NOCTIS_et_deverrouillage_hors_ligne.png',
    crop: [815, 60, 530, 930],
    shot: '09b-deverrouillage-hors-ligne.png',
    note: 'Badge « Hors ligne », déverrouillage local par le coffre chiffré ; « Connexion requise pour changer de compte ».',
  },
  {
    file: '10-sessions',
    title: 'Sécurité et sessions (grand écran)',
    mock: '057_Tableau_de_securite_et_sessions_actives.png',
    crop: [0, 0, 1586, 992],
    shot: '11-sessions-ordinateur.png',
    note: 'Barre latérale et élément actif violet de 057 ; vue « mes sessions » (la vue plateforme complète viendra avec le module Super Admin).',
  },
  {
    file: '13-synchronisation-hors-ligne',
    title: 'Synchronisation hors ligne (0.12)',
    mock: '130_Synchronisation_Noctis_hors_ligne_et_en_ligne.png',
    crop: [160, 0, 570, 1024],
    shot: '13a-serveur-hors-ligne-2-saisies.png',
    note: 'Conforme à 130 : « 2 saisies à envoyer », une ligne par saisie « Sur ce téléphone », « Le serveur ne les a pas encore reçues », Réessayer. Saisie d’essai : mémo de soirée (les commandes arrivent au Lot 1). Bouton QR ajouté (D9).',
  },
  {
    file: '14-synchronisation-recue',
    title: 'Synchronisation au retour du réseau (0.12)',
    mock: '130_Synchronisation_Noctis_hors_ligne_et_en_ligne.png',
    crop: [800, 0, 570, 1024],
    shot: '14b-serveur-saisies-recues.png',
    note: 'Conforme à 130 : « 2 saisies reçues », coches, « Aucun envoi en attente », heure de la dernière synchro. « Reçue » seulement après l’accusé du serveur.',
  },
  {
    file: '15-avant-de-se-deconnecter',
    title: 'Avant de se déconnecter (0.12)',
    mock: '169_Deux_etats_du_telephone_emprunte.png',
    crop: [800, 60, 560, 930],
    shot: '13e-avant-de-se-deconnecter.png',
    note: 'Conforme à 169 (droite) : saisies en attente, « Verrouiller maintenant », « Retour au service », données protégées par le PIN. Ajout : « Se déconnecter quand même » (rien n’est effacé, D21).',
  },
];

const { chromium } = await import('playwright-core');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1800, height: 1040 } });
const data = (p: string) => `data:image/png;base64,${readFileSync(p).toString('base64')}`;
const H = 860;

for (const p of PAIRS) {
  const [x, y, w, h] = p.crop;
  const scale = H / h;
  const mw = Math.round(w * scale);
  const shotPng = readFileSync(join(SHOTS, p.shot));
  const sw = Math.round((shotPng.readUInt32BE(16) * H) / shotPng.readUInt32BE(20));
  await page.setViewportSize({ width: mw + sw + 36 * 3 + 4, height: 1040 });
  await page.setContent(`<!doctype html><html><head><style>
    body{margin:0;background:#070511;font-family:Segoe UI,system-ui,sans-serif;color:#f5f2ff}
    .wrap{display:flex;gap:36px;padding:28px 36px 20px;align-items:flex-start;width:max-content}
    .col{display:grid;gap:12px}
    .tag{font-size:15px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#bcb5d3}
    .tag b{color:#c9a8ff}
    .frame{border-radius:14px;overflow:hidden;border:1px solid #332c4c;height:${H}px;background:#000}
    .mock{width:${mw}px;position:relative}
    .mock img{position:absolute;left:${-x * scale}px;top:${-y * scale}px;width:${Math.round(readW(p.mock) * scale)}px}
    .shot img{height:${H}px;display:block}
    h1{margin:0 36px;padding-top:24px;font-size:26px}
    p{margin:0 36px 26px;max-width:1500px;color:#bcb5d3;font-size:16px;line-height:1.45}
  </style></head><body>
    <h1>${p.title}</h1>
    <div class="wrap">
      <div class="col"><span class="tag">Maquette de référence · <b>${p.mock.slice(0, 3)}</b></span>
        <div class="frame mock"><img src="${data(join(MOCKS, p.mock))}"></div></div>
      <div class="col"><span class="tag">Interface développée · <b>capture réelle</b></span>
        <div class="frame shot"><img src="${data(join(SHOTS, p.shot))}"></div></div>
    </div>
    <p>${p.note}</p>
  </body></html>`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(OUT, `${p.file}.png`), fullPage: true });
  console.info(`  ✓ ${p.file}`);
}
await browser.close();
// Index lu par la galerie (scripts/gallery.ts).
writeFileSync(
  join(OUT, 'index.json'),
  JSON.stringify(
    PAIRS.map((p) => ({
      file: `${p.file}.png`,
      title: p.title,
      mock: p.mock.slice(0, 3),
      shot: p.shot,
      note: p.note,
    })),
    null,
    2,
  ),
);

function readW(file: string): number {
  // Largeur PNG : octets 16–19 de l'en-tête IHDR.
  return readFileSync(join(MOCKS, file)).readUInt32BE(16);
}
