// Certificats HTTPS de développement pour les essais PWA sur téléphones du réseau local (D30).
// - Autorité « NOCTIS Dev CA » restreinte par contraintes de nom aux adresses privées et à localhost.
// - Certificat serveur couvrant localhost et les adresses IPv4 privées actuelles du poste.
// Tout reste dans .local/certs (non versionné). Seul noctis-dev-ca.crt (public) est à installer sur les téléphones.
import 'reflect-metadata'; // requis par @peculiar/x509
import * as x509 from '@peculiar/x509';
import { AsnConvert } from '@peculiar/asn1-schema';
import {
  GeneralName,
  GeneralSubtree,
  GeneralSubtrees,
  NameConstraints,
  id_ce_nameConstraints,
} from '@peculiar/asn1-x509';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { LOCAL } from './lib.mjs';

x509.cryptoProvider.set(webcrypto);
const DIR = join(LOCAL, 'certs');
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const DAY = 86_400_000;

const PRIVATE_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'];
const isPrivate = (ip) =>
  /^10\./.test(ip) ||
  /^192\.168\./.test(ip) ||
  /^127\./.test(ip) ||
  /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

/** Adresses IPv4 privées du poste (Wi-Fi, Ethernet). */
export function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && isPrivate(i.address))
    .map((i) => i.address);
}

const toPem = (der, label) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der)
    .toString('base64')
    .match(/.{1,64}/g)
    .join('\n')}\n-----END ${label}-----\n`;

async function importKey(pemFile) {
  const b64 = readFileSync(pemFile, 'utf8').replace(/-----[^-]+-----|\s/g, '');
  return webcrypto.subtle.importKey('pkcs8', Buffer.from(b64, 'base64'), ALG, false, ['sign']);
}

async function createCa() {
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  // Contraintes de nom : l'autorité ne peut signer que pour localhost et les adresses privées.
  const permitted = new GeneralSubtrees([
    new GeneralSubtree({ base: new GeneralName({ dNSName: 'localhost' }) }),
    ...PRIVATE_V4.map((cidr) => new GeneralSubtree({ base: new GeneralName({ iPAddress: cidr }) })),
  ]);
  const nameConstraints = new x509.Extension(
    id_ce_nameConstraints,
    true,
    AsnConvert.serialize(new NameConstraints({ permittedSubtrees: permitted })),
  );
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString('hex'),
    name: 'CN=NOCTIS Dev CA (local uniquement), O=NOCTIS développement',
    notBefore: new Date(Date.now() - DAY),
    notAfter: new Date(Date.now() + 825 * DAY),
    keys,
    signingAlgorithm: ALG,
    extensions: [
      new x509.BasicConstraintsExtension(true, 0, true),
      new x509.KeyUsagesExtension(
        x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign,
        true,
      ),
      nameConstraints,
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  });
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey);
  writeFileSync(join(DIR, 'ca.key'), toPem(pkcs8, 'PRIVATE KEY'), { mode: 0o600 });
  writeFileSync(join(DIR, 'noctis-dev-ca.crt'), cert.toString('pem') + '\n');
  return cert;
}

async function createServerCert(ca, ips) {
  const caKey = await importKey(join(DIR, 'ca.key'));
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const names = [
    { type: 'dns', value: 'localhost' },
    { type: 'ip', value: '127.0.0.1' },
    ...ips.map((value) => ({ type: 'ip', value })),
  ];
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: Buffer.from(webcrypto.getRandomValues(new Uint8Array(16))).toString('hex'),
    subject: 'CN=NOCTIS développement local',
    issuer: ca.subject,
    notBefore: new Date(Date.now() - DAY),
    notAfter: new Date(Date.now() + 397 * DAY), // limite acceptée par iOS / Chrome
    signingKey: caKey,
    publicKey: keys.publicKey,
    signingAlgorithm: ALG,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(names),
      await x509.AuthorityKeyIdentifierExtension.create(ca),
    ],
  });
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey);
  writeFileSync(join(DIR, 'server.key'), toPem(pkcs8, 'PRIVATE KEY'), { mode: 0o600 });
  writeFileSync(join(DIR, 'server.crt'), cert.toString('pem') + '\n' + ca.toString('pem') + '\n');
  writeFileSync(join(DIR, 'server.ips.json'), JSON.stringify(ips));
}

/** Garantit des certificats valides couvrant les adresses actuelles ; renvoie les chemins. */
export async function ensureCerts({ force = false } = {}) {
  mkdirSync(DIR, { recursive: true });
  const caFile = join(DIR, 'noctis-dev-ca.crt');
  const ca =
    !force && existsSync(caFile) && existsSync(join(DIR, 'ca.key'))
      ? new x509.X509Certificate(readFileSync(caFile, 'utf8'))
      : await createCa();
  const ips = lanAddresses();
  const ipsFile = join(DIR, 'server.ips.json');
  const known = existsSync(ipsFile) ? JSON.parse(readFileSync(ipsFile, 'utf8')) : null;
  const sameIps = known && ips.every((ip) => known.includes(ip));
  let valid = false;
  if (existsSync(join(DIR, 'server.crt'))) {
    const cur = new x509.X509Certificate(readFileSync(join(DIR, 'server.crt'), 'utf8'));
    valid = cur.notAfter.getTime() - Date.now() > 30 * DAY;
  }
  if (force || !sameIps || !valid) await createServerCert(ca, ips);
  return { key: join(DIR, 'server.key'), cert: join(DIR, 'server.crt'), ca: caFile, ips };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = await ensureCerts({ force: process.argv.includes('--force') });
  console.info('Certificats prêts dans .local/certs');
  console.info(`  Autorité à installer sur les téléphones : ${r.ca}`);
  console.info(
    `  Adresses couvertes : localhost, 127.0.0.1, ${r.ips.join(', ') || '(aucune adresse réseau privée détectée)'}`,
  );
}
