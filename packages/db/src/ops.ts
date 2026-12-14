// Fabrique d'opérations pour le seed, les tests et la simulation : imite un appareil (UUIDv7 à la saisie,
// numéro de séquence par appareil, heure de l'appareil).
import type { OperationEnvelope, OperationType, Payload } from '@noctis/domain';
import { v7 } from 'uuid';

export const newId = (): string => v7();

export class Device {
  readonly id: string;
  readonly clubId: string;
  readonly memberId: string;
  private seq = 0;
  constructor(clubId: string, memberId: string, id?: string) {
    this.clubId = clubId;
    this.memberId = memberId;
    this.id = id ?? v7();
  }

  op<T extends OperationType>(
    type: T,
    payload: Payload<T> | Record<string, unknown>,
    opts: { at?: Date; offline?: boolean; id?: string; memberId?: string } = {},
  ): OperationEnvelope {
    this.seq++;
    return {
      id: opts.id ?? v7(),
      clubId: this.clubId,
      type,
      schemaVersion: 1,
      deviceId: this.id,
      deviceSeq: this.seq,
      memberId: opts.memberId ?? this.memberId,
      occurredAt: (opts.at ?? new Date()).toISOString(),
      capturedOffline: opts.offline ?? false,
      source: 'app',
      payload,
    };
  }
}
