// Identité de l'appareil : UUIDv7 généré une fois sur l'appareil (D12), jamais réattribué.
const KEY = 'noctis.deviceId';

export function uuidv7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function deviceId(): string {
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = uuidv7();
    localStorage.setItem(KEY, id);
  }
  return id;
}

export function platform(): 'android' | 'ios' | 'desktop' | 'other' {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'desktop';
  return 'other';
}

export const PLATFORM_LABEL: Record<string, string> = {
  android: 'Téléphone Android',
  ios: 'iPhone',
  desktop: 'Ordinateur',
  other: 'Appareil',
};

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Patron',
  partner: 'Associé',
  head_manager: 'Gérant principal',
  manager: 'Gérant',
  waiter: 'Serveur',
};
