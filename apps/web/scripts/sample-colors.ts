// Relevé des couleurs des maquettes G2 (D5) : moyenne d'un carré de 9×9 pixels autour de chaque point.
// Usage : node apps/web/scripts/sample-colors.ts <dossier 06_Images>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const dir = process.argv[2] ?? '';
const points: [string, string, number, number][] = [
  ['036', 'Minuit (pastille)', 130, 720],
  ['036', 'Violet (pastille)', 308, 720],
  ['036', 'Menthe (pastille)', 480, 720],
  ['036', 'Ambre (pastille)', 652, 720],
  ['036', 'Corail (pastille)', 826, 720],
  ['036', 'fond page', 500, 20],
  ['036', 'carte (téléphone)', 1300, 520],
  ['036', 'fond téléphone', 1240, 790],
  ['040', 'fond logo', 100, 100],
  ['040', 'violet logo', 560, 270],
  ['042', 'fond écran', 270, 930],
  ['042', 'bouton principal', 140, 784],
  ['042', 'champ (fond)', 300, 407],
  ['042', 'touche PIN', 600, 440],
  ['042', 'lien', 200, 866],
  ['043', 'fond formulaire', 1200, 960],
  ['043', 'bouton principal', 900, 625],
  ['057', 'fond barre latérale', 150, 850],
  ['057', 'fond contenu', 900, 700],
  ['057', 'élément actif', 120, 708],
  ['057', 'alerte ambre (fond)', 900, 285],
];
const files: Record<string, string> = {
  '036': '036_Identite_NOCTIS_et_interface_serveur_nocturne.png',
  '040': '040_Presentation_du_logo_hibou_D6.png',
  '042': '042_Triptyque_dauthentification_NOCTIS.png',
  '043': '043_Connexion_NOCTIS_ambiance_nocturne.png',
  '057': '057_Tableau_de_securite_et_sessions_actives.png',
};
const cache = new Map<string, PNG>();
const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
for (const [f, label, x, y] of points) {
  const name = files[f] ?? '';
  let img = cache.get(f);
  if (!img) {
    img = PNG.sync.read(readFileSync(join(dir, name)));
    cache.set(f, img);
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const i = ((y + dy) * img.width + (x + dx)) * 4;
      r += img.data[i] ?? 0;
      g += img.data[i + 1] ?? 0;
      b += img.data[i + 2] ?? 0;
      n++;
    }
  console.info(`${f} ${label.padEnd(24)} #${hex(r / n)}${hex(g / n)}${hex(b / n)}`.toUpperCase());
}
