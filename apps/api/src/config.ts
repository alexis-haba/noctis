// Paramètres de l'API. Les durées et seuils de sécurité ne sont PAS ici : ce sont des paramètres versionnés
// du Super Admin (D35, platform.security_policy), bornés par packages/domain/src/security.ts.

/** Port réservé à l'API NOCTIS (D30) ; ne recoupe ni EduGUI (3105, 5432, 5437) ni FleetVue. */
export const API_PORT = 3180;
