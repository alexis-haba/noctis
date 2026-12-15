// Extrait le visuel d'ambiance de la connexion grand écran depuis la maquette 043 choisie
// (panneau gauche : salle, faisceaux violets, logo D6). Source en lecture seule.
// Usage : node apps/web/scripts/extract-art.ts <dossier public>
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const SOURCE =
  'C:/Users/cecea/Downloads/NOCTIS_Projet_complet/NOCTIS/06_Images/043_Connexion_NOCTIS_ambiance_nocturne.png';
const CLIP = { x: 0, y: 0, width: 734, height: 992 }; // panneau photo de la maquette 043

const [out] = process.argv.slice(2);
if (!out) throw new Error('Usage : extract-art.ts <dossier public>');

const { chromium } = await import('playwright-core');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1586, height: 992 } });
const b64 = readFileSync(SOURCE).toString('base64');
await page.setContent(
  `<body style="margin:0"><img src="data:image/png;base64,${b64}" style="display:block"></body>`,
);
const jpg = await page.screenshot({ clip: CLIP, type: 'jpeg', quality: 82 });
await browser.close();
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'auth-ambiance.jpg'), jpg);
console.info(
  `Visuel 043 écrit : ${join(out, 'auth-ambiance.jpg')} (${Math.round(jpg.length / 1024)} Ko)`,
);
