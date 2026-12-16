import { describe, expect, it } from 'vitest';
import { encode } from 'uqr';
import type { OperationEnvelope } from '@noctis/domain';
import { decodeQr, decodeQr2, encodeQr, encodeQr2, fromBase45, toBase45 } from './compact.ts';
import {
  encodeQr1,
  generateDeviceKey,
  signEnvelope,
  uuidv7,
  verifyEnvelope,
  type SignedOp,
} from './protocol.ts';
import { operationRescueCode, QrAssembler, splitQr } from './rescue.ts';

const clubId = uuidv7();
const memberId = uuidv7();
const deviceId = uuidv7();

function order(lines: number, extra: Record<string, unknown> = {}): OperationEnvelope {
  return {
    id: uuidv7(),
    clubId,
    type: 'order.create',
    schemaVersion: 1,
    deviceId,
    deviceSeq: 184,
    memberId,
    occurredAt: '2026-12-16T23:42:17.512Z',
    clockOffsetMs: -1240,
    capturedOffline: true,
    source: 'app',
    payload: {
      orderId: uuidv7(),
      nightId: uuidv7(),
      counterId: uuidv7(),
      tab: {
        tabId: uuidv7(),
        isNew: true,
        tableId: uuidv7(),
        customerLabel: 'Anniversaire Aïssatou',
      },
      lines: Array.from({ length: lines }, (_, i) => ({
        lineId: uuidv7(),
        saleFormatId: uuidv7(),
        qty: 1 + (i % 3),
      })),
      ...extra,
    },
  };
}

async function signed(env: OperationEnvelope): Promise<SignedOp> {
  const k = await generateDeviceKey();
  return { env, sig: await signEnvelope(k.privateKey, env) };
}

/** Version du QR (1 à 40) en correction L, comme à l'écran. */
const version = (text: string) => {
  try {
    return String(encode(text, { ecc: 'L', boostEcc: false }).version);
  } catch {
    return '>40';
  }
};

describe('QR compact NX2', () => {
  it('Base45 (RFC 9285) : exemples de la norme et aller-retour', () => {
    const enc = (s: string) => toBase45(new TextEncoder().encode(s));
    expect(enc('AB')).toBe('BB8');
    expect(enc('Hello!!')).toBe('%69 VD92EX0');
    expect(enc('base-45')).toBe('UJCLQE7W581');
    expect(new TextDecoder().decode(fromBase45('QED8WEX0')!)).toBe('ietf!');
    expect(fromBase45('GGW')).toBeNull(); // 65 536 : hors bornes
    const bytes = Uint8Array.from({ length: 257 }, (_, i) => (i * 37) % 256);
    expect(fromBase45(toBase45(bytes))).toEqual(bytes);
  });

  it('reconstruit exactement la saisie : la signature d’origine se vérifie toujours', async () => {
    const k = await generateDeviceKey();
    const env = order(4);
    const op = { env, sig: await signEnvelope(k.privateKey, env) };
    const text = encodeQr(op);
    expect(text.startsWith('NX2:')).toBe(true);
    expect(text).toMatch(/^[0-9A-Z $%*+\-./:]+$/); // entièrement alphanumérique (mode QR dense)
    const back = decodeQr(text)!;
    expect(back.sig).toBe(op.sig);
    expect(back.env).toEqual(env);
    expect(await verifyEnvelope(k.publicKey, back.env, back.sig)).toBe(true);
  });

  it('un QR NX2 modifié ne se relit pas, ou ne se vérifie plus', async () => {
    const k = await generateDeviceKey();
    const env = order(2);
    const text = encodeQr({ env, sig: await signEnvelope(k.privateKey, env) });
    for (let i = 10; i < text.length; i += 7) {
      const c = text.charAt(i) === 'A' ? 'B' : 'A';
      const bad = decodeQr(text.slice(0, i) + c + text.slice(i + 1));
      if (bad) expect(await verifyEnvelope(k.publicKey, bad.env, bad.sig)).toBe(false);
    }
  });

  it('NX1 reste lu ; une enveloppe non reconstructible repasse en NX1', async () => {
    const op = await signed(order(1));
    const v1 = encodeQr1(op);
    expect(decodeQr(v1)).toEqual(op);
    // Un UUID hors forme canonique (majuscules) est gardé tel quel : reconstruction exacte.
    const upper = await signed({ ...order(1), deviceId: deviceId.toUpperCase() });
    expect(decodeQr(encodeQr(upper))).toEqual(upper);
    // Signature d'un format inattendu : repli NX1, jamais d'altération.
    const odd = { ...op, sig: op.sig.slice(0, 60) };
    expect(encodeQr2(odd)).toBeNull();
    expect(encodeQr(odd).startsWith('NX1:')).toBe(true);
    expect(decodeQr2('NX2:%%%')).toBeNull();
  });

  it('commandes courantes (1 à 8 lignes) : un seul QR ; découpage seulement au-delà', async () => {
    const rows: string[] = [];
    for (const n of [1, 3, 5, 8, 12, 20, 30]) {
      const op = await signed(order(n));
      const v1 = encodeQr1(op);
      const v2 = encodeQr(op);
      const p1 = splitQr(v1, op.env.id);
      const p2 = splitQr(v2, op.env.id);
      rows.push(
        `${String(n).padStart(2)} lignes : NX1 ${String(v1.length).padStart(5)} car. v${version(v1)} ×${String(p1.length)} | NX2 ${String(v2.length).padStart(5)} car. v${version(v2)} ×${String(p2.length)}`,
      );
      if (n <= 8) expect(p2).toHaveLength(1);
      expect(p2.length).toBeLessThanOrEqual(p1.length);
      // Les morceaux NX2 restent alphanumériques et se réassemblent.
      for (const p of p2) expect(p).toMatch(/^[0-9A-Z $%*+\-./:]+$/);
      const asm = new QrAssembler();
      let out: ReturnType<QrAssembler['push']> = null;
      for (const p of [...p2].reverse()) out = asm.push(p);
      expect(out).toEqual({ done: v2 });
    }
    console.info(`Tailles des QR (correction L)\n${rows.join('\n')}`);
  }, 20_000);

  it('D51 : code de secours identique quel que soit le format du QR', async () => {
    const op = await signed(order(3));
    const code = await operationRescueCode(clubId, op.env.id);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(await operationRescueCode(clubId.toUpperCase(), op.env.id)).toBe(code);
    expect(await operationRescueCode(clubId, uuidv7())).not.toBe(code);
  });
});
