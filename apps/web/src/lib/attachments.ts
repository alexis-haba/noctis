// D101 : justificatifs (photo d'une facture, d'un bon, PDF). Compression sur l'appareil ; déclaration par une
// opération (`attachment.add`, boîte d'envoi) puis envoi du contenu à part, vérifié par son empreinte. Le contenu
// attend dans le Cache Storage jusqu'à l'accusé du serveur (D21 : rien n'est supprimé avant).
const CACHE = 'noctis-attachments-pending-v1';
const MAX_BYTES = 760_000;
const key = (id: string) => `/pending-attachments/${id}`;

export interface PreparedDocument {
  blob: Blob;
  mime: 'image/jpeg' | 'application/pdf';
  sizeBytes: number;
  sha256: string;
}

async function sha256(blob: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Photo réduite (1 600 px au plus, JPEG) jusqu'à la limite d'envoi ; PDF accepté tel quel s'il est assez léger. */
export async function prepareDocument(file: File): Promise<PreparedDocument> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_BYTES) throw new Error('PDF trop lourd : photographiez plutôt le document');
    return {
      blob: file,
      mime: 'application/pdf',
      sizeBytes: file.size,
      sha256: await sha256(file),
    };
  }
  const bmp = await createImageBitmap(file);
  let side = Math.min(1600, Math.max(bmp.width, bmp.height));
  let quality = 0.78;
  for (let i = 0; i < 12; i++) {
    const scale = side / Math.max(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => {
      canvas.toBlob(ok, 'image/jpeg', quality);
    });
    if (blob && blob.size <= MAX_BYTES)
      return { blob, mime: 'image/jpeg', sizeBytes: blob.size, sha256: await sha256(blob) };
    if (quality > 0.5) quality -= 0.1;
    else side = Math.round(side * 0.8);
  }
  throw new Error('Photo trop lourde, même compressée');
}

/** Garde le contenu sur l'appareil jusqu'à son envoi confirmé. */
export async function keepPending(attachmentId: string, blob: Blob): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE);
  await cache.put(key(attachmentId), new Response(blob));
}

export async function pendingCount(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  return (await (await caches.open(CACHE)).keys()).length;
}

const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/**
 * Envoie les contenus en attente. Un justificatif pas encore déclaré au serveur (opération non synchronisée) reste en
 * attente ; il n'est retiré de l'appareil qu'après l'accusé de réception.
 */
export async function flushAttachments(
  call: (path: string, body: unknown) => Promise<unknown>,
): Promise<number> {
  if (typeof caches === 'undefined' || !navigator.onLine) return pendingCount();
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) {
    const id = new URL(req.url).pathname.split('/').pop() ?? '';
    const res = await cache.match(req);
    if (!res) continue;
    try {
      await call(`/club/attachments/${id}`, { data: await toBase64(await res.blob()) });
      await cache.delete(req);
    } catch {
      // Réseau coupé, opération pas encore appliquée ou contenu refusé : on garde et on réessaiera.
    }
  }
  return pendingCount();
}
