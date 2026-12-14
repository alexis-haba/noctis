// Démarrage local de l'API NOCTIS : https://127.0.0.1:3180 (certificat de développement de .local/certs).
// Aucune exposition publique (D26) : écoute sur 127.0.0.1 par défaut ; NOCTIS_API_HOST pour le réseau local.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appUrl, createPool, ROOT } from '@noctis/db';
import { createApp } from './app.ts';
import { API_PORT } from './config.ts';
import { Logger } from './logger.ts';

async function main(): Promise<void> {
  const logger = new Logger();
  const pool = createPool(process.env['NOCTIS_DATABASE_URL'] ?? appUrl('dev'), 20);
  const certDir = join(ROOT, '.local', 'certs');
  const https = existsSync(join(certDir, 'server.crt'))
    ? {
        key: readFileSync(join(certDir, 'server.key')),
        cert: readFileSync(join(certDir, 'server.crt')),
      }
    : undefined;
  const app = await createApp({ pool, logger, ...(https ? { https } : {}) });
  const port = Number(process.env['NOCTIS_API_PORT'] ?? API_PORT);
  const host = process.env['NOCTIS_API_HOST'] ?? '127.0.0.1';
  await app.listen(port, host);
  logger.info('API NOCTIS démarrée', { port, host, https: Boolean(https) });
  const stop = () => {
    void app.close().then(() => pool.end());
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e: unknown) => {
  process.stderr.write(`Démarrage impossible : ${(e as Error).message}\n`);
  process.exit(1);
});
