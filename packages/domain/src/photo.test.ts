import { describe, expect, it } from 'vitest';
import { webpChunks, webpMetadata } from './photo.ts';

const chunk = (id: string, data: number[]) => [
  ...Buffer.from(id, 'ascii'),
  data.length,
  0,
  0,
  0,
  ...data,
  ...(data.length % 2 ? [0] : []),
];
const webp = (...chunks: number[][]) => {
  const body = [...Buffer.from('WEBP', 'ascii'), ...chunks.flat()];
  return new Uint8Array([...Buffer.from('RIFF', 'ascii'), body.length, 0, 0, 0, ...body]);
};

describe('D68 · métadonnées des images', () => {
  it('liste les morceaux et repère EXIF et XMP', () => {
    const clean = webp(chunk('VP8 ', [1, 2, 3, 4]));
    expect(webpChunks(clean)).toEqual(['VP8 ']);
    expect(webpMetadata(clean)).toEqual([]);
    const dirty = webp(
      chunk('VP8X', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      chunk('VP8 ', [1, 2, 3]),
      chunk('EXIF', [9, 9]),
      chunk('XMP ', [7]),
    );
    expect(webpMetadata(dirty)).toEqual(['EXIF', 'XMP ']);
  });
  it('refuse un fichier tronqué ou qui n’est pas un WebP', () => {
    expect(webpChunks(new Uint8Array(30))).toBeNull();
    const cut = webp(chunk('VP8 ', [1, 2, 3, 4])).slice(0, 22);
    expect(webpChunks(cut)).toBeNull();
  });
});
