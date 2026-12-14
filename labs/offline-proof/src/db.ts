// Stockage local IndexedDB (Dexie) : boîte d'envoi et métadonnées de l'appareil.
import Dexie, { type EntityTable } from 'dexie';
import { v7 as uuidv7 } from 'uuid';
import type { Operation, OpPayload } from './protocol.ts';

/** États affichés (CLAUDE.md, vocabulaire) : Sur ce téléphone → Envoyée → Reçue / À vérifier. */
export type LocalState = 'local' | 'sent' | 'received' | 'review';

export interface OutboxRow extends Operation {
  state: LocalState;
  attempts: number;
  serverSeq?: number;
  lastError?: string;
}

interface Meta {
  key: string;
  value: string | number;
}

class LabDb extends Dexie {
  outbox!: EntityTable<OutboxRow, 'id'>;
  meta!: EntityTable<Meta, 'key'>;
  constructor() {
    // Une base par (utilisateur, club) en production ; un seul profil fictif ici.
    super('noctis-lab-offline');
    this.version(1).stores({ outbox: 'id, seq, state', meta: 'key' });
  }
}

export const db = new LabDb();

async function deviceId(): Promise<string> {
  const row = await db.meta.get('deviceId');
  if (typeof row?.value === 'string') return row.value;
  const id = uuidv7();
  await db.meta.put({ key: 'deviceId', value: id });
  return id;
}

/** Enregistre une opération : identifiant et séquence attribués dans la même transaction. */
export async function record(payload: OpPayload): Promise<OutboxRow> {
  const dev = await deviceId();
  return db.transaction('rw', db.outbox, db.meta, async () => {
    const last = await db.meta.get('seq');
    const seq = (typeof last?.value === 'number' ? last.value : 0) + 1;
    await db.meta.put({ key: 'seq', value: seq });
    const row: OutboxRow = {
      id: uuidv7(),
      deviceId: dev,
      seq,
      createdAt: new Date().toISOString(),
      payload,
      state: 'local',
      attempts: 0,
    };
    await db.outbox.add(row);
    return row;
  });
}

export const toOperation = ({
  id,
  deviceId: d,
  seq,
  createdAt,
  payload,
}: OutboxRow): Operation => ({
  id,
  deviceId: d,
  seq,
  createdAt,
  payload,
});
