// API NOCTIS (NestJS + Fastify), étapes 0.9–0.10. Démarrage : main.ts.
export const API_NAME = 'noctis-api';
export { createApp, type AppOptions } from './app.ts';
export { Logger, redact, scrubText } from './logger.ts';
export { API_PORT } from './config.ts';
