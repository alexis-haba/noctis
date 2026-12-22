// Prépare la démonstration locale sur la base de DÉVELOPPEMENT (comptes fictifs du seed, D31) :
// mots de passe générés, Super Admin avec et sans 2FA, invitation fraîche. Rien n'est écrit dans le dépôt :
// les identifiants vont dans .local/demo/comptes.json (non versionné). Rejouable.
// Usage : node apps/web/scripts/demo-setup.ts
import type { OperationEnvelope } from '@noctis/domain';
import {
  adminUrl,
  applyOperation,
  appUrl,
  buildFixtures,
  createPool,
  Device,
  newId,
  ROOT,
  seal,
} from '@noctis/db';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashSecret } from '../../api/src/crypto.ts';

const OUT = join(ROOT, '.local/demo/comptes.json');
const fx = buildFixtures();
const db = createPool(adminUrl('dev'), 2);

interface Account {
  label: string;
  accountId: string;
  phone: string;
  password: string;
  totpSecret?: string;
}
const previous: Record<string, Account> = existsSync(OUT)
  ? (JSON.parse(readFileSync(OUT, 'utf8')) as { accounts: Record<string, Account> }).accounts
  : {};
const gen = () => `${randomBytes(12).toString('base64url')}-Nuit`;

async function withPassword(
  key: string,
  label: string,
  accountId: string,
  phone: string,
): Promise<Account> {
  const password = previous[key]?.password ?? gen();
  await db.query('UPDATE platform.account SET password_hash = $2 WHERE id = $1', [
    accountId,
    await hashSecret(password),
  ]);
  return { label, accountId, phone, password };
}
const person = (club: keyof typeof fx.clubs, memberId: string) => {
  const m = fx.clubs[club].members.find((x) => x.id === memberId);
  if (!m) throw new Error('membre introuvable');
  return m.person;
};

async function staff(
  key: string,
  label: string,
  phone: string,
  withMfa: boolean,
): Promise<Account> {
  const found = await db.query<{ id: string }>(
    'SELECT id FROM platform.account WHERE phone_e164 = $1',
    [phone],
  );
  let id = found.rows[0]?.id;
  if (!id) {
    const r = await db.query<{ id: string }>(
      `INSERT INTO platform.account (display_name, phone_e164, is_demo) VALUES ($1, $2, true) RETURNING id`,
      [label, phone],
    );
    id = r.rows[0]?.id ?? '';
  }
  const secret = withMfa
    ? (previous[key]?.totpSecret ?? randomBytes(20).toString('hex'))
    : undefined;
  await db.query(
    `INSERT INTO platform.platform_staff (account_id, profile, totp_secret_enc, totp_enabled_at)
     VALUES ($1, 'owner', $2, $3)
     ON CONFLICT (account_id) DO UPDATE SET totp_secret_enc = EXCLUDED.totp_secret_enc,
       totp_enabled_at = EXCLUDED.totp_enabled_at, totp_last_step = NULL, active = true`,
    [
      id,
      secret ? seal(Buffer.from(secret, 'hex'), `totp:${id}`) : null,
      secret ? new Date() : null,
    ],
  );
  return {
    ...(await withPassword(key, label, id, phone)),
    ...(secret ? { totpSecret: secret } : {}),
  };
}

// D48 : numéros fictifs conformes au plan de numérotation mobile guinéen (anciens 69x invalides),
// comptes existants renumérotés sur place.
for (const [from, to] of [
  ['+224699000001', '+224600900001'],
  ['+224699000002', '+224600900002'],
])
  await db.query('UPDATE platform.account SET phone_e164 = $2 WHERE phone_e164 = $1', [from, to]);

// Noms fictifs réalistes (fixtures) appliqués aux comptes et membres de démonstration déjà créés.
for (const p of fx.people) {
  await db.query('UPDATE platform.account SET display_name = $2 WHERE id = $1 AND is_demo', [
    p.accountId,
    p.name,
  ]);
  await db.query('UPDATE club.member SET display_name = $2 WHERE account_id = $1', [
    p.accountId,
    p.name,
  ]);
}

const b = fx.clubs.baobab;
const waiter = person('baobab', b.waiters[0] ?? '');
const waiter2 = person('baobab', b.waiters[1] ?? '');
const owner = person('baobab', b.owner);
const manager = person('baobab', b.headManager);
const pr = fx.clubs.prestige;
const hz = fx.clubs.horizon;
const multi = person('prestige', pr.owner);
const accounts: Record<string, Account> = {
  serveur: await withPassword('serveur', 'Serveur — Le Baobab', waiter.accountId, waiter.phone),
  serveur2: await withPassword(
    'serveur2',
    'Serveur 2 — Le Baobab',
    waiter2.accountId,
    waiter2.phone,
  ),
  patron: await withPassword('patron', 'Patron — Le Baobab', owner.accountId, owner.phone),
  gerant: await withPassword(
    'gerant',
    'Gérant principal — Le Baobab',
    manager.accountId,
    manager.phone,
  ),
  multi: await withPassword(
    'multi',
    'Patronne — Prestige et Horizon',
    multi.accountId,
    multi.phone,
  ),
  // Prestige Club (3 comptoirs, carrés VIP ; formule Pro en démonstration) : vitrine multi-comptoirs.
  ...Object.fromEntries(
    await Promise.all(
      (
        [
          ['prestigeGerant', 'Gérant principal — Prestige (Bar 1)', pr.headManager],
          ['prestigeGerant2', 'Gérant — Prestige (Bar 2)', pr.managers[0] ?? ''],
          ['prestigeGerant3', 'Gérant — Prestige (Bar 3)', pr.managers[1] ?? ''],
          ['prestigeServeur', 'Serveur — Prestige', pr.waiters[1] ?? ''],
          ['prestigeServeur2', 'Serveur — Prestige', pr.waiters[2] ?? ''],
          ['prestigeServeur3', 'Serveur — Prestige', pr.waiters[3] ?? ''],
        ] as const
      ).map(async ([key, label, memberId]) => {
        const p = person('prestige', memberId);
        return [key, await withPassword(key, label, p.accountId, p.phone)] as const;
      }),
    ),
  ),
  // Horizon (formule Pro, entrée payante, forte affluence) : associé, gérant principal et serveur.
  ...Object.fromEntries(
    await Promise.all(
      (
        [
          ['horizonAssocie', 'Associé — Horizon', hz.partners[0] ?? ''],
          ['horizonGerant', 'Gérant principal — Horizon', hz.headManager],
          ['horizonServeur', 'Serveur — Horizon', hz.waiters[2] ?? ''],
        ] as const
      ).map(async ([key, label, memberId]) => {
        const p = person('horizon', memberId);
        return [key, await withPassword(key, label, p.accountId, p.phone)] as const;
      }),
    ),
  ),
  superAdmin: await staff('superAdmin', 'Super Admin (fictif)', '+224600900001', true),
  superAdminNew: await staff(
    'superAdminNew',
    'Super Admin à configurer (fictif)',
    '+224600900002',
    false,
  ),
};
// États remis à zéro pour une démonstration propre (aucune donnée métier touchée).
const ids = Object.values(accounts).map((a) => a.accountId);
await db.query(
  `UPDATE platform.session SET revoked_at = now(), revoke_reason = 'logout' WHERE account_id = ANY($1) AND revoked_at IS NULL`,
  [ids],
);
await db.query('DELETE FROM platform.auth_throttle');
await db.query(
  `UPDATE platform.device_binding SET pin_hash = NULL, pin_set_at = NULL, pin_failures = 0, pin_locked_at = NULL
    WHERE account_id = ANY($1)`,
  [ids],
);
// Lot 1 — point de départ de la première démonstration (Le Baobab), par le moteur d'opérations comme
// n'importe quel appareil : la soirée en cours est mise en fin de service par le gérant principal, puis le
// patron désigne le serveur de démonstration pour la mission d'ouverture (12 h). Rien n'est effacé.
const app = createPool(appUrl('dev'), 2);
const gp = new Device(b.id, b.headManager);
const boss = new Device(b.id, b.owner);
const must = async (op: OperationEnvelope) => {
  const r = await applyOperation(app, op);
  if (r.status !== 'applied') throw new Error(`${op.type} refusée : ${r.errorCode ?? ''}`);
};
const running = await db.query<{ id: string }>(
  "SELECT id FROM club.night WHERE club_id = $1 AND status = 'operating'",
  [b.id],
);
for (const n of running.rows) await must(gp.op('night.end_service', { nightId: n.id }));
const opener = b.waiters[0] ?? '';
const mission = await db.query(
  `SELECT 1 FROM club.mission WHERE club_id = $1 AND member_id = $2 AND kind = 'opening'
      AND ended_at IS NULL AND valid @> now() + interval '6 hours'`,
  [b.id, opener],
);
if (mission.rowCount === 0) {
  const now = Date.now();
  await must(
    boss.op('mission.assign', {
      missionId: newId(),
      memberId: opener,
      kind: 'opening',
      validFrom: new Date(now - 60_000).toISOString(),
      validTo: new Date(now + 12 * 3600_000).toISOString(),
      reason: 'Ouverture de la démonstration',
    }),
  );
}
// Trois situations de démonstration : Le Baobab (Standard, entrée libre), Prestige Club (Pro, plusieurs
// comptoirs et carrés VIP), Horizon (Pro, entrée payante, forte affluence). Les fixtures de test gardent
// Prestige en Standard (règle D6 vérifiée) : seule la base de démonstration passe en Pro.
await db.query(
  "UPDATE platform.subscription SET plan = 'pro' WHERE club_id = $1 AND plan <> 'pro'",
  [pr.id],
);
// Fiche de démonstration du code-barres : code à circulation restreinte (préfixe 2, usage interne GS1),
// qui ne désigne aucun produit réel du commerce.
const demoItem = await db.query<{ id: string }>(
  `INSERT INTO platform.catalog_item (name, brand, category, stock_unit, volume_ml, packaging, format_label, units_out)
   VALUES ('Bissap de démonstration 50 cl', 'Démo', 'Jus', 'bottle', 500, 'Bouteille PET', 'Bouteille', 1)
   ON CONFLICT DO NOTHING RETURNING id`,
);
const demoItemId =
  demoItem.rows[0]?.id ??
  (
    await db.query<{ id: string }>(
      "SELECT id FROM platform.catalog_item WHERE name = 'Bissap de démonstration 50 cl'",
    )
  ).rows[0]?.id;
if (demoItemId)
  await db.query(
    "INSERT INTO platform.catalog_barcode (code, item_id) VALUES ('2000000000015', $1) ON CONFLICT DO NOTHING",
    [demoItemId],
  );
await app.end();
await db.end();
mkdirSync(join(ROOT, '.local/demo'), { recursive: true });
writeFileSync(OUT, JSON.stringify({ base: 'noctis_dev', accounts }, null, 2));
console.info(`Comptes de démonstration prêts (${String(ids.length)}) : ${OUT}`);
