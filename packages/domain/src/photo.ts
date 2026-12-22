// D68 : contrôle des images WebP (format RIFF). Une image qui porte des métadonnées (EXIF, XMP : appareil,
// position, date…) est refusée ; l'application recompresse toujours sur l'appareil, ce qui les retire.

const ascii = (b: Uint8Array, at: number) =>
  String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

/** Morceaux RIFF d'un WebP (null si le fichier n'est pas un WebP bien formé). */
export function webpChunks(b: Uint8Array): string[] | null {
  if (b.length < 20 || ascii(b, 0) !== 'RIFF' || ascii(b, 8) !== 'WEBP') return null;
  const out: string[] = [];
  let at = 12;
  while (at + 8 <= b.length) {
    const id = ascii(b, at);
    const size =
      (b[at + 4] ?? 0) |
      ((b[at + 5] ?? 0) << 8) |
      ((b[at + 6] ?? 0) << 16) |
      ((b[at + 7] ?? 0) << 24);
    if (size < 0 || at + 8 + size > b.length) return null;
    out.push(id);
    at += 8 + size + (size % 2);
  }
  return out;
}

/** Métadonnées personnelles possibles dans un WebP (vide : image acceptable). */
export function webpMetadata(b: Uint8Array): string[] {
  return (webpChunks(b) ?? []).filter((c) => c === 'EXIF' || c === 'XMP ');
}
