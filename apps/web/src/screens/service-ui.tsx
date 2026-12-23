// Briques communes des écrans de service (Lot 1).
import { Banner, Button, EmptyState, Skeleton, StatePill, type IconName } from '@noctis/ui';
import type { OpView } from '@noctis/sync';
import type { ReactNode } from 'react';
import { go } from '../lib/router.tsx';
import { fgText, timeText, useService } from '../lib/service.tsx';
import { SEND_STATE } from '../lib/view.ts';

export const OP_TITLE: Record<string, string> = {
  'night.open': 'Ouverture de la soirée',
  'shift.open': 'Ouverture de votre caisse',
  'shift.handover': 'Relève du comptoir',
  'stock.count': 'Comptage du stock',
  'variance.review': 'Examen d’un écart',
  'quarantine.resolve': 'Traitement d’une quarantaine',
  'club.storeroom_mode': 'Mode d’approvisionnement',
  'club.remainder_mode': 'Mode du contrôle des restes',
  'stock.recount': 'Recomptage',
  'stock.takeover': 'Prise en charge du stock',
  'bottle.open': 'Ouverture d’une bouteille',
  'bottle.measure': 'Mesure d’une bouteille entamée',
  'bottle.transfer': 'Transfert d’une bouteille entamée',
  'bottle.loss': 'Perte sur une bouteille entamée',
  'stock.incident': 'Incident de stock',
  'stock.check_request': 'Contrôle demandé',
  'stock.takeover_bypass': 'Procédure exceptionnelle',
  'rule.set': 'Règle de gestion',
  'supplier.save': 'Fiche fournisseur',
  'packaging.save': 'Conditionnement',
  'supplier.invoice': 'Facture fournisseur',
  'supplier.invoice_event': 'Décision sur une facture fournisseur',
  'supplier.pay': 'Paiement fournisseur',
  'attachment.add': 'Justificatif',
  'stock.receive': 'Réception de stock',
  'damage.decide': 'Décision sur un dommage',
  'stock.variance_match': 'Rapprochement d’écarts de stock',
  'tab.transfer': 'Reprise ou déplacement de facture',
  'tab.unpaid': 'Qualification d’un impayé',
  'variance.assign': 'Traitement d’un écart confié',
  'shift.handover_reroute': 'Relève confiée à un autre entrant',
  'order.create': 'Commande',
  'sale.direct': 'Vente directe',
  'line.decide': 'Décision',
  'line.deliver': 'Remise des boissons',
  'line.serve': 'Acceptation et remise',
  'line.cancel': 'Annulation',
  'refund.pay': 'Remboursement versé',
  'line.cancel_request': 'Demande d’annulation',
  'line.cancel_decline': 'Refus de l’annulation',
  'tab.share_request': 'Demande d’ajout à une facture',
  'tab.share_decide': 'Réponse à une demande d’ajout',
  'tab.share_record': 'Accord consigné par un gérant',
  'tab.share_withdraw': 'Retrait d’un accord',
  'rescue.declare': 'Déclaration par code',
  'payment.record': 'Encaissement',
  'money.transfer.declare': 'Remise d’argent',
  'money.transfer.confirm': 'Réception d’argent',
  'mission.assign': 'Désignation',
  'area.save': 'Espace',
  'night.planned_end': 'Fin prévue de la soirée',
  'club.planned_end': 'Heure de fin prévue',
  'favorite.set': 'Favoris',
  'table.save': 'Table',
  'memo.create': 'Consigne',
};

/** Titre lisible d'une saisie : jamais l'identifiant technique ; la consigne montre son texte. */
function opTitle(op: OpView): string {
  if (op.type === 'memo.create') {
    const raw = (op.env.payload as { body?: unknown }).body;
    const body = typeof raw === 'string' ? raw.trim() : '';
    return body ? `Consigne · ${body.length > 60 ? `${body.slice(0, 59)}…` : body}` : 'Consigne';
  }
  return OP_TITLE[op.type] ?? 'Saisie';
}

/** Saisies de cette personne pas encore reçues par le serveur (ou à vérifier), au vocabulaire officiel. */
export function PendingStrip({ types }: { types?: readonly string[] }) {
  const svc = useService();
  const items = svc.pending.filter((o) => !types || types.includes(o.type));
  if (items.length === 0) return null;
  return (
    <div className="nx-rows" aria-label="Saisies en attente">
      {items.slice(0, 4).map((o) => (
        <PendingRow key={o.id} op={o} />
      ))}
    </div>
  );
}

function PendingRow({ op }: { op: OpView }) {
  const st = SEND_STATE[op.status];
  const amount = (op.env.payload as { amountFg?: unknown }).amountFg;
  return (
    <button
      type="button"
      className="nx-orow"
      onClick={() => go(op.status === 'review' ? '/envois' : `/qr/afficher?id=${op.id}`)}
    >
      <span>
        <span className="nx-orow__title">{opTitle(op)}</span>
        <span className="nx-orow__sub" style={{ display: 'block' }}>
          Saisie à {timeText(new Date(op.createdAt).toISOString())}
          {op.message ? ` · ${op.message}` : ''}
        </span>
      </span>
      <span className="nx-orow__end">
        <StatePill tone={st.tone}>{st.label}</StatePill>
        {typeof amount === 'number' && <span className="nx-orow__amount">{fgText(amount)}</span>}
      </span>
    </button>
  );
}

/** Origine de la vue : en direct, ou copie de ce téléphone (hors ligne). */
export function ViewBanner() {
  const svc = useService();
  if (svc.error && svc.source !== 'live')
    return (
      <Banner
        tone="error"
        title="Lecture impossible"
        action={
          <Button variant="ghost" onClick={() => void svc.refresh()}>
            Réessayer
          </Button>
        }
      >
        {svc.error}
      </Banner>
    );
  if (svc.snap?.night && svc.snap.night.status !== 'operating')
    return (
      <Banner tone="pending" title="Service terminé" icon="clock">
        Plus aucune nouvelle commande. Terminez les remises, les encaissements, les remises d’argent
        et les comptages : la clôture les attend.
      </Banner>
    );
  if (svc.source === 'cache')
    return (
      <Banner tone="offline" title="Copie de ce téléphone" icon="cloudOff">
        Dernière lecture {svc.snap ? `à ${timeText(svc.snap.serverTime)}` : 'inconnue'}. Les
        nouvelles saisies partiront au retour du réseau.
      </Banner>
    );
  return null;
}

/** Contenu d'un écran de service : squelette tant que rien n'est lu, sinon la vue. */
export function WithSnap({ children }: { children: (ready: true) => ReactNode }) {
  const svc = useService();
  if (!svc.snap)
    return svc.error ? (
      <ViewBanner />
    ) : (
      <div className="nx-stack" aria-busy="true">
        <Skeleton height={96} radius={20} />
        <Skeleton height={72} radius={14} />
        <Skeleton height={72} radius={14} />
      </div>
    );
  return <>{children(true)}</>;
}

/** Ce que chaque rôle pourra faire une fois la soirée ouverte (écrans sans données). */
const NIGHT_HINTS: Record<string, { icon: IconName; text: string }[]> = {
  waiter: [
    { icon: 'table', text: 'Prendre les commandes par table, même sur une table occupée' },
    { icon: 'coins', text: 'Encaisser vos clients et suivre leurs factures' },
    { icon: 'wallet', text: 'Remettre l’argent au gérant, suivi jusqu’à son comptage' },
  ],
  manager: [
    { icon: 'register', text: 'Ouvrir votre caisse et recevoir les commandes en direct' },
    { icon: 'bottle', text: 'Accepter, remettre et vendre directement au comptoir' },
    { icon: 'coins', text: 'Compter l’argent remis par les serveurs' },
  ],
  owner: [
    { icon: 'grid', text: 'Suivre les ventes et l’argent de chaque comptoir' },
    { icon: 'users', text: 'Voir ce que détient chaque serveur' },
    { icon: 'alert', text: 'Examiner les écarts et les annulations' },
  ],
};

export function NoNight({ action }: { action?: ReactNode }) {
  const svc = useService();
  const role = svc.snap?.me.role ?? 'waiter';
  const key = role === 'head_manager' ? 'manager' : role === 'partner' ? 'owner' : role;
  return (
    <EmptyState
      icon="clock"
      title="Soirée non ouverte"
      hints={NIGHT_HINTS[key] ?? NIGHT_HINTS['waiter'] ?? []}
      {...(action ? { action } : {})}
    >
      Tout s’active à l’ouverture de la soirée. Pendant la soirée, vous pourrez :
    </EmptyState>
  );
}

export function PageHead({
  eyebrow,
  title,
  sub,
  action,
}: {
  eyebrow?: string | undefined;
  title: string;
  sub?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="nx-row nx-row--between nx-row--wrap" style={{ alignItems: 'flex-end' }}>
      <div className="nx-stack nx-stack--sm" style={{ minWidth: 0 }}>
        {eyebrow && <span className="nx-eyebrow">{eyebrow}</span>}
        <h1 className="nx-title">{title}</h1>
        {sub && <p className="nx-lead">{sub}</p>}
      </div>
      {action}
    </header>
  );
}
