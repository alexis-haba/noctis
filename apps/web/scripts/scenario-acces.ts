// Écrans d'accès A1–A3 (D62–D65) joués dans l'application réelle (Le Baobab) :
//  A2. Le Super Admin programme une maintenance (annoncée, puis en cours) ; le téléphone du serveur affiche
//      « Maintenance » (jamais « Hors ligne ») ; une consigne saisie pendant la maintenance reste sur le
//      téléphone et part à la clôture.
//  A3. Déverrouillage sans connexion : dernière synchronisation et saisies en attente de CE compte seulement.
//  A1. Abonnement expiré (phase de consultation) : actions du patron et d'un serveur ; accès refusé.
// Prérequis : API et aperçu web démarrés. Usage : node apps/web/scripts/scenario-acces.ts
import { join, resolve } from 'node:path';
import { totpAt } from '../../api/src/crypto.ts';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/acces'));
const k = await startKit(OUT, 'Le Baobab');
const { check, log, shot, nav, one, until, db } = k;
type Page = Awaited<ReturnType<typeof k.device>>;
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const text = (p: Page) => p.evaluate(() => document.body.innerText);
const poke = (p: Page) => p.evaluate(() => window.dispatchEvent(new Event('online')));

const club = await one<{ id: string }>("SELECT id FROM platform.club WHERE name = 'Le Baobab'");
if (!club) throw new Error('Le Baobab absent');
const sub = await one<{ phase: string; phase_ends_at: Date | null }>(
  'SELECT phase, phase_ends_at FROM platform.subscription WHERE club_id = $1',
  [club.id],
);
const sa = k.acc('superAdmin') as ReturnType<typeof k.acc> & { totpSecret?: string };

async function cleanup() {
  await db.query(
    `INSERT INTO platform.maintenance_end (maintenance_id, author_account_id, reason)
     SELECT m.id, m.author_account_id, 'Fin du scénario'
       FROM platform.maintenance m
      WHERE m.ends_at > now() AND NOT EXISTS (SELECT 1 FROM platform.maintenance_end e WHERE e.maintenance_id = m.id)`,
  );
  if (sub)
    await db.query(
      'UPDATE platform.subscription SET phase = $2, phase_ends_at = $3 WHERE club_id = $1',
      [club?.id, sub.phase, sub.phase_ends_at],
    );
}

try {
  await cleanup();
  // ---------- connexions ----------
  const admin = await k.device('superadmin', 'desk');
  await k.open(admin, '/connexion');
  await admin.getByLabel(/^(Numéro de t|T)éléphone$/).fill(sa.phone);
  await admin.getByLabel('Mot de passe', { exact: true }).fill(sa.password);
  await admin.getByRole('button', { name: 'Se connecter' }).click();
  await admin.waitForFunction(() => /#\/(2fa|remplacer-session)/.test(location.hash), undefined, {
    timeout: T,
  });
  if (admin.url().includes('remplacer-session'))
    await admin.getByRole('button', { name: 'Remplacer la session' }).click();
  await k.at(admin, '/2fa');
  await admin
    .getByLabel('Code de vérification')
    .fill(totpAt(Buffer.from(sa.totpSecret ?? '', 'hex'), Math.floor(Date.now() / 30_000)));
  await admin.waitForFunction(
    () => /#\/(plateforme|remplacer-session)/.test(location.hash),
    undefined,
    { timeout: T },
  );
  if (admin.url().includes('remplacer-session'))
    await admin.getByRole('button', { name: 'Remplacer la session' }).click();
  await k.at(admin, '/plateforme');

  const waiter = await k.device('serveur', 'phone');
  await k.signIn(waiter, k.acc('serveur'));
  const boss = await k.device('patron', 'phone');
  await k.signIn(boss, k.acc('patron'));

  // ---------- A2 : maintenance annoncée ----------
  const card = admin.locator('[data-maintenance-admin]');
  const schedule = async (startMs: number, duration: string, message: string, reason: string) => {
    await card.getByLabel('Début (heure de Conakry)').fill(minute(startMs));
    await card
      .getByRole('group', { name: 'Durée prévue' })
      .getByRole('button', { name: duration })
      .click();
    await card.getByLabel('Message affiché sur les appareils').fill(message);
    await card.getByLabel('Motif (interne, journalisé)').fill(reason);
    await card.getByRole('button', { name: 'Programmer la maintenance' }).click();
  };
  await schedule(
    Date.now() + 2 * 3_600_000,
    '1 h',
    'Mise à jour de NOCTIS : nouvelles fonctions de clôture.',
    'Version 2.1 (fenêtre calme)',
  );
  await card.getByText('Prévue', { exact: true }).first().waitFor({ timeout: T });
  await poke(waiter);
  await waiter.getByText(/^Maintenance prévue à/).waitFor({ timeout: T });
  await shot(
    waiter,
    'A2-01-maintenance-annoncee',
    'Serveur : maintenance annoncée, le service continue',
  );

  // ---------- A2 : maintenance en cours ----------
  const runningStart = Date.now() - 60_000;
  await schedule(
    runningStart,
    '30 min',
    'Maintenance de NOCTIS en cours : continuez sur votre téléphone.',
    'Correctif de sécurité urgent',
  );
  await card.getByText('En cours', { exact: true }).first().waitFor({ timeout: T });
  await card.scrollIntoViewIfNeeded();
  await shot(
    admin,
    'A2-02-super-admin-programme',
    'Super Admin : maintenance en cours et annoncée',
  );
  await poke(waiter);
  await waiter.getByText('Maintenance en cours').first().waitFor({ timeout: T });
  // Consigne saisie pendant la maintenance : elle reste sur le téléphone.
  await nav(waiter, '/memo');
  await waiter.getByLabel('Consigne').fill('Glace à recharger au Bar 1 avant minuit');
  await waiter.getByRole('button', { name: 'Enregistrer la consigne' }).click();
  await waiter.getByText('Sur ce téléphone').first().waitFor({ timeout: T });
  const during = await text(waiter);
  check(
    during.includes('Maintenance en cours') && !during.includes('Hors ligne'),
    'A2. Maintenance affichée, jamais « Hors ligne »',
  );
  await shot(
    waiter,
    'A2-03-saisie-pendant-maintenance',
    'Consigne « Sur ce téléphone » pendant la maintenance',
  );
  await nav(waiter, '/apres-connexion');
  await k.at(waiter, '/maintenance');
  await waiter.getByText(/1 saisie en attente reste/).waitFor({ timeout: T });
  await shot(
    waiter,
    'A2-04-ecran-maintenance',
    'Écran « Maintenance en cours » : fin prévue, saisies conservées',
  );

  // ---------- A3 : sans connexion, avant déverrouillage ----------
  await k.network(waiter, false);
  await nav(waiter, '/deverrouiller');
  const off = waiter.locator('[data-offline-state]');
  await off.waitFor({ timeout: T });
  const offText = await off.innerText();
  check(
    /Dernière synchronisation\s+À \d/.test(offText),
    'A3. Dernière synchronisation de ce compte',
  );
  check(/1 saisie en attente/.test(offText), 'A3. Saisies en attente de ce compte seulement');
  await shot(
    waiter,
    'A3-01-sans-connexion',
    'Sans connexion : dernière synchro et saisies en attente',
  );
  await nav(waiter, '/connexion');
  const login = await text(waiter);
  check(
    !/en attente|synchronisation/i.test(login),
    'A3. Connexion hors ligne : rien des saisies d’un compte',
  );
  await k.network(waiter, true);

  // ---------- A2 : clôture, reprise, envoi ----------
  const hm = minute(runningStart).slice(11).replace(':', ' h ');
  const open = card.getByRole('button', { name: `Clore · ${hm}` });
  await open.click();
  await k.dialog(admin).getByLabel('Motif de clôture').fill('Correctif déployé, contrôles faits');
  await k.dialog(admin).getByRole('button', { name: 'Clore et reprendre le service' }).click();
  await card.getByText('Close', { exact: true }).first().waitFor({ timeout: T });
  await nav(waiter, '/maintenance');
  await waiter.getByRole('button', { name: 'Réessayer' }).click();
  await k.at(waiter, '/accueil');
  const memo = await until(
    () =>
      one<{ n: string }>(
        "SELECT count(*)::text AS n FROM club.memo WHERE club_id = $1 AND body LIKE 'Glace à recharger%'",
        [club.id],
      ),
    (r) => Number(r?.n ?? 0) > 0,
  );
  check(Number(memo?.n ?? 0) > 0, 'A2. Consigne envoyée à la fin de la maintenance');

  // ---------- A1 : abonnement expiré (phase de consultation D4) ----------
  await db.query(
    "UPDATE platform.subscription SET phase = 'read_only', phase_ends_at = now() + interval '90 days' WHERE club_id = $1",
    [club.id],
  );
  for (const p of [boss, waiter])
    await p.evaluate(() => {
      sessionStorage.removeItem('noctis:abonnement-vu');
    });
  await nav(boss, '/apres-connexion');
  await k.at(boss, '/abonnement');
  await boss.getByRole('button', { name: 'Renouveler mon abonnement' }).waitFor({ timeout: T });
  await shot(boss, 'A1-01-abonnement-expire-patron', 'Patron : renouveler ou consulter (D63)');
  await boss.getByRole('button', { name: 'Consulter mes données' }).click();
  await k.at(boss, '/accueil');
  await boss.getByText('Abonnement expiré').first().waitFor({ timeout: T });
  await shot(boss, 'A1-02-consultation', 'Consultation : bandeau « Abonnement expiré »');
  await nav(waiter, '/apres-connexion');
  await k.at(waiter, '/abonnement');
  const w = await text(waiter);
  check(
    !w.includes('Renouveler mon abonnement') && w.includes('lui seul peut renouveler'),
    'A1. Renouvellement réservé au patron',
  );
  await shot(waiter, 'A1-03-abonnement-expire-serveur', 'Serveur : prévenir le patron');
  await waiter.getByRole('button', { name: 'Consulter mes données' }).click();
  await k.at(waiter, '/accueil');

  // ---------- A1 : accès refusé ----------
  await waiter.evaluate(() => {
    location.hash = '/supervision';
  });
  await k.at(waiter, '/acces-refuse');
  await waiter.getByText('Accès refusé').first().waitFor({ timeout: T });
  await shot(
    waiter,
    'A1-04-acces-refuse',
    'Accès refusé : rôle insuffisant, responsable à contacter',
  );

  check(k.jsErrors.length === 0, `Aucune erreur JavaScript (${String(k.jsErrors.length)})`);
  log('Scénario accès A1–A3 : terminé');
  await cleanup();
  await k.close('scenario-acces.json');
} catch (e) {
  await k.failure();
  await cleanup().catch(() => undefined);
  await k.close('scenario-acces.json').catch(() => undefined);
  throw e;
}
