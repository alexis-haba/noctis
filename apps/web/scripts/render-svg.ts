// Outil de contrôle visuel : rend un SVG (ou une page) en PNG avec le Chromium local du projet.
// Usage : node apps/web/scripts/render-svg.ts <fichier.svg> <sortie.png>
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium } = await import('playwright-core');
const [svgPath, out] = process.argv.slice(2);
if (!svgPath || !out) throw new Error('Usage : render-svg.ts <svg> <png>');
const svg = readFileSync(svgPath, 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 420 } });
await page.setContent(
  `<body style="margin:0;background:#0F0B1E;display:flex;gap:40px;align-items:center;justify-content:center;height:100vh">
     <div style="width:360px;color:#9B4DFF">${svg}</div>
     <div style="width:120px;color:#9B4DFF">${svg}</div>
     <div style="width:40px;color:#9B4DFF">${svg}</div>
     <div style="width:140px;height:140px;border-radius:32px;background:#9B4DFF;display:grid;place-items:center"><div style="width:100px;color:#0F0B1E">${svg}</div></div>
   </body>`,
);
await page.screenshot({ path: out });
await browser.close();
