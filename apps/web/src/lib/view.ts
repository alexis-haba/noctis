// Lot 1 : logique d'affichage de la vue de service (aucun calcul d'argent ici : les montants viennent du
// serveur ou de @noctis/domain). États affichés avec le vocabulaire officiel ; une saisie non confirmée
// par le serveur n'est jamais présentée comme reçue, remise ou payée.
import type { OpView } from '@noctis/sync';
import type {
  CancelRequestView,
  ServiceLine,
  ServiceOrder,
  ServiceSnapshot,
  ServiceTab,
  ServiceTable,
} from '@noctis/sync/service';
import { displayPrice } from '@noctis/sync/service';
import type { StateTone } from '@noctis/ui';

export interface StateView {
  tone: StateTone;
  label: string;
}

/** État d'une ligne, vu du comptoir (« Nouvelle », « À remettre »…) ou du serveur. */
export function lineState(
  l: ServiceLine,
  req: CancelRequestView | undefined,
  pov: 'counter' | 'waiter',
): StateView {
  if (req?.status === 'pending') return { tone: 'alert', label: 'Annulation demandée' };
  switch (l.status) {
    case 'pending':
      return pov === 'counter'
        ? { tone: 'new', label: 'Nouvelle' }
        : { tone: 'new', label: 'Reçue · en attente du comptoir' };
    case 'accepted':
      return l.deliveredQty > 0
        ? { tone: 'progress', label: `Remise partielle · ${String(l.reservedQty)} à remettre` }
        : {
            tone: 'progress',
            label: pov === 'counter' ? 'À remettre' : 'Acceptée · en préparation',
          };
    case 'delivered':
      return { tone: 'ready', label: 'Remise' };
    case 'refused':
      return { tone: 'alert', label: 'Refusée' };
    case 'cancelled':
      return { tone: 'muted', label: 'Annulée' };
  }
}

/** État agrégé d'une commande (file du comptoir, maquette 096). */
export function orderState(
  lines: readonly ServiceLine[],
  reqs: readonly CancelRequestView[],
): StateView {
  const ids = new Set(lines.map((l) => l.lineId));
  if (reqs.some((r) => r.status === 'pending' && ids.has(r.lineId)))
    return { tone: 'alert', label: 'Annulation demandée' };
  if (lines.some((l) => l.status === 'pending')) return { tone: 'new', label: 'Nouvelle' };
  if (lines.some((l) => l.status === 'accepted' && l.reservedQty > 0))
    return { tone: 'progress', label: 'À remettre' };
  if (lines.every((l) => l.status === 'refused')) return { tone: 'alert', label: 'Refusée' };
  if (lines.every((l) => l.status === 'cancelled' || l.status === 'refused'))
    return { tone: 'muted', label: 'Annulée' };
  return { tone: 'ready', label: 'Remise' };
}

export const SEND_STATE: Record<OpView['status'], StateView> = {
  local: { tone: 'local', label: 'Sur ce téléphone' },
  sent: { tone: 'local', label: 'Envoyée' },
  received: { tone: 'new', label: 'Reçue' },
  review: { tone: 'alert', label: 'À vérifier' },
};

/** Montant affiché d'une ligne : une ligne refusée ne compte pas (rien n'a été vendu). */
export const lineAmount = (l: ServiceLine) =>
  l.status === 'refused'
    ? 0
    : (l.qty - l.cancelledQty - (l.refusedQty ?? 0)) * (l.unitPriceFg - l.unitDiscountFg);

export function linesOf(snap: ServiceSnapshot, order: ServiceOrder): ServiceLine[] {
  return snap.lines.filter((l) => l.orderId === order.id);
}

export function tabLines(snap: ServiceSnapshot, tabId: string): ServiceLine[] {
  return snap.lines.filter((l) => l.tabId === tabId);
}

export function tableOf(snap: ServiceSnapshot, id: string | null): ServiceTable | null {
  return id ? (snap.tables.find((t) => t.id === id) ?? null) : null;
}

/** Repère affiché d'une facture : « T7 · VIP » ou nom du client. */
export function tabPlace(
  snap: ServiceSnapshot,
  tab: Pick<ServiceTab, 'tableId' | 'customerLabel'>,
) {
  const t = tableOf(snap, tab.tableId);
  if (!t) return tab.customerLabel ?? 'Sans table';
  return t.vipSectionId ? `${t.label} · VIP` : t.label;
}

export function openTabsOn(snap: ServiceSnapshot, tableId: string): ServiceTab[] {
  return snap.tabs.filter((t) => t.tableId === tableId && t.status === 'open');
}

// ------------------------------------------------------------------ saisies locales superposées
export interface LocalOrder {
  op: OpView;
  orderId: string;
  tabId: string;
  isNewTab: boolean;
  tableId: string | null;
  customerLabel: string | null;
  lines: { lineId: string; formatId: string; qty: number }[];
}

/** Commandes saisies sur ce téléphone que le serveur n'a pas encore reçues (ou à vérifier). */
export function localOrders(
  snap: ServiceSnapshot | null,
  pending: readonly OpView[],
): LocalOrder[] {
  const known = new Set(snap?.orders.map((o) => o.id) ?? []);
  return pending
    .filter((o) => o.type === 'order.create')
    .map((o) => {
      const p = o.env.payload as {
        orderId: string;
        tab: { tabId: string; isNew: boolean; tableId?: string; customerLabel?: string };
        lines: { lineId: string; saleFormatId: string; qty: number }[];
      };
      return {
        op: o,
        orderId: p.orderId,
        tabId: p.tab.tabId,
        isNewTab: p.tab.isNew,
        tableId: p.tab.tableId ?? null,
        customerLabel: p.tab.customerLabel ?? null,
        lines: p.lines.map((l) => ({ lineId: l.lineId, formatId: l.saleFormatId, qty: l.qty })),
      };
    })
    .filter((o) => !known.has(o.orderId));
}

/** Montant indicatif d'une commande locale (tarif affiché ; le prix est figé par le serveur à la réception). */
export function localAmount(snap: ServiceSnapshot, o: LocalOrder): number {
  const table = tableOf(
    snap,
    o.tableId ?? snap.tabs.find((t) => t.id === o.tabId)?.tableId ?? null,
  );
  return o.lines.reduce((sum, l) => {
    const item = snap.catalog.find((c) => c.formatId === l.formatId);
    return sum + (item ? (displayPrice(item, table) ?? 0) * l.qty : 0);
  }, 0);
}

export const productName = (snap: ServiceSnapshot, formatId: string) =>
  snap.catalog.find((c) => c.formatId === formatId)?.name ?? 'Article';

/** Quantité affichée d'une ligne : la part refusée au comptoir (D56) n'en fait plus partie. */
export const shownQty = (l: ServiceLine): number =>
  l.status === 'refused' ? l.qty : l.qty - (l.refusedQty ?? 0);

/**
 * Quantités d'une ligne, selon leur pertinence (remise progressive, rupture, annulation) : jamais « 12 × »
 * seul quand 6 sont déjà remises. « Restantes » = acceptées non encore remises (toujours réservées).
 */
export function qtyFacts(l: ServiceLine): { key: string; label: string; n: number }[] {
  const refused = l.refusedQty ?? 0;
  const accepted = l.status === 'pending' || l.status === 'refused' ? 0 : l.qty - refused;
  const out: { key: string; label: string; n: number }[] = [
    { key: 'ordered', label: 'commandées', n: l.qty },
  ];
  if (accepted > 0 && accepted !== l.qty)
    out.push({ key: 'accepted', label: 'acceptées', n: accepted });
  if (refused > 0) out.push({ key: 'refused', label: 'refusées', n: refused });
  if (l.cancelledQty > 0) out.push({ key: 'cancelled', label: 'annulées', n: l.cancelledQty });
  if (l.deliveredQty > 0) out.push({ key: 'delivered', label: 'remises', n: l.deliveredQty });
  if (l.status === 'accepted' && l.reservedQty > 0)
    out.push({ key: 'left', label: 'restantes', n: l.reservedQty });
  return out.length === 1 ? [] : out;
}
