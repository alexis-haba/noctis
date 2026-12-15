// Génère les icônes de l'application à partir du SEUL tracé validé du logo hibou D6
// (packages/ui/src/assets/owl-d6.ts, vectorisé depuis la planche 040). Aucun autre pictogramme.
// Modèle : l'icône d'application de la planche 040 — carré arrondi violet, hibou en Minuit.
// Usage : node apps/web/scripts/make-icons.ts <dossier public> [<autre dossier public> ...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWL_PATH, OWL_VIEWBOX } from '../../../packages/ui/src/assets/owl-d6.ts';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');

const VIOLET = '#9B45FD'; // violet du logo relevé sur la planche 040
const MIDNIGHT = '#0F0B26'; // Minuit G2

const [, , vbW = '600', vbH = '430'] = OWL_VIEWBOX.split(' ');
const W = Number(vbW);
const H = Number(vbH);

/** Icône carrée : fond violet (arrondi ou plein), hibou centré occupant `scale` de la largeur. */
function iconSvg(size: number, opts: { radius: number; scale: number }): string {
  const owlW = size * opts.scale;
  const owlH = (owlW * H) / W;
  const x = (size - owlW) / 2;
  const y = (size - owlH) / 2 + size * 0.02; // léger abaissement optique (bec)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * opts.radius}" fill="${VIOLET}"/>
  <svg x="${x}" y="${y}" width="${owlW}" height="${owlH}" viewBox="${OWL_VIEWBOX}">
    <path fill="${MIDNIGHT}" fill-rule="evenodd" d="${OWL_PATH}"/>
  </svg>
</svg>`;
}

const outs = process.argv.slice(2);
if (outs.length === 0) throw new Error('Usage : make-icons.ts <dossier public> [...]');

const { chromium } = await import('playwright-core');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svg: string, size: number): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  return page.locator('svg').first().screenshot({ omitBackground: true });
}

const files: Record<string, Buffer | string> = {
  // « any » : carré arrondi comme sur la planche 040 (coins transparents)
  'icon-192.png': await png(iconSvg(192, { radius: 0.22, scale: 0.7 }), 192),
  'icon-512.png': await png(iconSvg(512, { radius: 0.22, scale: 0.7 }), 512),
  // « maskable » : fond plein, hibou dans la zone sûre (cercle de 80 %)
  'icon-maskable-512.png': await png(iconSvg(512, { radius: 0, scale: 0.56 }), 512),
  // iOS arrondit lui-même : fond plein
  'apple-touch-icon.png': await png(iconSvg(180, { radius: 0, scale: 0.68 }), 180),
  'favicon.svg': iconSvg(64, { radius: 0.22, scale: 0.78 }),
};
await browser.close();

for (const dir of outs) {
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  console.info(`Icônes D6 écrites dans ${dir} : ${Object.keys(files).join(', ')}`);
}
