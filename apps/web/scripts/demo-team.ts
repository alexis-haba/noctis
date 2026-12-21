// Équipe volumineuse fictive pour la vérification des listes : 100 employés au Prestige Club (base de
// développement), noms longs, plusieurs rôles, invitations en attente, membres désactivés, affectations à un
// comptoir. Comptes marqués « démo » (is_demo), sans mot de passe : ils ne peuvent pas se connecter.
// Relançable : les comptes déjà créés (numéros +224 629 1x xx xx) sont ignorés. Rien n'est publié (D26).
import {
  adminUrl,
  appUrl,
  applyOperation,
  buildFixtures,
  createPool,
  Device,
  newId,
} from '@noctis/db';
import { createHash } from 'node:crypto';

const db = createPool(adminUrl('dev'), 2);
const app = createPool(appUrl('dev'), 2);
const ownerDev = new Device(
  buildFixtures().clubs.prestige.id,
  buildFixtures().clubs.prestige.owner,
);
const club = buildFixtures().clubs.prestige;

const FIRST = [
  'Mamadou Aliou',
  'Fatoumata Binta',
  'Ibrahima Sory',
  'Kadiatou',
  'Abdoulaye',
  'Mariama Dalanda',
  'Ousmane',
  'Aïssatou',
  'Thierno Amadou Oury',
  'Hawa',
  'Sékou',
  'Nènè Fanta',
  'Alpha Oumar',
  'Djénabou',
  'Lansana',
  'Mabinty',
  'Boubacar Biro',
  'Fanta',
  'Elhadj Mamadou Saliou',
  'Oumou Kalsoum',
];
const LAST = [
  'Diallo',
  'Bah',
  'Camara',
  'Soumah',
  'Sylla',
  'Barry',
  'Condé',
  'Keïta',
  'Touré',
  'Kourouma-Doumbouya',
  'Sow',
  'Baldé de Labé',
  'Fofana',
  'Cissé',
  'Bangoura',
];
// Répartition réaliste : surtout des serveurs, quelques gérants.
const ROLES = [
  'waiter',
  'waiter',
  'waiter',
  'waiter',
  'manager',
  'waiter',
  'waiter',
  'manager',
  'waiter',
  'head_manager',
];
const id = (seed: string) => {
  // Identifiant stable (UUID de forme v7) pour rester relançable sans doublon.
  const h = createHash('sha256').update(`demo-team:${seed}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const counters = await db.query<{ id: string; shelf: string }>(
  `SELECT c.id, l.id AS shelf FROM club.counter c
     JOIN club.stock_location l ON l.club_id = c.club_id AND l.counter_id = c.id AND l.kind = 'counter_shelf'
    WHERE c.club_id = $1 AND c.active ORDER BY c.name`,
  [club.id],
);
let created = 0;
for (let i = 0; i < 100; i++) {
  // Numéros guinéens valides (9 chiffres, D48) : 62 910 00 00 à 62 910 00 99.
  const phone = `+22462910${String(10_000 + i).slice(1)}`;
  const name = `${FIRST[i % FIRST.length] ?? ''} ${LAST[((i % LAST.length) + Math.floor(i / FIRST.length)) % LAST.length] ?? ''}`;
  const role = ROLES[i % ROLES.length] ?? 'waiter';
  if (i >= 94) {
    // Six invitations en attente (pas encore de compte).
    const inv = id(`inv-${String(i)}`);
    await db.query(
      `INSERT INTO platform.invitation (id, club_id, role, invitee_phone, token_hash, expires_at, created_by, display_name)
       SELECT $1, $2, $3, $4, $5, now() + interval '3 days', m.account_id, $6
         FROM club.member m WHERE m.club_id = $2 AND m.id = $7
       ON CONFLICT (id) DO UPDATE SET expires_at = EXCLUDED.expires_at, invitee_phone = EXCLUDED.invitee_phone`,
      [inv, club.id, role, phone, `demo-team-${inv}`, name, club.owner],
    );
    continue;
  }
  const accountId = id(`acc-${String(i)}`);
  const memberId = id(`mem-${String(i)}`);
  const exists = await db.query('SELECT 1 FROM club.member WHERE club_id = $1 AND id = $2', [
    club.id,
    memberId,
  ]);
  if (exists.rowCount) {
    // Relance : noms et numéros mis à jour (combinaisons uniques, numéros valides), le reste inchangé.
    await db.query('UPDATE platform.account SET phone_e164 = $2 WHERE id = $1', [accountId, phone]);
    await db.query('UPDATE club.member SET display_name = $3 WHERE club_id = $1 AND id = $2', [
      club.id,
      memberId,
      name,
    ]);
    continue;
  }
  await db.query(
    `INSERT INTO platform.account (id, display_name, phone_e164, is_demo) VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO NOTHING`,
    [accountId, name, phone],
  );
  const left = i % 23 === 5;
  await db.query(
    `INSERT INTO club.member (club_id, id, account_id, display_name, joined_at, status, left_at, left_reason)
     VALUES ($1, $2, $3, $4, now() - make_interval(days => $5), $6, $7, $8)`,
    [
      club.id,
      memberId,
      accountId,
      name,
      200 - i,
      left ? 'left' : 'active',
      left ? new Date(Date.now() - 86_400_000) : null,
      left ? 'Fin de contrat (fictif)' : null,
    ],
  );
  await db.query(
    `INSERT INTO club.member_role_period (club_id, member_id, role, valid)
     VALUES ($1, $2, $3, tstzrange(now() - make_interval(days => $4), $5))`,
    [club.id, memberId, role, 200 - i, left ? new Date(Date.now() - 86_400_000) : null],
  );
  const counter = counters.rows[i % Math.max(1, counters.rows.length)];
  if (role === 'manager' && counter && !left) {
    // Affectation par le journal d'opérations, comme dans l'application.
    const r = await applyOperation(
      app,
      ownerDev.op('stock.assign', {
        assignmentId: newId(),
        memberId,
        locationId: counter.shelf,
        validFrom: new Date().toISOString(),
        reason: 'Affectation fictive',
      }),
    );
    if (r.status !== 'applied') console.warn(`  affectation refusée : ${r.errorCode ?? ''}`);
  }
  created++;
}
const total = await db.query<{ n: number }>(
  'SELECT count(*)::int AS n FROM club.member WHERE club_id = $1',
  [club.id],
);
console.info(
  `Prestige Club : ${String(created)} employés fictifs ajoutés, ${String(total.rows[0]?.n ?? 0)} membres au total.`,
);
await db.end();
await app.end();
