/**
 * Coffre local de l'appareil (D11, D21, étape 0.11/0.12).
 *
 * - Chaque compte enrôlé sur l'appareil reçoit une clé locale K (AES-GCM 256), tirée au hasard.
 * - K est enveloppée par une clé dérivée du PIN (PBKDF2-SHA-256) : sans le PIN, K est illisible.
 * - Le jeton de rafraîchissement (et plus tard la boîte d'envoi) est chiffré par K.
 * - Déverrouillage hors ligne : on désenveloppe K localement ; chaque erreur est comptée sur l'appareil,
 *   et au-delà du seuil (D35, 5 par défaut) le PIN est bloqué : le mot de passe, en ligne, est exigé.
 * - Rien n'est effacé automatiquement : un blocage n'efface ni K ni les saisies en attente (D21).
 *
 * Limite connue (docs/05_Securite.md) : un PIN de 6 chiffres ne résiste pas à une extraction
 * du stockage suivie d'une attaque hors ligne ; il protège contre l'accès opportuniste au téléphone.
 */
import { Dexie, type Table } from 'dexie';
import type { WebKey } from './protocol.ts';

export interface VaultProfile {
  accountId: string;
  displayName: string;
  /** Libellé affiché sous le nom (ex. « Serveur · Le Baobab »). */
  subtitle?: string;
  phoneNational?: string;
}

export interface VaultRecord extends VaultProfile {
  salt: Uint8Array;
  iterations: number;
  wrapIv: Uint8Array;
  wrappedKey: Uint8Array;
  failures: number;
  lockedAt: number | null;
  refreshIv?: Uint8Array;
  refreshCipher?: Uint8Array;
  /** D34 : clé d'accord de cet appareil (codes à usage unique, calculables hors ligne), chiffrée avec K. */
  approvalIv?: Uint8Array;
  approvalCipher?: Uint8Array;
  enrolledAt: number;
  lastUnlockAt: number | null;
}

class VaultDb extends Dexie {
  accounts!: Table<VaultRecord, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ accounts: 'accountId' });
  }
}

export type UnlockResult =
  | { ok: true; key: WebKey; record: VaultRecord }
  | { ok: false; reason: 'invalid'; remaining: number }
  | { ok: false; reason: 'locked' | 'not_enrolled' };

export const PBKDF2_ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
/** Les API Web Crypto attendent des tampons « ArrayBuffer » stricts. */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer;

async function pinKey(pin: string, salt: Uint8Array, iterations: number): Promise<WebKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export class DeviceVault {
  private readonly db: VaultDb;
  private readonly iterations: number;
  constructor(opts: { dbName?: string; iterations?: number } = {}) {
    this.db = new VaultDb(opts.dbName ?? 'noctis-vault');
    this.iterations = opts.iterations ?? PBKDF2_ITERATIONS;
  }

  /** Comptes enrôlés sur cet appareil (pour l'écran de déverrouillage). */
  async profiles(): Promise<VaultRecord[]> {
    return this.db.accounts.orderBy('accountId').toArray();
  }
  async get(accountId: string): Promise<VaultRecord | undefined> {
    return this.db.accounts.get(accountId);
  }

  /** Enrôlement après création du PIN validée par le serveur. Remplace un enrôlement précédent du compte. */
  async enrol(profile: VaultProfile, pin: string): Promise<WebKey> {
    if (!/^[0-9]{6}$/.test(pin)) throw new Error('PIN à 6 chiffres attendu');
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
      'decrypt',
    ]);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', k));
    const salt = bytes(16);
    const wrapIv = bytes(12);
    const kek = await pinKey(pin, salt, this.iterations);
    const wrappedKey = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(wrapIv) }, kek, buf(raw)),
    );
    // Copie non exportable pour la session en cours ; la clé brute est effacée de la mémoire.
    const usable = await crypto.subtle.importKey('raw', buf(raw), 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    raw.fill(0);
    const rec: VaultRecord = {
      ...profile,
      salt,
      iterations: this.iterations,
      wrapIv,
      wrappedKey,
      failures: 0,
      lockedAt: null,
      enrolledAt: Date.now(),
      lastUnlockAt: Date.now(),
    };
    await this.db.accounts.put(rec);
    return usable;
  }

  private async unwrap(rec: VaultRecord, pin: string): Promise<WebKey> {
    const kek = await pinKey(pin, rec.salt, rec.iterations);
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(rec.wrapIv) },
      kek,
      buf(rec.wrappedKey),
    );
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  /** Déverrouillage local (hors ligne). `maxFailures` vient de la politique D35. */
  async unlock(accountId: string, pin: string, maxFailures: number): Promise<UnlockResult> {
    const rec = await this.db.accounts.get(accountId);
    if (!rec) return { ok: false, reason: 'not_enrolled' };
    if (rec.lockedAt) return { ok: false, reason: 'locked' };
    try {
      const key = await this.unwrap(rec, pin);
      await this.db.accounts.update(accountId, { failures: 0, lastUnlockAt: Date.now() });
      return { ok: true, key, record: { ...rec, failures: 0 } };
    } catch {
      const failures = rec.failures + 1;
      const locked = failures >= maxFailures;
      await this.db.accounts.update(accountId, { failures, lockedAt: locked ? Date.now() : null });
      return locked
        ? { ok: false, reason: 'locked' }
        : { ok: false, reason: 'invalid', remaining: maxFailures - failures };
    }
  }

  /** Le serveur a refusé ou bloqué le PIN : on aligne l'état local (le serveur fait foi). */
  async markLocked(accountId: string): Promise<void> {
    await this.db.accounts.update(accountId, { lockedAt: Date.now() });
  }

  /** Chiffre et conserve le jeton de rafraîchissement avec K. */
  async storeRefresh(accountId: string, key: WebKey, refreshToken: string): Promise<void> {
    const iv = bytes(12);
    const c = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, enc.encode(refreshToken)),
    );
    await this.db.accounts.update(accountId, { refreshIv: iv, refreshCipher: c });
  }
  async readRefresh(accountId: string, key: WebKey): Promise<string | null> {
    const rec = await this.db.accounts.get(accountId);
    if (!rec?.refreshIv || !rec.refreshCipher) return null;
    const p = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(rec.refreshIv) },
      key,
      buf(rec.refreshCipher),
    );
    return dec.decode(p);
  }

  /** D34 : clé d'accord reçue à la création du PIN, chiffrée avec K (jamais en clair sur l'appareil). */
  async storeApprovalKey(accountId: string, key: WebKey, approvalKey: string): Promise<void> {
    const iv = bytes(12);
    const c = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, enc.encode(approvalKey)),
    );
    await this.db.accounts.update(accountId, { approvalIv: iv, approvalCipher: c });
  }
  async readApprovalKey(accountId: string, key: WebKey): Promise<string | null> {
    const rec = await this.db.accounts.get(accountId);
    if (!rec?.approvalIv || !rec.approvalCipher) return null;
    const p = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(rec.approvalIv) },
      key,
      buf(rec.approvalCipher),
    );
    return dec.decode(p);
  }

  /**
   * Retrait volontaire d'un compte de l'appareil (« Oublier ce téléphone »).
   * `pendingCount` : opérations non accusées par le serveur — refus s'il en reste (D21).
   */
  async forget(accountId: string, pendingCount: number): Promise<void> {
    if (pendingCount > 0)
      throw new Error('Des saisies attendent encore leur envoi : rien n’est effacé');
    await this.db.accounts.delete(accountId);
  }

  close(): void {
    this.db.close();
  }
}
