// D66 : photos de produits. Compression sur l'appareil (carré, WebP, 60 Ko au plus) ; cache hors ligne dans le
// Cache Storage (images immuables : un nouvel identifiant à chaque photo) ; à défaut, vignette typographique.
import { MAX_PHOTO_BYTES } from '@noctis/domain';
import type { PhotoRef } from '@noctis/sync/service';
import { useEffect, useState } from 'react';
import { useSession } from './session.tsx';

export type PhotoSource = PhotoRef | { kind: 'platform'; id: string };

const CACHE = 'noctis-photos-v1';
const urls = new Map<string, string>();

export const photoPath = (r: PhotoSource): string =>
  r.kind === 'club'
    ? `/api/club/photos/${r.id}`
    : r.kind === 'library'
      ? `/api/club/library/images/${r.id}`
      : `/api/platform/catalog/images/${r.id}`;

/** Image locale si elle est en cache ; sinon téléchargée (si réseau et jeton), puis gardée hors ligne. */
export async function loadPhoto(r: PhotoSource, token: string | null): Promise<string | null> {
  const key = photoPath(r);
  const known = urls.get(key);
  if (known) return known;
  if (typeof caches === 'undefined') return null;
  const cache = await caches.open(CACHE);
  let res = await cache.match(key);
  if (!res && token) {
    try {
      const f = await fetch(key, { headers: { authorization: `Bearer ${token}` } });
      if (f.ok && f.headers.get('content-type') === 'image/webp') {
        await cache.put(key, f.clone());
        res = f;
      }
    } catch {
      /* hors ligne : vignette typographique en attendant */
    }
  }
  if (!res) return null;
  const url = URL.createObjectURL(await res.blob());
  urls.set(key, url);
  return url;
}

/** Préchargement (catalogue du service) : chaque image est gardée pour la prochaine coupure. */
export async function prefetchPhotos(refs: PhotoSource[], token: string | null): Promise<void> {
  for (const r of refs) await loadPhoto(r, token).catch(() => null);
}

export function usePhoto(r: PhotoSource | null | undefined): string | null {
  const s = useSession();
  const token = s.tokens?.accessToken ?? null;
  const key = r ? photoPath(r) : null;
  const [url, setUrl] = useState<string | null>(key ? (urls.get(key) ?? null) : null);
  useEffect(() => {
    let live = true;
    if (!r) {
      setUrl(null);
      return;
    }
    void loadPhoto(r, token).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [key, token]);
  return url;
}

const toBase64 = async (b: Blob): Promise<string> => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/**
 * Recadre au centre en carré, réduit et compresse en WebP jusqu'à 60 Ko au plus (qualité puis taille).
 * Renvoie le contenu en base64, prêt pour l'opération `product.photo` ou la bibliothèque.
 */
export async function compressPhoto(file: Blob): Promise<{ data: string; bytes: number }> {
  const bmp = await createImageBitmap(file);
  const side0 = Math.min(bmp.width, bmp.height);
  const sx = (bmp.width - side0) / 2;
  const sy = (bmp.height - side0) / 2;
  let side = Math.min(640, side0);
  let quality = 0.82;
  for (let i = 0; i < 14; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(bmp, sx, sy, side0, side0, 0, 0, side, side);
    const blob = await new Promise<Blob | null>((ok) => {
      canvas.toBlob(ok, 'image/webp', quality);
    });
    if (!blob || blob.type !== 'image/webp')
      throw new Error(
        'Ce navigateur ne sait pas compresser en WebP : utilisez un autre navigateur',
      );
    if (blob.size <= MAX_PHOTO_BYTES) return { data: await toBase64(blob), bytes: blob.size };
    if (quality > 0.5) quality -= 0.1;
    else side = Math.round(side * 0.8);
  }
  throw new Error('Photo trop lourde, même compressée');
}

/** Image téléchargée pour être recompressée sur l'appareil (suggestion : bibliothèque ou source autorisée). */
export async function fetchImage(path: string, token: string | null): Promise<Blob> {
  const f = await fetch(path, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  if (!f.ok) throw new Error('Image indisponible');
  return f.blob();
}

/** Lecture d'une photo du club en base64 (proposition au catalogue central). */
export async function photoBase64(r: PhotoRef, token: string | null): Promise<string | null> {
  const url = await loadPhoto(r, token);
  if (!url) return null;
  const b = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
