// Photo d'ambiance Nuit Indigo des écrans d'accès : versions WebP légères tirées du visuel original
// (dossier Nuit Indigo · Authentification, en lecture seule). Grand écran 1400 px, téléphone 800 px.
// Traitement léger pour l'harmoniser avec les tableaux de bord : noirs ramenés vers l'indigo.
// Usage : node apps/web/scripts/make-ambiance.ts [source] [dossier public]
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
const SOURCE = resolve(
  process.argv[2] ??
    'C:/Users/cecea/Downloads/NOCTIS-Nuit-Indigo-Authentification/Visuels/Nuit-Indigo.png',
);
const OUT = resolve(process.argv[3] ?? join(ROOT, 'apps/web/public'));
const SIZES = [
  { file: 'auth-indigo-1400.webp', width: 1400, quality: 0.7 },
  { file: 'auth-indigo-800.webp', width: 800, quality: 0.68 },
];

const data = `data:image/png;base64,${readFileSync(SOURCE).toString('base64')}`;
const browser = await chromium.launch();
const page = await browser.newPage();
for (const s of SIZES) {
  const b64 = await page.evaluate(
    async ({ src, width, quality }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const height = Math.round((img.naturalHeight * width) / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const g = c.getContext('2d');
      if (!g) throw new Error('canvas');
      g.drawImage(img, 0, 0, width, height);
      // Voile indigo très léger : les noirs prennent la teinte du fond #080610.
      g.globalCompositeOperation = 'lighten';
      g.fillStyle = 'rgb(10 7 22)';
      g.fillRect(0, 0, width, height);
      const url = c.toDataURL('image/webp', quality);
      return url.slice(url.indexOf(',') + 1);
    },
    { src: data, width: s.width, quality: s.quality },
  );
  const path = join(OUT, s.file);
  writeFileSync(path, Buffer.from(b64, 'base64'));
  console.info(`${s.file} : ${String(Math.round(statSync(path).size / 1024))} Ko`);
}
await browser.close();
