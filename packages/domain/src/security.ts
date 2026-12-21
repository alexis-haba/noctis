/**
 * D35 : paramètres de sécurité des comptes, versionnés par le Super Admin (D23).
 * Chaque paramètre a une valeur par défaut (celle validée par le fondateur) et des BORNES : le Super Admin
 * peut durcir, jamais affaiblir au-delà de la limite de sécurité. Une valeur hors bornes est refusée.
 */
import { z } from 'zod';

const bounded = (min: number, max: number, def: number) =>
  z.number().int().min(min).max(max).default(def);

export const securityPolicySchema = z.strictObject({
  /** Invitation à usage unique : durée de validité (h). */
  invitationHours: bounded(1, 72, 72),
  /** Session personnelle : durée maximale (jours). */
  sessionDays: bounded(1, 30, 30),
  /** Jeton d'accès renouvelé automatiquement (min). */
  accessMinutes: bounded(5, 30, 15),
  /** Session sur un téléphone emprunté : limitée à la soirée, avec ce plafond (h) quand aucune soirée n'est ouverte. */
  borrowedSessionMaxHours: bounded(1, 14, 12),
  /** Mot de passe seul facteur d'authentification : longueur minimale. */
  passwordMinLength: bounded(15, 64, 15),
  /** Mot de passe complété par une double authentification (comptes de la plateforme). */
  passwordMinLengthWithMfa: bounded(12, 64, 12),
  /** PIN de 6 chiffres : erreurs avant blocage (le mot de passe débloque). */
  pinMaxFailures: bounded(3, 5, 5),
  /** Tentatives de connexion : échecs tolérés, fenêtre et durée de blocage. */
  throttleMaxFailures: bounded(3, 10, 5),
  throttleWindowMinutes: bounded(5, 60, 15),
  throttleBlockMinutes: bounded(5, 1440, 15),
  /**
   * D40 : échecs tolérés depuis un même réseau (adresse vue par le serveur) dans la fenêtre. Des dizaines
   * d'employés partagent le Wi-Fi d'une boîte de nuit : au-delà, seuls les appareils inconnus du compte visé
   * sont bloqués ; les téléphones habituels continuent (protection par compte toujours active).
   */
  throttleNetworkMaxFailures: bounded(20, 1000, 100),
  /** D38 : code de récupération (SMS ou e-mail) : durée de validité (min), essais, renvoi (s) et envois. */
  recoveryCodeMinutes: bounded(1, 5, 5),
  recoveryMaxAttempts: bounded(1, 5, 5),
  recoveryResendSeconds: bounded(60, 600, 60),
  recoveryMaxSends: bounded(1, 5, 3),
  /** D38 : délai pour choisir le nouveau mot de passe une fois le code validé (min). */
  recoveryResetMinutes: bounded(5, 30, 10),
  /** D38 : lien de récupération remis par un responsable (procédure assistée) (min). */
  recoveryAssistedMinutes: bounded(10, 120, 30),
  /**
   * D10/D42 : durée de travail hors ligne depuis le dernier contact (h), quand aucune soirée n'est en cours.
   * Au-delà : lecture seule et envoi.
   */
  offlineMaxHours: bounded(1, 48, 16),
  /** D42 (Lot 1) : pendant une soirée, travail hors ligne permis jusqu'à la fin de la soirée + ces heures. */
  offlineAfterNightHours: bounded(1, 24, 8),
  /** D34 : code d'accord à usage unique (min). */
  approvalCodeMinutes: bounded(1, 5, 5),
  /** D34 : confirmation personnelle, liée à l'opération exacte (min). */
  confirmationMinutes: bounded(1, 15, 15),
});

export type SecurityPolicy = z.infer<typeof securityPolicySchema>;

export const DEFAULT_SECURITY_POLICY: SecurityPolicy = securityPolicySchema.parse({});

/** Bornes lisibles, pour l'écran du Super Admin et la documentation. */
export function securityBounds(): Record<keyof SecurityPolicy, { min: number; max: number }> {
  const out = {} as Record<keyof SecurityPolicy, { min: number; max: number }>;
  for (const [k, v] of Object.entries(securityPolicySchema.shape)) {
    const inner = v.unwrap();
    out[k as keyof SecurityPolicy] = { min: inner.minValue ?? 0, max: inner.maxValue ?? 0 };
  }
  return out;
}

/** Longueur minimale du mot de passe selon qu'il est le seul facteur ou non. */
export const passwordMinFor = (p: SecurityPolicy, withMfa: boolean): number =>
  withMfa ? p.passwordMinLengthWithMfa : p.passwordMinLength;
