// Lot 3 · Comptes du matin, dans l'application réelle (Prestige Club, plusieurs comptoirs et serveurs) :
//  3.2 livraison avec articles abîmés et à retourner, registre des dommages et décisions nommées ;
//  (les étapes suivantes s'ajoutent ici au fil du lot).
// Reproductible après un arrêt brutal : les soirées d'une exécution interrompue sont d'abord menées à la clôture
// définitive par le moteur (demo-recover). Prérequis : pnpm demo:setup, API et aperçu web démarrés.
// Usage : node apps/web/scripts/scenario-lot3.ts [dossier de sortie]
import { appUrl, buildFixtures, createPool } from '@noctis/db';
import { join, resolve } from 'node:path';
import { beginRun, recoverNight } from './demo-recover.ts';
import { ROOT, startKit, T } from './demo-kit.ts';

const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot3'));
const k = await startKit(OUT, 'Prestige');
const { check, shot, nav, dialog, one, until } = k;
const fx = buildFixtures().clubs.prestige;
const need = <V>(v: V | undefined, what: string): V => {
  if (v === undefined) throw new Error(`Fixtures : ${what} absent`);
  return v;
};
const product = (key: string) =>
  need(
    fx.products.find((p) => p.key === key),
    key,
  );
const skol = product('skol');
const app = createPool(appUrl('dev'), 4);
const n = (v: unknown) => Number(v ?? 0);
const bal = async (kind: string, where: string, params: unknown[]) =>
  n(
    (
      await one<{ s: string }>(
        `SELECT coalesce(sum(b.balance), 0) AS s FROM club.account_balance b
           JOIN club.ledger_account a ON a.club_id = b.club_id AND a.id = b.account_id
          WHERE a.club_id = $1 AND a.kind = $2 AND ${where}`,
        [fx.id, kind, ...params],
      )
    )?.s,
  );

// Arrêt brutal d'une exécution précédente, ou soirée de démonstration restée ouverte : menées à la définitive.
const run = await beginRun('lot3', fx.id);
const leftover = (
  await k.db.query<{ id: string }>(
    "SELECT id FROM club.night WHERE club_id = $1 AND status <> 'closed_final' ORDER BY opened_at",
    [fx.id],
  )
).rows;
if (leftover.length > 0)
  console.info(
    `Reprise de ${String(leftover.length)} soirée(s) de démonstration restée(s) ouverte(s)…`,
  );
for (const r of leftover) await recoverNight(k.db, app, fx.id, r.id);

const gp = await k.device('gerant-principal', 'desk');

try {
  await k.signIn(gp, k.acc('prestigeGerant'));

  // ---------------------------------------------------------------- 3.2 · livraison et dommages (S30)
  await nav(gp, '/stock/livraisons');
  const form = gp.locator('[data-delivery-form]');
  await form.waitFor({ timeout: T });
  await form.getByLabel('Fournisseur').fill('Brasserie de démonstration');
  const blRef = `BL-${String(Date.now()).slice(-6)}`;
  await form.getByLabel('Référence du bon').fill(blRef);
  await form.getByLabel('Ajouter un produit').fill('Skol');
  await form.getByRole('button', { name: skol.name, exact: true }).click();
  const line = gp.locator('[data-delivery-line]').first();
  await line.getByRole('textbox', { name: 'Saisir · Attendues (bon)' }).fill('100');
  await line.getByRole('textbox', { name: 'Saisir · Acceptées (vendables)' }).fill('96');
  await line.getByRole('textbox', { name: 'Saisir · Abîmées' }).fill('4');
  const summary = await gp.locator('[data-delivery-summary]').innerText();
  check(
    /Vendables\s*96/.test(summary) && /dommages\s*4/i.test(summary),
    'S30 · 100 livrées dont 4 cassées : 96 vendables, 4 au registre des dommages (avant envoi)',
  );
  await shot(gp, 'S30-01-livraison', 'S30 · Livraison : acceptées, abîmées, au coût du bon', false);
  const before = await bal('stock_quarantine', 'a.product_id = $3', [skol.id]);
  await gp.getByRole('button', { name: 'Enregistrer la livraison' }).click();
  const receipt = await until(
    () =>
      one<{ id: string; accepted: number; damaged: number; delivered: number }>(
        `SELECT r.id, l.qty_accepted AS accepted, l.qty_damaged AS damaged, l.qty_delivered AS delivered
           FROM club.stock_receipt r JOIN club.stock_receipt_line l ON l.club_id = r.club_id AND l.receipt_id = r.id
          WHERE r.club_id = $1 AND l.product_id = $2 AND r.reference = $3`,
        [fx.id, skol.id, blRef],
      ),
    (r) => r !== undefined && r.delivered === 100,
  );
  check(
    receipt?.accepted === 96 &&
      receipt.damaged === 4 &&
      (await bal('stock_quarantine', 'a.product_id = $3', [skol.id])) === before + 4,
    'S30 · Bon enregistré : 96 vendables, 4 en quarantaine (registre des dommages), coût figé',
  );
  await gp.getByRole('button', { name: /Registre des dommages/ }).click();
  const dmg = gp.locator('[data-damage]').first();
  await dmg.waitFor({ timeout: T });
  await shot(
    gp,
    'S30-02-registre-dommages',
    'S30 · Registre des dommages : décision attendue',
    false,
  );
  await dmg.getByRole('button', { name: 'Perte définitive' }).click();
  await dialog(gp)
    .getByLabel('Motif')
    .fill('Bouteilles cassées à la livraison, constat du livreur');
  await shot(gp, 'S30-03-perte-definitive', 'S30 · Perte définitive nommée et motivée', false);
  await dialog(gp).getByRole('button', { name: 'Confirmer la décision' }).click();
  const decided = await until(
    () =>
      one<{ n: number }>(
        `SELECT count(*)::int AS n FROM club.damage_decision x JOIN club.damage_record d
            ON d.club_id = x.club_id AND d.id = x.damage_id
          WHERE x.club_id = $1 AND d.source_id = $2 AND x.decision = 'written_off'`,
        [fx.id, receipt?.id ?? ''],
      ),
    (r) => (r?.n ?? 0) > 0,
  );
  check(
    (decided?.n ?? 0) === 1,
    'S30 · Perte définitive enregistrée, au coût figé, imputée à personne',
  );
} catch (e) {
  await k.failure();
  await app.end();
  await k.close('scenario-lot3.json', { ok: false });
  throw e;
}
await app.end();
check(
  k.jsErrors.length === 0,
  `Aucune erreur JavaScript (${String(k.jsErrors.length)}) ${k.jsErrors.join(' | ')}`,
);
run.done();
await k.close('scenario-lot3.json', { ok: true });
console.info(`\nLot 3 : scénario réussi, ${String(k.shots.length)} captures.`);
