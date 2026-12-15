// Extrait la photo d'ambiance de la connexion grand écran depuis la maquette 043 choisie,
// SANS le logo imprimé dedans : le logo est effacé (remplissage par diffusion du fond voisin),
// puis l'écran superpose le logo D6 vectoriel (net et bien placé à toute résolution).
// Source en lecture seule. Usage : node apps/web/scripts/extract-art.ts <dossier public>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const SOURCE =
  'C:/Users/cecea/Downloads/NOCTIS_Projet_complet/NOCTIS/06_Images/043_Connexion_NOCTIS_ambiance_nocturne.png';
const PANEL = { width: 734, height: 992 }; // panneau photo de la maquette 043 (coin haut gauche)
const LOGO_BOX = { x0: 232, y0: 305, x1: 572, y1: 600 }; // hibou + mot NOCTIS imprimés

const [out] = process.argv.slice(2);
if (!out) throw new Error('Usage : extract-art.ts <dossier public>');

const src = PNG.sync.read(readFileSync(SOURCE));
const W = PANEL.width;
const H = PANEL.height;
const rgb = new Float32Array(W * H * 3);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const s = (y * src.width + x) * 4;
    const d = (y * W + x) * 3;
    rgb[d] = src.data[s] ?? 0;
    rgb[d + 1] = src.data[s + 1] ?? 0;
    rgb[d + 2] = src.data[s + 2] ?? 0;
  }

// Masque : pixels du logo (violet vif ou blanc du mot) dans la zone du logo, dilaté pour l'antialias.
const px = (x: number, y: number, c: number) => rgb[(y * W + x) * 3 + c] ?? 0;
const raw = new Uint8Array(W * H);
for (let y = LOGO_BOX.y0; y < LOGO_BOX.y1; y++)
  for (let x = LOGO_BOX.x0; x < LOGO_BOX.x1; x++) {
    const [r, g, b] = [px(x, y, 0), px(x, y, 1), px(x, y, 2)];
    if (b > 150 || (r > 150 && g > 150)) raw[y * W + x] = 1;
  }
const mask = new Uint8Array(W * H);
const R = 5;
for (let y = LOGO_BOX.y0; y < LOGO_BOX.y1; y++)
  for (let x = LOGO_BOX.x0; x < LOGO_BOX.x1; x++) {
    let hit = 0;
    for (let dy = -R; dy <= R && !hit; dy++)
      for (let dx = -R; dx <= R; dx++)
        if (raw[(y + dy) * W + (x + dx)]) {
          hit = 1;
          break;
        }
    mask[y * W + x] = hit;
  }

// Remplissage : diffusion (moyenne des voisins) répétée, du grossier au fin.
for (let it = 0; it < 2500; it++) {
  for (let y = LOGO_BOX.y0; y < LOGO_BOX.y1; y++)
    for (let x = LOGO_BOX.x0; x < LOGO_BOX.x1; x++) {
      if (!mask[y * W + x]) continue;
      for (let c = 0; c < 3; c++)
        rgb[(y * W + x) * 3 + c] =
          (px(x - 1, y, c) + px(x + 1, y, c) + px(x, y - 1, c) + px(x, y + 1, c)) / 4;
    }
}
// Grain léger pour fondre la zone remplie dans la photo.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
const png = new PNG({ width: W, height: H });
for (let i = 0; i < W * H; i++) {
  const n = mask[i] ? rand() : 0;
  for (let c = 0; c < 3; c++)
    png.data[i * 4 + c] = Math.max(0, Math.min(255, Math.round((rgb[i * 3 + c] ?? 0) + n)));
  png.data[i * 4 + 3] = 255;
}
const cleaned = PNG.sync.write(png);

// Encodage JPEG par le Chromium local du projet.
const { chromium } = await import('playwright-core');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.setContent(
  `<body style="margin:0"><img src="data:image/png;base64,${cleaned.toString('base64')}" style="display:block"></body>`,
);
const jpg = await page.screenshot({ type: 'jpeg', quality: 84 });
await browser.close();
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'auth-ambiance.jpg'), jpg);
console.info(
  `Photo 043 sans logo écrite : ${join(out, 'auth-ambiance.jpg')} (${String(Math.round(jpg.length / 1024))} Ko)`,
);
