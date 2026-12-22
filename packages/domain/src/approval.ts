/**
 * D34 : code temporaire d'accord, à usage unique, lié à UNE opération.
 * Le responsable le calcule sur SON appareil (même hors ligne) avec la clé d'accord de cet appareil ;
 * le serveur le recalcule. Le code dépend du club, de l'opération autorisée, du droit et du responsable :
 * il ne sert pour aucune autre opération. Comme l'identifiant d'une opération ne s'applique qu'une fois,
 * le code est de fait à usage unique.
 * Validité (D35) : 5 minutes par défaut (paramètre borné de 1 à 5). Le code est calculé par tranches d'une minute ;
 * l'opération est saisie au moment où le code est entré, donc le code doit dater des `windowMinutes` dernières
 * minutes (une minute de tolérance en plus pour l'écart d'horloge entre les deux téléphones).
 * Jamais de PIN permanent du responsable sur le téléphone d'un autre employé.
 */
import { codeBoundEnvelope, contentHash, type OperationEnvelope } from './operations.ts';

export const APPROVAL_STEP_MS = 60_000;
export const APPROVAL_CODE_DEFAULT_MINUTES = 5;
export const APPROVAL_DIGITS = 6;

export interface ApprovalCodeInput {
  readonly clubId: string;
  readonly operationId: string;
  readonly permissionKey: string;
  readonly approverMemberId: string;
  /** Empreinte du contenu exact (`contentHash(codeBoundEnvelope(env))`) : le code ne vaut que pour lui. */
  readonly contentHash: string;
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
      'noctis-approval-v2',
      input.clubId,
      input.operationId,
      input.permissionKey,
      input.approverMemberId,
      input.contentHash,
      String(input.step),
    ].join('|'),
  );
  const mac = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, msg));
  return truncateDigits(mac, APPROVAL_DIGITS);
}

/**
 * Tranches acceptées pour une saisie : `windowMinutes` avant et après l'heure de saisie. Avant : code dicté
 * puis saisi ; après : opération préparée d'abord (contenu figé, lu par QR sur le téléphone du responsable),
 * code calculé ensuite. Dans les deux cas, le code ne vaut que quelques minutes et pour ce contenu exact.
 */
export function approvalSteps(
  occurredAt: Date | string | number,
  windowMinutes = APPROVAL_CODE_DEFAULT_MINUTES,
): number[] {
  const step = approvalStep(occurredAt);
  const out = [step];
  for (let i = 1; i <= windowMinutes; i++) out.push(step - i, step + i);
  return out;
}

/** Vérification côté serveur, comparaison à temps constant sur chaque tranche acceptée. */
export async function verifyApprovalCode(
  key: Uint8Array,
  input: Omit<ApprovalCodeInput, 'step'>,
  occurredAt: Date | string | number,
  code: string,
  windowMinutes = APPROVAL_CODE_DEFAULT_MINUTES,
): Promise<boolean> {
  let ok = false;
  for (const s of approvalSteps(occurredAt, windowMinutes)) {
    const expected = await approvalCode(key, { ...input, step: s });
    let diff = expected.length ^ code.length;
    for (let i = 0; i < expected.length; i++)
      diff |= expected.charCodeAt(i) ^ (code.charCodeAt(i) || 0);
    ok = ok || diff === 0;
  }
  return ok;
}

/**
 * Code d'accord pour le contenu EXACT d'une opération (téléphone du responsable). L'opération porte déjà
 * l'accord `{ mode: 'code', by, code }` (code quelconque) : il est effacé avant le calcul de l'empreinte.
 */
export async function approvalCodeFor(
  key: Uint8Array,
  env: OperationEnvelope,
  input: { permissionKey: string; approverMemberId: string },
  at: Date | string | number = Date.now(),
): Promise<string> {
  return approvalCode(key, {
    clubId: env.clubId,
    operationId: env.id,
    permissionKey: input.permissionKey,
    approverMemberId: input.approverMemberId,
    contentHash: await contentHash(codeBoundEnvelope(env)),
    step: approvalStep(at),
  });
}

/** Insère le code dans chaque accord « code » de l'opération (sans rien changer d'autre). */
export function withApprovalCode(env: OperationEnvelope, code: string): OperationEnvelope {
  const put = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(put);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o))
        out[k] = o['mode'] === 'code' && k === 'code' ? code : put(x);
      return out;
    }
    return v;
  };
  return { ...env, payload: put(env.payload) };
}
