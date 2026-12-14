// Envoi de la boîte d'envoi : déclenché à l'ouverture, au retour au premier plan, à l'événement
// « online », à intervalle régulier et sur « Réessayer » (iOS n'offre pas Background Sync).
// Rien n'est supprimé localement : une opération reçue est seulement marquée « Reçue » (D21).
import { db, toOperation, type OutboxRow } from './db.ts';
import type { Operation, PushResponse } from './protocol.ts';

export type SyncOutcome = { sent: number; received: number; conflicts: number; error?: string };

export async function push(ops: readonly Operation[], query = ''): Promise<PushResponse> {
  const res = await fetch(`/api/ops${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ops }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as PushResponse;
}

async function syncOnce(): Promise<SyncOutcome> {
  const pending: OutboxRow[] = await db.outbox.where('state').anyOf('local', 'sent').sortBy('seq');
  if (pending.length === 0) return { sent: 0, received: 0, conflicts: 0 };
  // Marqué « Envoyée » avant l'envoi : si la réponse se perd, l'état reste honnête.
  await db.outbox.bulkUpdate(
    pending.map((p) => ({
      key: p.id,
      changes: { state: 'sent' as const, attempts: p.attempts + 1 },
    })),
  );
  try {
    const { results } = await push(pending.map(toOperation));
    let received = 0;
    let conflicts = 0;
    await db.transaction('rw', db.outbox, async () => {
      for (const r of results) {
        if (r.status === 'conflict') {
          conflicts++;
          await db.outbox.update(r.id, { state: 'review', lastError: r.reason });
        } else {
          received++;
          await db.outbox.update(r.id, { state: 'received', serverSeq: r.serverSeq });
        }
      }
    });
    return { sent: pending.length, received, conflicts };
  } catch (e) {
    return {
      sent: pending.length,
      received: 0,
      conflicts: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Un seul envoi à la fois, même avec plusieurs onglets ouverts (Web Locks si disponible). */
export async function sync(): Promise<SyncOutcome> {
  if ('locks' in navigator) {
    return navigator.locks.request('noctis-lab-sync', { ifAvailable: true }, async (lock) =>
      lock ? syncOnce() : { sent: 0, received: 0, conflicts: 0, error: 'envoi déjà en cours' },
    );
  }
  return syncOnce();
}
