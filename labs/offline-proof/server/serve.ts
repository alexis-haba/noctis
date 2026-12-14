// Mini-serveur HTTPS du labo : fichiers de la PWA + API d'opérations idempotente.
// Réseau local uniquement — aucune publication. Usage : node server/serve.ts [--port 5190] [--data chemin]
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureCerts } from '../../../scripts/certs.mjs';
import type { PushRequest } from '../src/protocol.ts';
import { OpStore } from './store.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = resolve(HERE, '../dist');
const ROOT = resolve(HERE, '../../..');
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const port = Number(arg('port') ?? process.env['NOCTIS_LAB_PORT'] ?? 5190);
const store = new OpStore(arg('data') ?? join(ROOT, '.local/lab/ops.json'));
const allowReset = process.argv.includes('--allow-reset');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'",
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error('requête trop volumineuse');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'https://local');
  if (url.pathname === '/api/ops' && req.method === 'POST') {
    let body: PushRequest;
    try {
      body = JSON.parse(await readBody(req)) as PushRequest;
    } catch {
      return json(res, 400, { error: 'corps illisible' });
    }
    if (!Array.isArray(body.ops) || body.ops.length > 500)
      return json(res, 400, { error: 'lot invalide' });
    const results = store.apply(body.ops);
    // Essai prioritaire du doc 04 : l'opération est validée, puis la connexion est coupée sans réponse.
    if (url.searchParams.get('dropResponse') === '1') {
      req.socket.destroy();
      return;
    }
    return json(res, 200, { results, serverTime: new Date().toISOString() });
  }
  if (url.pathname === '/api/summary' && req.method === 'GET')
    return json(res, 200, store.summary());
  if (url.pathname === '/api/reset' && req.method === 'POST' && allowReset) {
    store.reset();
    return json(res, 200, store.summary());
  }
  if (url.pathname === '/ca' || url.pathname === '/ca.crt') {
    // Certificat PUBLIC de l'autorité de développement, pour l'installer sur un téléphone.
    res.writeHead(200, {
      'content-type': 'application/x-x509-ca-cert',
      'content-disposition': 'attachment; filename="noctis-dev-ca.crt"',
    });
    return res.end(readFileSync(join(ROOT, '.local/certs/noctis-dev-ca.crt')));
  }
  if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'introuvable' });

  // Fichiers statiques (repli sur index.html pour la navigation).
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) return json(res, 400, { error: 'chemin refusé' });
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  const name = file.slice(DIST.length).replace(/\\/g, '/');
  const noCache =
    name === '/index.html' ||
    name === '/sw.js' ||
    name.startsWith('/workbox-') ||
    name.endsWith('.webmanifest');
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': noCache ? 'no-cache' : 'public, max-age=31536000, immutable',
    ...SECURITY_HEADERS,
  });
  createReadStream(file).pipe(res);
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/ absent : lancer d’abord « pnpm build » dans labs/offline-proof.');
  process.exit(1);
}
const certs = await ensureCerts();
const server = createServer(
  { key: readFileSync(certs.key), cert: readFileSync(certs.cert) },
  (req, res) => {
    handle(req, res).catch((e: unknown) => {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: 'erreur interne' });
    });
  },
);
server.listen(port, '0.0.0.0', () => {
  console.info(`Labo hors ligne prêt (réseau local uniquement) :`);
  console.info(`  https://localhost:${port}`);
  for (const ip of certs.ips)
    console.info(`  https://${ip}:${port}   (certificat de l'autorité : https://${ip}:${port}/ca)`);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => server.close(() => process.exit(0)));
