// Paramètres de l'API (étape 0.9). Durées en millisecondes.
export interface ApiConfig {
  databaseUrl: string;
  accessTtlMs: number;
  sessionTtlMs: number;
  invitationTtlMs: number;
  pinMaxFailures: number;
  /** Échecs tolérés par clé (compte ou adresse) avant blocage temporaire. */
  throttleMaxFailures: number;
  throttleWindowMs: number;
  throttleBlockMs: number;
}

export const DEFAULTS: Omit<ApiConfig, 'databaseUrl'> = {
  accessTtlMs: 15 * 60_000,
  sessionTtlMs: 30 * 24 * 3600_000,
  invitationTtlMs: 72 * 3600_000,
  pinMaxFailures: 5,
  throttleMaxFailures: 5,
  throttleWindowMs: 15 * 60_000,
  throttleBlockMs: 15 * 60_000,
};

/** Port réservé à l'API NOCTIS (D30) ; ne recoupe ni EduGUI (3105, 5432, 5437) ni FleetVue. */
export const API_PORT = 3180;
