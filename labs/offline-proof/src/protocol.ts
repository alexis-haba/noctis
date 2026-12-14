// Protocole minimal du labo, partagé entre la PWA et le mini-serveur.
// Préfigure packages/sync (étape 0.12) : identifiant UUIDv7 dès la saisie, séquence par appareil.

export interface OpPayload {
  readonly label: string;
  /** Montant en francs guinéens entiers (jamais de flottant). */
  readonly amountFg: number;
}

export interface Operation {
  /** UUIDv7 généré sur l'appareil au moment de la saisie ; permanent (D12). */
  readonly id: string;
  readonly deviceId: string;
  /** Séquence strictement croissante par appareil. */
  readonly seq: number;
  /** Heure de l'appareil à la saisie (ISO 8601). */
  readonly createdAt: string;
  readonly payload: OpPayload;
}

export type OpResult =
  | { readonly id: string; readonly status: 'applied' | 'duplicate'; readonly serverSeq: number }
  | { readonly id: string; readonly status: 'conflict'; readonly reason: string };

export interface PushRequest {
  readonly ops: readonly Operation[];
}

export interface PushResponse {
  readonly results: readonly OpResult[];
  readonly serverTime: string;
}

export interface Summary {
  readonly count: number;
  readonly lastServerSeq: number;
  readonly duplicatesRefused: number;
  readonly conflictsRefused: number;
}
