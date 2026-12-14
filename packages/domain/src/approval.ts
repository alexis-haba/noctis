/**
 * D34 : code temporaire d'accord, à usage unique, lié à UNE opération.
 * Le responsable le calcule sur SON appareil (même hors ligne) avec la clé d'accord de cet appareil ;
 * le serveur le recalcule. Le code dépend du club, de l'opération autorisée, du droit et du responsable :
 * il ne sert pour aucune autre opération. Comme l'identifiant d'une opération ne s'applique qu'une fois,
 * le code est de fait à usage unique. Fenêtre de validité : la tranche de 10 minutes de la saisie, ou la précédente.
 * Jamais de PIN permanent du responsable sur le téléphone d'un autre employé.
 */

export const APPROVAL_STEP_MS = 10 * 60_000;
export const APPROVAL_DIGITS = 6;

export interface ApprovalCodeInput {
  readonly clubId: string;
  readonly operationId: string;
  readonly permissionKey: string;
  readonly approverMemberId: string;
  readonly step: number;
}

export const approvalStep = (at: Date | string | number): number =>
  Math.floor(new Date(at).getTime() / APPROVAL_STEP_MS);

/** Troncature dynamique (RFC 4226 §5.3) d'un HMAC en `digits` chiffres. */
export function truncateDigits(mac: Uint8Array, digits: number): string {
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const bin =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export async function approvalCode(key: Uint8Array, input: ApprovalCodeInput): Promise<string> {
  const k = await globalThis.crypto.subtle.importKey(
    'raw',
    key as Uint8Array<ArrayBuffer>,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const msg = new TextEncoder().encode(
    [
      'noctis-approval-v1',
      input.clubId,
      input.operationId,
      input.permissionKey,
      input.approverMemberId,
      String(input.step),
    ].join('|'),
  );
  const mac = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, msg));
  return truncateDigits(mac, APPROVAL_DIGITS);
}

/** Vérification côté serveur : tranche de la saisie ou tranche précédente, comparaison à temps constant. */
export async function verifyApprovalCode(
  key: Uint8Array,
  input: Omit<ApprovalCodeInput, 'step'>,
  occurredAt: Date | string | number,
  code: string,
): Promise<boolean> {
  const step = approvalStep(occurredAt);
  let ok = false;
  for (const s of [step, step - 1]) {
    const expected = await approvalCode(key, { ...input, step: s });
    let diff = expected.length ^ code.length;
    for (let i = 0; i < expected.length; i++)
      diff |= expected.charCodeAt(i) ^ (code.charCodeAt(i) || 0);
    ok = ok || diff === 0;
  }
  return ok;
}
