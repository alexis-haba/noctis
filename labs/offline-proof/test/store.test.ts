import { describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import type { Operation } from '../src/protocol.ts';
import { OpStore } from '../server/store.ts';

const device = uuidv7();
const op = (seq: number, amountFg = 10000): Operation => ({
  id: uuidv7(),
  deviceId: device,
  seq,
  createdAt: '2026-12-14T23:10:00.000Z',
  payload: { label: '2 Guiluxe', amountFg },
});

describe('magasin idempotent du labo', () => {
  it('même opération envoyée 3 fois → 1 seul effet, résultats identiques', () => {
    const s = new OpStore();
    const o = op(1);
    const [a, b, c] = [s.apply([o]), s.apply([o]), s.apply([o])];
    expect(a[0]).toEqual({ id: o.id, status: 'applied', serverSeq: 1 });
    expect(b[0]).toEqual({ id: o.id, status: 'duplicate', serverSeq: 1 });
    expect(c[0]).toEqual(b[0]);
    expect(s.summary().count).toBe(1);
  });

  it('même identifiant, contenu différent → refus sans effet', () => {
    const s = new OpStore();
    const o = op(1);
    s.apply([o]);
    const r = s.apply([{ ...o, payload: { ...o.payload, amountFg: 11000 } }]);
    expect(r[0]?.status).toBe('conflict');
    expect(s.summary()).toMatchObject({ count: 1, conflictsRefused: 1 });
  });

  it('refuse les montants non entiers et les identifiants qui ne sont pas des UUIDv7', () => {
    const s = new OpStore();
    expect(s.apply([op(1, 1000.5)])[0]?.status).toBe('conflict');
    expect(s.apply([{ ...op(2), id: crypto.randomUUID() }])[0]?.status).toBe('conflict');
    expect(s.summary().count).toBe(0);
  });

  it('des opérations distinctes identiques en apparence sont toutes conservées', () => {
    const s = new OpStore();
    s.apply([op(1), op(2)]);
    expect(s.summary().count).toBe(2);
  });
});
