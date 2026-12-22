// Serveur de démonstration LOCAL de la PWA NOCTIS (étape 0.11) : HTTPS, fichiers de dist, relais /api → API.
// Réseau local uniquement, aucune publication (D26). Usage : node server/serve.ts [--port 5180] [--api https://127.0.0.1:3180]
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, request } from 'node:https';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = resolve(HERE, '../dist');
const ROOT = resolve(HERE, '../../..');
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const port = Number(arg('port') ?? process.env['NOCTIS_WEB_PORT'] ?? 5180);
const host = arg('host') ?? process.env['NOCTIS_WEB_HOST'] ?? '127.0.0.1';
const apiUrl = new URL(arg('api') ?? process.env['NOCTIS_API_URL'] ?? 'https://127.0.0.1:3180');
const certs = join(ROOT, '.local/certs');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'",
};

function proxy(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').replace(/^\/api/, '') || '/';
  const up = request(
    {
      hostname: apiUrl.hostname,
      port: apiUrl.port,
      path,
      method: req.method,
      headers: {
        ...req.headers,
        host: apiUrl.host,
        'x-forwarded-for': req.socket.remoteAddress ?? '',
      },
      ca: readFileSync(join(certs, 'noctis-dev-ca.crt')),
    },
    (r) => {
      res.writeHead(r.statusCode ?? 502, { ...r.headers, 'cache-control': 'no-store' });
      r.pipe(res);
    },
  );
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end();
  });
  req.pipe(up);
}

function serveFile(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'https://local');
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) {
    res.writeHead(400).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  const ext = extname(file);
  const immutable = file.includes(join(DIST, 'assets'));
  res.writeHead(200, {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...SECURITY,
  });
  createReadStream(file).pipe(res);
}

/**
 * Essais sur téléphone : téléchargement du certificat PUBLIC de l'autorité locale « NOCTIS Dev CA »
 * (restreinte aux adresses privées et à localhost). Aucune clé privée n'est jamais servie.
 */
function serveCa(res: ServerResponse) {
  res.writeHead(200, {
    'content-type': 'application/x-x509-ca-cert',
    'content-disposition': 'attachment; filename="noctis-dev-ca.crt"',
    'cache-control': 'no-store',
    ...SECURITY,
  });
  res.end(readFileSync(join(certs, 'noctis-dev-ca.crt')));
}

if (!existsSync(join(DIST, 'index.html')))
  throw new Error('dist absent : lancez « pnpm --filter @noctis/web build »');
createServer(
  { key: readFileSync(join(certs, 'server.key')), cert: readFileSync(join(certs, 'server.crt')) },
  (req, res) => {
    if (req.url?.startsWith('/api/')) proxy(req, res);
    else if (req.url === '/ca') serveCa(res);
    else serveFile(req, res);
  },
).listen(port, host, () => {
  console.info(
    `NOCTIS (démo locale) : https://${host === '0.0.0.0' ? '<adresse-du-poste>' : host}:${String(port)}`,
  );
});
