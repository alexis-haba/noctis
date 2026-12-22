// Lecture de tableaux importés sur l'appareil : CSV (séparateur , ou ; détecté, guillemets) et Excel (.xlsx :
// archive ZIP décompressée par le navigateur, première feuille). Aucune donnée ne quitte l'appareil avant
// la prévisualisation.

/** CSV → lignes de cellules. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] ?? '';
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([Uint8Array.from(data)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Fichiers d'une archive ZIP (répertoire central), décompressés à la demande. */
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean) {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('Fichier Excel illisible');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (wanted(name)) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + size);
      out.set(name, dec.decode(method === 8 ? await inflate(raw) : raw));
    }
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64;
  return n - 1;
}

/** Excel (.xlsx) → lignes de cellules de la première feuille. */
export async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(
    buf,
    (n) => n === 'xl/sharedStrings.xml' || n === 'xl/worksheets/sheet1.xml',
  );
  const sheet = files.get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('Feuille Excel introuvable');
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
  const shared = [
    ...xml(files.get('xl/sharedStrings.xml') ?? '<sst/>').getElementsByTagName('si'),
  ].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
  const rows: string[][] = [];
  for (const r of xml(sheet).getElementsByTagName('row')) {
    const cells: string[] = [];
    for (const c of r.getElementsByTagName('c')) {
      const type = c.getAttribute('t');
      const raw =
        type === 'inlineStr'
          ? [...c.getElementsByTagName('t')].map((t) => t.textContent).join('')
          : (c.getElementsByTagName('v')[0]?.textContent ?? '');
      cells[colIndex(c.getAttribute('r') ?? '')] = type === 's' ? (shared[Number(raw)] ?? '') : raw;
    }
    rows.push(Array.from({ length: cells.length }, (_, i) => cells[i] ?? ''));
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** En-têtes normalisés (minuscules, sans accents, espaces → _) ; lignes en objets. */
export function toRecords(rows: string[][]): Record<string, string>[] {
  const [head, ...body] = rows;
  const keys = (head ?? []).map((h) =>
    h
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_'),
  );
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
