import type { ErrorCode } from '@noctis/domain';

/** Refus métier d'une opération : message sans donnée personnelle (invariant 15). */
export class OpError extends Error {
  readonly code: ErrorCode;
  readonly detail: Record<string, unknown> | undefined;
  constructor(code: ErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export const fail = (code: ErrorCode, message: string, detail?: Record<string, unknown>): never => {
  throw new OpError(code, message, detail);
};

/** Traduit une erreur PostgreSQL levée par une garde du schéma en refus métier (dernier rempart). */
export function fromPg(e: unknown): OpError | undefined {
  const err = e as { code?: string; constraint?: string; message?: string; hint?: string };
  if (err.code === '23514') {
    if (err.constraint === 'ledger_balance_non_negative')
      return new OpError('FUNDS_INSUFFICIENT', 'Solde insuffisant (garde du registre)');
    if (err.constraint === 'order_line_not_overpaid')
      return new OpError('OVERPAYMENT', 'Montant supérieur au reste dû');
    return new OpError('LINE_STATE', `Contrainte refusée : ${err.constraint ?? '?'}`);
  }
  if (err.code === '23505') {
    if (err.constraint === 'night_one_operating')
      return new OpError('NIGHT_ALREADY_OPERATING', 'Une soirée est déjà en exploitation');
    if (err.constraint === 'shift_one_open_per_counter')
      return new OpError('ALREADY_DONE', 'Un poste est déjà ouvert sur ce comptoir');
    return new OpError('ALREADY_DONE', `Doublon refusé : ${err.constraint ?? '?'}`);
  }
  if (err.code === 'P0001') {
    const msg = err.message ?? '';
    if (err.hint === 'IMMUTABLE' || err.hint === 'NO_DELETE') return new OpError('IMMUTABLE', msg);
    if (err.hint === 'RIGHT_DENIED' || err.hint === 'RIGHT_CEILING')
      return new OpError('RIGHT_DENIED', msg);
    if (err.hint === 'ALLOCATION') return new OpError('ALLOCATION_MISMATCH', msg);
    if (err.hint === 'UNBALANCED') return new OpError('VALIDATION', msg);
    return new OpError('VALIDATION', msg);
  }
  return undefined;
}
