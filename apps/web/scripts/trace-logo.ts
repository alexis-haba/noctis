// Vectorisation du logo hibou D6 (D5) à partir de la planche 040 des sources (lecture seule).
// Le dessin n'est PAS redessiné : le motif violet est seuillé puis tracé (potrace). Usage ponctuel :
//   node apps/web/scripts/trace-logo.ts <chemin de 040_Presentation_du_logo_hibou_D6.png>
// Sortie : packages/ui/src/assets/owl-d6.svg (couleur pilotée par currentColor).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import potraceModule from 'potrace';

/** Paquet sans types : seule la fonction utilisée est décrite. */
interface Potrace {
  trace(
    img: Buffer,
    opts: Record<string, unknown>,
    cb: (err: Error | null, svg: string) => void,
  ): void;
}
const potrace = potraceModule as unknown as Potrace;

const src = process.argv[2];
if (!src) throw new Error('Chemin de la planche 040 requis');
const img = PNG.sync.read(readFileSync(src));
// Zone du grand logo (fond Minuit), au-dessus du nom NOCTIS.
const box = { x: 470, y: 45, w: 600, h: 430 };
const mask = new PNG({ width: box.w, height: box.h });
let lit = 0;
for (let y = 0; y < box.h; y++)
  for (let x = 0; x < box.w; x++) {
    const i = ((box.y + y) * img.width + box.x + x) * 4;
    const r = img.data[i] ?? 0;
    const g = img.data[i + 1] ?? 0;
    const b = img.data[i + 2] ?? 0;
    const violet = b > 150 && r > 90 && g < 110 && b - g > 90;
    const o = (y * box.w + x) * 4;
    const v = violet ? 0 : 255;
    if (violet) lit++;
    mask.data[o] = v;
    mask.data[o + 1] = v;
    mask.data[o + 2] = v;
    mask.data[o + 3] = 255;
  }
const buf = PNG.sync.write(mask);
const svg: string = await new Promise((ok, ko) => {
  potrace.trace(
    buf,
    { threshold: 128, turdSize: 40, optTolerance: 0.3, alphaMax: 1, color: 'currentColor' },
    (err, out) => {
      if (err) ko(err);
      else ok(out);
    },
  );
});
const d = /d="([^"]+)"/.exec(svg)?.[1];
if (!d) throw new Error('Tracé vide');
const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box.w} ${box.h}" role="img" aria-label="NOCTIS"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>\n`;
const dest = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../packages/ui/src/assets/owl-d6.svg',
);
writeFileSync(dest, out);
writeFileSync(
  dest.replace(/\.svg$/, '.ts'),
  `// Logo hibou D6 (D5), vectorisé depuis la planche 040 des maquettes (apps/web/scripts/trace-logo.ts).\n// Ne pas redessiner : le tracé reproduit le dessin validé.\nexport const OWL_VIEWBOX = '0 0 ${String(box.w)} ${String(box.h)}';\nexport const OWL_PATH =\n  '${d}';\n`,
);
console.info(
  `Logo tracé : ${String(lit)} pixels violets, ${String(d.length)} caractères de tracé → ${dest}`,
);
