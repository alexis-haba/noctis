// Magasin d'opérations idempotent du labo (préfigure le journal d'opérations de l'étape 0.6).
// Règle : même identifiant + même contenu → même résultat ; même identifiant + contenu différent → refus.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Operation, OpResult, Summary } from '../src/protocol.ts';

interface Stored {
  readonly op: Operation;
  readonly hash: string;
  readonly serverSeq: number;
  readonly receivedAt: string;
}

const UUIDV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Empreinte du contenu métier (ordre des clés normalisé). */
export function contentHash(op: Operation): string {
  const canon = JSON.stringify([
    op.deviceId,
    op.seq,
    op.createdAt,
    op.payload.label,
    op.payload.amountFg,
  ]);
  return createHash('sha256').update(canon).digest('hex');
}

export function validate(op: unknown): string | null {
  const o = op as Partial<Operation> | null;
  if (!o || typeof o !== 'object') return 'opération illisible';
  if (typeof o.id !== 'string' || !UUIDV7.test(o.id)) return 'identifiant UUIDv7 invalide';
  if (typeof o.deviceId !== 'string' || !UUIDV7.test(o.deviceId)) return 'appareil invalide';
  if (!Number.isSafeInteger(o.seq) || (o.seq ?? 0) < 1) return 'séquence invalide';
  if (typeof o.createdAt !== 'string' || Number.isNaN(Date.parse(o.createdAt)))
    return 'date invalide';
  const p = o.payload;
  if (!p || typeof p.label !== 'string' || p.label.length > 200) return 'libellé invalide';
  if (!Number.isSafeInteger(p.amountFg) || p.amountFg < 0) return 'montant invalide (FG entiers)';
  return null;
}

export class OpStore {
  private readonly byId = new Map<string, Stored>();
  private lastServerSeq = 0;
  private duplicates = 0;
  private conflicts = 0;
  private readonly file: string | undefined;

  constructor(file?: string) {
    this.file = file;
    if (file && existsSync(file)) {
      const rows = JSON.parse(readFileSync(file, 'utf8')) as Stored[];
      for (const r of rows) {
        this.byId.set(r.op.id, r);
        this.lastServerSeq = Math.max(this.lastServerSeq, r.serverSeq);
      }
    }
  }

  /** Applique un lot. Synchrone : aucune entrelacement possible entre deux requêtes. */
  apply(ops: readonly Operation[]): OpResult[] {
    const results: OpResult[] = [];
    let changed = false;
    for (const op of ops) {
      const invalid = validate(op);
      if (invalid) {
        this.conflicts++;
        results.push({
          id: String((op as { id?: unknown }).id),
          status: 'conflict',
          reason: invalid,
        });
        continue;
      }
      const hash = contentHash(op);
      const known = this.byId.get(op.id);
      if (known) {
        if (known.hash === hash) {
          this.duplicates++;
          results.push({ id: op.id, status: 'duplicate', serverSeq: known.serverSeq });
        } else {
          this.conflicts++;
          results.push({
            id: op.id,
            status: 'conflict',
            reason: 'même identifiant, contenu différent : refusé',
          });
        }
        continue;
      }
      const stored: Stored = {
        op,
        hash,
        serverSeq: ++this.lastServerSeq,
        receivedAt: new Date().toISOString(),
      };
      this.byId.set(op.id, stored);
      changed = true;
      results.push({ id: op.id, status: 'applied', serverSeq: stored.serverSeq });
    }
    if (changed) this.persist();
    return results;
  }

  summary(): Summary {
    return {
      count: this.byId.size,
      lastServerSeq: this.lastServerSeq,
      duplicatesRefused: this.duplicates,
      conflictsRefused: this.conflicts,
    };
  }

  reset(): void {
    this.byId.clear();
    this.lastServerSeq = 0;
    this.duplicates = 0;
    this.conflicts = 0;
    this.persist();
  }

  /** Écriture atomique (fichier temporaire puis renommage). */
  private persist(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.byId.values()]));
    renameSync(tmp, this.file);
  }
}
