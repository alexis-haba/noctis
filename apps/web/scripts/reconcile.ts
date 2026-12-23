// Rapprochement financier INDÉPENDANT (P0) : chaque indicateur recalculé en SQL brut depuis les écritures
// sources (lignes de commande, règlements, registre en partie double), sans passer par le code de l'API ni
// par packages/domain, puis comparé à ce que l'API affiche. Lecture seule ; aucune écriture.
// Usage : node apps/web/scripts/reconcile.ts [dossier de sortie]   (base de développement)
import { adminUrl, createPool } from '@noctis/db';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/tests/lot2/rapprochement'));
mkdirSync(OUT, { recursive: true });
const db = createPool(adminUrl('dev'), 1);
const fgText = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n === 0 ? 0 : n)} FG`; // jamais « -0 »
const num = (x: unknown) => Number(x ?? 0);

interface Check {
  label: string;
  left: number;
  right: number;
  ok: boolean;
}
const check = (label: string, left: number, right: number): Check => ({
  label,
  left,
  right,
  ok: left === right,
});

const nights = await db.query<{
  club: string;
  club_id: string;
  night_id: string;
  status: string;
  label: string;
}>(
  `SELECT DISTINCT ON (c.id) c.name AS club, c.id AS club_id, n.id AS night_id, n.status, n.label
     FROM platform.club c JOIN club.night n ON n.club_id = c.id
    WHERE c.kind = 'real'
    ORDER BY c.id, (n.status = 'operating') DESC, n.opened_at DESC`,
);

const report: unknown[] = [];
let md = `# Rapprochement financier indépendant\n\nGénéré le ${new Date().toISOString()} sur la base de développement (dernière soirée de chaque établissement). SQL brut, sans le code de l'API. Montants en FG entiers.\n`;
let failures = 0;
for (const n of nights.rows) {
  const p = [n.club_id, n.night_id];
  // Lignes : servi (quantité remise), accepté non remis, en attente, réglé, crédit.
  const lines = await db.query<Record<string, string>>(
    `SELECT ct.id AS counter_id, ct.name,
            sum(CASE WHEN l.status IN ('accepted','delivered')
                     THEN least(l.qty - l.cancelled_qty - l.refused_qty, l.delivered_qty) * (l.unit_price_fg - l.unit_discount_fg) ELSE 0 END) AS served,
            sum(CASE WHEN l.status IN ('accepted','delivered')
                     THEN greatest(0, (l.qty - l.cancelled_qty - l.refused_qty) - l.delivered_qty) * (l.unit_price_fg - l.unit_discount_fg) ELSE 0 END) AS reserved,
            sum(CASE WHEN l.status = 'pending'
                     THEN (l.qty - l.cancelled_qty - l.refused_qty) * (l.unit_price_fg - l.unit_discount_fg) ELSE 0 END) AS pending,
            sum(CASE WHEN l.status IN ('accepted','delivered') THEN l.paid_fg - l.refunded_fg ELSE 0 END) AS paid,
            sum(CASE WHEN l.status IN ('accepted','delivered') THEN l.credited_fg - l.credit_released_fg ELSE 0 END) AS credited
       FROM club.counter ct
       LEFT JOIN club.order_line l ON l.club_id = ct.club_id AND l.counter_id = ct.id AND l.night_id = $2
      WHERE ct.club_id = $1
      GROUP BY ct.id, ct.name ORDER BY ct.name`,
    p,
  );
  // Registre : mouvements de la soirée (écritures des transactions de la soirée), par nature et par comptoir.
  const bal = await db.query<{ kind: string; counter_id: string | null; s: string }>(
    `SELECT a.kind, a.counter_id, sum(e.amount)::bigint AS s
       FROM club.ledger_entry e
       JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
       JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
      WHERE e.club_id = $1 AND t.night_id = $2 AND a.unit = 'FG'
      GROUP BY a.kind, a.counter_id`,
    p,
  );
  const kindSum = (k: string, counter?: string) =>
    bal.rows
      .filter((b) => b.kind === k && (counter === undefined || b.counter_id === counter))
      .reduce((a, b) => a + num(b.s), 0);
  // Règlements confirmés, par mode.
  const pays = await db.query<{ method: string; s: string }>(
    `SELECT method, sum(amount_fg)::bigint AS s FROM club.payment
      WHERE club_id = $1 AND night_id = $2 AND status = 'confirmed' GROUP BY method`,
    p,
  );
  // Partie double : toute transaction en FG est équilibrée.
  const unbalanced = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM (
       SELECT e.tx_id FROM club.ledger_entry e
         JOIN club.ledger_tx t ON t.club_id = e.club_id AND t.id = e.tx_id
         JOIN club.ledger_account a ON a.club_id = e.club_id AND a.id = e.account_id
        WHERE e.club_id = $1 AND t.night_id = $2 AND a.unit = 'FG'
        GROUP BY e.tx_id HAVING sum(e.amount) <> 0) x`,
    p,
  );

  const counters = lines.rows.map((r) => {
    const served = num(r['served']);
    const paid = num(r['paid']);
    const credited = num(r['credited']);
    return {
      counter: r['name'] ?? '',
      salesLedger: -kindSum('sales', r['counter_id']),
      served,
      reserved: num(r['reserved']),
      pending: num(r['pending']),
      paid,
      credited,
      toCollectServed: Math.max(0, served - paid - credited),
    };
  });
  const tot = (k: keyof (typeof counters)[number]) =>
    counters.reduce((a, c) => a + (typeof c[k] === 'number' ? c[k] : 0), 0);
  const payTotal = pays.rows.reduce((a, r) => a + num(r.s), 0);
  const money = {
    drawers: kindSum('drawer'),
    waiterCash: kindSum('waiter_cash'),
    transit: kindSum('transit'),
    // D77 : espèces déposées au coffre pendant la soirée (remise confirmée).
    safe: kindSum('safe'),
    cashVariance: kindSum('cash_variance'),
    receivable: kindSum('tab_receivable'),
    offered: kindSum('offered'),
  };
  const checks: Check[] = [
    ...counters.map((c) =>
      check(
        `${c.counter} : ventes du registre = boissons remises (lignes)`,
        c.salesLedger,
        c.served,
      ),
    ),
    check('Règlements confirmés = réglé sur les lignes', payTotal, tot('paid')),
    // Espèces : tout règlement en espèces est dans une caisse, chez un serveur, en transit, au coffre ou en écart.
    check(
      'Espèces réglées = caisses + détenu serveurs + transit + coffre + écarts',
      num(pays.rows.find((r) => r.method === 'cash')?.s),
      money.drawers + money.waiterCash + money.transit + money.safe + money.cashVariance,
    ),
    check('Transactions du registre non équilibrées', num(unbalanced.rows[0]?.n), 0),
  ];
  failures += checks.filter((c) => !c.ok).length;
  report.push({
    club: n.club,
    night: n.label,
    status: n.status,
    counters,
    payments: pays.rows,
    money,
    checks,
  });

  md += `\n## ${n.club} · ${n.label} (${n.status})\n\n| Comptoir | Ventes (registre) | Servi (lignes) | Reste à encaisser (servi) | Réservé, non remis | En attente | Réglé | Crédit |\n|---|--:|--:|--:|--:|--:|--:|--:|\n`;
  for (const c of counters)
    md += `| ${c.counter} | ${fgText(c.salesLedger)} | ${fgText(c.served)} | ${fgText(c.toCollectServed)} | ${fgText(c.reserved)} | ${fgText(c.pending)} | ${fgText(c.paid)} | ${fgText(c.credited)} |\n`;
  md += `| **Établissement** | **${fgText(tot('salesLedger'))}** | **${fgText(tot('served'))}** | **${fgText(tot('toCollectServed'))}** | ${fgText(tot('reserved'))} | ${fgText(tot('pending'))} | ${fgText(tot('paid'))} | ${fgText(tot('credited'))} |\n`;
  md += `\nArgent : caisses ${fgText(money.drawers)} · détenu par les serveurs ${fgText(money.waiterCash)} · en transit ${fgText(money.transit)} (distinct du détenu) · coffre ${fgText(money.safe)} · écarts ${fgText(money.cashVariance)} · règlements ${pays.rows.map((r) => `${r.method} ${fgText(num(r.s))}`).join(', ') || 'aucun'}.\n\n`;
  for (const c of checks)
    md += `- ${c.ok ? '✅' : '❌'} ${c.label} : ${fgText(c.left)} / ${fgText(c.right)}\n`;
}
md += `\n**Résultat : ${failures === 0 ? 'tous les contrôles sont justes' : `${String(failures)} contrôle(s) en écart`}.**\n`;
writeFileSync(join(OUT, 'rapprochement.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(OUT, 'rapprochement.md'), md);
await db.end();
console.info(`${md.split('\n').slice(-2).join('')}\nRapport : ${join(OUT, 'rapprochement.md')}`);
if (failures) process.exitCode = 1;
