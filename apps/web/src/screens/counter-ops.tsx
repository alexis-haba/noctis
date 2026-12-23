// Planches Indigo 08 à 10 : stock du comptoir (réception depuis le magasin, en deux temps), relève de gérant
// (S12 : deux comptages distincts, argent en transit au nom du sortant) et clôture provisoire (contrôles,
// comptages de caisse, écarts visibles). Le moteur revérifie chaque droit ; l'interface ne fait que masquer.
import type { ServiceSnapshot } from '@noctis/sync/service';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  SelectField,
  Skeleton,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go, useRoute } from '../lib/router.tsx';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { ProductThumb } from './product-thumb.tsx';
import { NoNight, OP_TITLE, PageHead, ViewBanner, WithSnap } from './service-ui.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');

function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      toast('pending', label);
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

// ============================================================================ planche 08 : stock du comptoir
export function CounterStockScreen() {
  useGuard();
  return (
    <AppShell title="Stock du comptoir">
      <ViewBanner />
      <WithSnap>{() => <CounterStock />}</WithSnap>
    </AppShell>
  );
}

interface StockRow {
  productId: string;
  name: string;
  category: string;
  photo: ServiceSnapshot['catalog'][number]['photo'];
  free: number;
  reserved: number;
}

function CounterStock() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { busy, run } = useRun();
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [received, setReceived] = useState<Record<string, number>>({});
  const [pick, setPick] = useState<{ qty: number; from: string; to: string } | null>(null);
  const shift = snap.myShift;
  const cs = snap.counterStock;
  const rows = useMemo(() => {
    const seen = new Map<string, StockRow>();
    for (const c of snap.catalog)
      if (c.stockHere && !seen.has(c.productId))
        seen.set(c.productId, {
          productId: c.productId,
          name: c.name,
          category: c.category,
          photo: c.photo,
          free: c.stockHere.free,
          reserved: c.stockHere.reserved,
        });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [snap.catalog]);
  if (!snap.night) return <NoNight />;
  if (!shift || !cs)
    return (
      <EmptyState icon="box" title="Aucun comptoir tenu">
        Le stock du comptoir s’affiche pour le gérant qui tient sa caisse.
      </EmptyState>
    );
  const counterName = snap.counters.find((c) => c.id === shift.counterId)?.name ?? 'Comptoir';
  const q = query.trim().toLowerCase();
  // Par défaut : les produits présents au comptoir ou attendus du magasin ; les autres sur demande.
  const expected = new Set(cs.incoming.map((t) => t.productId));
  const stocked = (r: StockRow) => r.free + r.reserved > 0 || expected.has(r.productId);
  const matching = rows.filter((r) => !q || r.name.toLowerCase().includes(q));
  const shown = all || q ? matching : matching.filter(stocked);
  const hidden = matching.length - shown.length;
  const current = rows.find((r) => r.productId === sel) ?? shown[0] ?? null;
  const incoming = cs.incoming.filter((t) => t.productId === current?.productId);
  const fridge = cs.locations.find((l) => l.kind === 'fridge') ?? cs.locations[0];
  const pendingOps = svc.pending.filter(
    (o) => o.type === 'stock.transfer.receive' || o.type === 'stock.transfer.send',
  );

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={counterName}
        title="Stock du comptoir"
        sub="Physique = réservé + libre. Accepter réserve ; seule la remise fait sortir le stock."
      />
      {pendingOps.length > 0 && (
        <Banner tone="pending" title="Mouvement de stock en attente du serveur" icon="clock">
          {count(pendingOps.length, 'saisie', 'saisies')} sur ce téléphone : le stock affiché sera
          mis à jour après confirmation.
        </Banner>
      )}
      <div className="nx-ops-split">
        <Card title="Produits" flush>
          <div className="nx-stack" style={{ padding: 16 }}>
            <TextField
              label="Rechercher un produit"
              value={query}
              onValue={setQuery}
              placeholder="Nom du produit"
            />
            <div className="nx-table-wrap">
              <table className="nx-stocktable" data-counter-stock>
                <thead>
                  <tr>
                    <th scope="col">Produit</th>
                    <th scope="col">Physique</th>
                    <th scope="col">Réservé</th>
                    <th scope="col">Libre</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr
                      key={r.productId}
                      data-selected={r.productId === current?.productId || undefined}
                      onClick={() => setSel(r.productId)}
                    >
                      <th scope="row">
                        <button type="button" className="nx-stocktable__name">
                          <ProductThumb small name={r.name} category={r.category} photo={r.photo} />
                          {r.name}
                        </button>
                      </th>
                      <td className="nx-num">{r.free + r.reserved}</td>
                      <td className="nx-num">{r.reserved}</td>
                      <td className="nx-num">
                        {r.free <= 0 ? (
                          <Badge tone="error">Rupture</Badge>
                        ) : (
                          <span className={r.free <= 6 ? 'nx-amber' : 'nx-mint'}>{r.free}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hidden > 0 && (
              <Button variant="ghost" block icon="chevronDown" onClick={() => setAll(true)}>
                {`Afficher ${count(hidden, 'produit sans stock', 'produits sans stock')} ici`}
              </Button>
            )}
          </div>
        </Card>
        {current && (
          <Card title="Approvisionnement">
            <div className="nx-stack">
              <div className="nx-row" style={{ gap: 12 }}>
                <ProductThumb
                  name={current.name}
                  category={current.category}
                  photo={current.photo}
                />
                <strong style={{ fontSize: '1.2rem' }}>{current.name}</strong>
              </div>
              {incoming.length === 0 && (
                <p className="nx-subtle">Aucune réception en attente pour ce produit.</p>
              )}
              {incoming.map((t) => {
                const qty = received[t.transferId] ?? t.qty;
                const mine = t.sentBy === snap.me.memberId && cs.storeroomMode !== 'simple';
                const physical = current.free + current.reserved;
                return (
                  <div key={t.transferId} className="nx-stack" data-incoming={t.transferId}>
                    <Badge tone="violet" icon="swap">
                      {t.fromName} → {cs.locations.find((l) => l.id === t.toLocationId)?.name ?? ''}
                    </Badge>
                    <p className="nx-subtle">
                      Envoyé par {plainName(t.sentByName)} à {timeText(t.sentAt)} :{' '}
                      {count(t.qty, 'unité', 'unités')}
                    </p>
                    <dl className="nx-kv">
                      <dt>Reste au comptoir</dt>
                      <dd className="nx-num">{physical}</dd>
                      <dt>Quantité reçue</dt>
                      <dd>
                        <Stepper
                          editable
                          label={`Quantité reçue · ${current.name}`}
                          value={qty}
                          min={0}
                          max={t.qty}
                          onChange={(v) => setReceived((s) => ({ ...s, [t.transferId]: v }))}
                        />
                      </dd>
                      <dt>Total physique après réception</dt>
                      <dd className="nx-num nx-gold">{physical + qty}</dd>
                    </dl>
                    {qty < t.qty && (
                      <Banner tone="pending" title="Quantité inférieure à l’envoi" icon="alert">
                        {count(
                          t.qty - qty,
                          'unité manquante sera examinée',
                          'unités manquantes seront examinées',
                        )}{' '}
                        au nom de l’envoi ; rien n’est corrigé en silence.
                      </Banner>
                    )}
                    {mine ? (
                      <p className="nx-subtle">
                        Vous avez envoyé ce transfert : un collègue confirme sa réception.
                      </p>
                    ) : (
                      <Button
                        block
                        size="lg"
                        icon="checkCircle"
                        busy={busy}
                        onClick={() =>
                          void run('Réception envoyée', () =>
                            svc.capture('stock.transfer.receive', {
                              transferId: t.transferId,
                              qtyReceived: qty,
                            }),
                          )
                        }
                      >
                        Confirmer la réception · {qty}
                      </Button>
                    )}
                  </div>
                );
              })}
              {cs.storerooms.length > 0 && fridge && (
                <Button
                  variant="secondary"
                  block
                  icon="plus"
                  onClick={() =>
                    setPick({ qty: 12, from: cs.storerooms[0]?.id ?? '', to: fridge.id })
                  }
                >
                  Prélever au magasin
                </Button>
              )}
              <p className="nx-subtle">
                Une réception ne se compte qu’une fois : elle est confirmée par une autre personne
                que celle qui a envoyé, puis le stock du comptoir augmente.
              </p>
            </div>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={pick !== null}
        icon="box"
        title={`Prélever au magasin · ${current?.name ?? ''}`}
        confirmLabel={`Envoyer ${String(pick?.qty ?? 0)}`}
        busy={busy}
        confirmDisabled={!pick || pick.qty <= 0 || !current}
        onCancel={() => setPick(null)}
        onConfirm={() => {
          if (!pick || !current) return;
          void run('Envoi au comptoir enregistré · à confirmer à la réception', () =>
            svc.capture('stock.transfer.send', {
              transferId: uuidv7(),
              productId: current.productId,
              fromLocationId: pick.from,
              toLocationId: pick.to,
              qty: pick.qty,
            }),
          ).then((ok) => ok && setPick(null));
        }}
      >
        {pick && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <SelectField
              label="Magasin"
              value={pick.from}
              onChange={(v) => setPick({ ...pick, from: v })}
              options={cs.storerooms.map((r) => ({ value: r.id, label: r.name }))}
            />
            <SelectField
              label="Vers"
              value={pick.to}
              onChange={(v) => setPick({ ...pick, to: v })}
              options={cs.locations.map((l) => ({ value: l.id, label: l.name }))}
            />
            <Stepper
              editable
              label="Quantité envoyée"
              value={pick.qty}
              min={1}
              max={500}
              onChange={(v) => setPick({ ...pick, qty: v })}
            />
            <p>
              Le stock passe « en transit » ; il n’est disponible au comptoir qu’après la réception
              confirmée par une autre personne.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ planche 09 : relève de gérant
export function HandoverScreen() {
  useGuard();
  return (
    <AppShell title="Relève de gérant">
      <ViewBanner />
      <WithSnap>{() => <Handover />}</WithSnap>
    </AppShell>
  );
}

function Handover() {
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const { busy, run } = useRun();
  const me = snap.me.memberId;
  const open = snap.counters.filter((c) => c.shift);
  const own = open.find((c) => c.shift?.holderId === me);
  const supervise = snap.caps.supervise;
  const [counterId, setCounterId] = useState(own?.id ?? open[0]?.id ?? '');
  const [incoming, setIncoming] = useState('');
  const [counted, setCounted] = useState(0);
  const [kind, setKind] = useState<'normal' | 'provisional'>('normal');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  // D79 : entrant absent : un responsable confie la caisse à un autre gérant (motif obligatoire).
  const [reroute, setReroute] = useState<{
    id: string;
    outgoingId: string;
    incomingId: string;
  } | null>(null);
  const [rerouteTo, setRerouteTo] = useState('');
  const [rerouteReason, setRerouteReason] = useState('');
  // D74 : contrôle du stock transmis (compté à l'aveugle, endommagé, justification), rattaché à la relève.
  const [withStock, setWithStock] = useState(false);
  const [stock, setStock] = useState<
    Record<string, { qty: string; damaged: number; note: string }>
  >({});
  if (!snap.night) return <NoNight />;
  const counter = open.find((c) => c.id === counterId) ?? null;
  const holder = counter?.shift ?? null;
  const forced = holder !== null && holder.holderId !== me;
  const holders = new Set(open.map((c) => c.shift?.holderId));
  const candidates = snap.staff.filter(
    (s) => (s.role === 'manager' || s.role === 'head_manager') && !holders.has(s.memberId),
  );
  const lines = snap.lines.filter((l) => l.counterId === counterId);
  const toDeliver = lines.filter((l) => l.status === 'accepted' && l.reservedQty > 0).length;
  const pending = lines.filter((l) => l.status === 'pending').length;
  const tabs = new Set(
    lines
      .filter((l) => l.tabId && l.paidFg + l.creditedFg < l.qty * l.unitPriceFg)
      .map((l) => l.tabId),
  ).size;
  const transit = snap.transfers.filter(
    (t) => t.status === 'declared' && t.toShiftId === holder?.id,
  );
  const journal = snap.handovers ?? [];
  const toCount = snap.transfers.filter(
    (t) =>
      t.kind === 'shift_handover' && t.status === 'declared' && t.toShiftId === snap.myShift?.id,
  );
  const cs = snap.counterStock;
  const stockLoc = cs?.locations.find((l) => l.kind === 'fridge') ?? cs?.locations[0];
  const stockable = !forced && holder !== null && holder.id === snap.myShift?.id && !!stockLoc;
  const stockRows = stockable
    ? [
        ...new Map(
          snap.catalog
            .filter((c) => c.stockHere && c.stockHere.free + c.stockHere.reserved > 0)
            .map((c) => [c.productId, c] as const),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    : [];
  const stockReady = !withStock || stockRows.every((p) => (stock[p.productId]?.qty ?? '') !== '');
  const setLine = (id: string, v: Partial<{ qty: string; damaged: number; note: string }>) =>
    setStock((o) => ({ ...o, [id]: { qty: '', damaged: 0, note: '', ...o[id], ...v } }));
  const canSubmit =
    stockReady &&
    holder !== null &&
    incoming !== '' &&
    (!forced || reason.trim().length >= 3) &&
    (forced ? supervise : true);

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow="Journal de la soirée"
        title="Relève de gérant"
        sub="Le sortant compte la caisse ; l’entrant la recompte. Les deux comptages restent distincts."
      />
      {toCount.map((t) => (
        <Banner key={t.id} tone="pending" title="Caisse à recompter" icon="coins">
          {plainName(t.declaredByName)} vous remet le comptoir. Comptez à votre tour, sans voir son
          comptage : les deux montants s’affichent après les deux validations.{' '}
          <Button variant="ghost" icon="arrowRight" onClick={() => go('/comptoir?f=money')}>
            Compter maintenant
          </Button>
        </Banner>
      ))}
      {open.length === 0 ? (
        <EmptyState icon="register" title="Aucun comptoir ouvert">
          La relève concerne un comptoir dont la caisse est ouverte.
        </EmptyState>
      ) : (
        <>
          {(supervise || !own) && open.length > 1 && (
            <SelectField
              label="Comptoir"
              value={counterId}
              onChange={setCounterId}
              options={open.map((c) => ({
                value: c.id,
                label: `${c.name} · ${plainName(c.shift?.holderName ?? '')}`,
              }))}
            />
          )}
          <div className="nx-handover" data-handover>
            <div className="nx-handover__who" data-out>
              <span className="nx-handover__tag">Sortant</span>
              <strong>{plainName(holder?.holderName ?? '—')}</strong>
            </div>
            <Icon name="arrowRight" />
            <div className="nx-handover__who" data-in>
              <span className="nx-handover__tag">Entrant</span>
              <SelectField
                label="Gérant qui reprend"
                value={incoming}
                onChange={setIncoming}
                options={[
                  { value: '', label: candidates.length ? 'Choisir' : 'Aucun gérant disponible' },
                  ...candidates.map((s) => ({ value: s.memberId, label: plainName(s.name) })),
                ]}
              />
            </div>
          </div>
          <div className="nx-ops-split">
            <Card title={`Comptage · ${counter?.name ?? ''}`}>
              <div className="nx-stack">
                <TextField
                  label={`Comptage de ${plainName(holder?.holderName ?? 'sortant')} (FG)`}
                  inputMode="numeric"
                  value={amountText(counted)}
                  onValue={(v) => setCounted(digits(v))}
                  hint="Comptage à l’aveugle : l’attendu s’affiche après l’envoi, avec l’écart."
                />
                <p className="nx-subtle">
                  Comptage de l’entrant : il le saisit sur son téléphone en recevant la caisse. Un
                  écart entre les deux reste à examiner.
                </p>
                {!forced && (
                  <SelectField
                    label="Type de relève"
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'normal', label: 'Normale' },
                      { value: 'provisional', label: 'Provisoire (retour prévu)' },
                    ]}
                  />
                )}
                {forced && (
                  <>
                    <Banner tone="pending" title="Relève forcée" icon="alert">
                      {plainName(holder.holderName)} ne fait pas lui-même sa relève : le motif est
                      obligatoire et journalisé. L’argent compté reste en transit à son nom.
                    </Banner>
                    <TextField
                      label="Motif"
                      value={reason}
                      onValue={setReason}
                      maxLength={200}
                      placeholder="Ex. : parti malade sans relève"
                    />
                  </>
                )}
              </div>
            </Card>
            {stockable && (
              <Card title="Stock transmis">
                <div className="nx-stack" data-handover-stock>
                  <label className="nx-check">
                    <input
                      type="checkbox"
                      checked={withStock}
                      onChange={(e) => setWithStock(e.target.checked)}
                    />
                    Compter le stock du comptoir avec la relève
                  </label>
                  {withStock && (
                    <>
                      <p className="nx-subtle">
                        Comptez les bouteilles présentes, réservées comprises ; le théorique
                        s’affiche après l’envoi. Les unités endommagées sont mises à part.
                      </p>
                      <ul className="nx-list nx-hstock">
                        {stockRows.map((p) => {
                          const l = stock[p.productId];
                          return (
                            <li key={p.productId}>
                              <span>
                                <span className="nx-orow__title">{p.name}</span>
                                {p.stockHere?.reserved ? (
                                  <span className="nx-orow__sub" style={{ display: 'block' }}>
                                    dont {count(p.stockHere.reserved, 'réservée', 'réservées')}
                                  </span>
                                ) : null}
                              </span>
                              <TextField
                                label="Compté"
                                inputMode="numeric"
                                value={l?.qty ?? ''}
                                onValue={(v) => setLine(p.productId, { qty: v.replace(/\D/g, '') })}
                              />
                              <TextField
                                label="Endommagé"
                                inputMode="numeric"
                                value={l?.damaged ? String(l.damaged) : ''}
                                onValue={(v) => setLine(p.productId, { damaged: digits(v) })}
                              />
                              <TextField
                                label="Justification"
                                value={l?.note ?? ''}
                                maxLength={200}
                                onValue={(v) => setLine(p.productId, { note: v })}
                              />
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </div>
              </Card>
            )}
            <Card title="À transmettre">
              <ul className="nx-list" data-handover-open>
                <li>
                  <ListItem
                    icon={<Icon name="receipt" />}
                    title={count(
                      tabs,
                      'facture ouverte',
                      'factures ouvertes',
                      'Aucune facture ouverte',
                    )}
                    subtitle="Les factures restent à leurs serveurs"
                  />
                </li>
                <li>
                  <ListItem
                    icon={<Icon name="box" />}
                    title={count(
                      toDeliver,
                      'commande à remettre',
                      'commandes à remettre',
                      'Rien à remettre',
                    )}
                    subtitle={
                      pending ? `${count(pending, 'nouvelle', 'nouvelles')} à accepter` : ''
                    }
                  />
                </li>
                <li>
                  <ListItem
                    icon={<Icon name="refresh" />}
                    title={count(
                      transit.length,
                      'remise en transit',
                      'remises en transit',
                      'Aucune remise en transit',
                    )}
                    subtitle={transit.length ? 'À compter par l’entrant' : ''}
                  />
                </li>
              </ul>
            </Card>
          </div>
          <Banner
            tone="info"
            title="Les opérations passées restent attribuées à leur auteur."
            icon="info"
          >
            Ventes, remises et encaissements avant la relève restent au poste du sortant ; ses
            écarts restent identifiables.
          </Banner>
          <Button
            block
            size="lg"
            icon="check"
            disabled={!canSubmit}
            busy={busy}
            onClick={() => setConfirm(true)}
          >
            Confirmer la relève
          </Button>
        </>
      )}
      {journal.length > 0 && (
        <Card title="Relèves de la soirée">
          <ul className="nx-list" data-handover-journal>
            {journal.map((h) => {
              const name = snap.counters.find((c) => c.id === h.counterId)?.name ?? '';
              const gap = h.incomingCountFg === null ? null : h.incomingCountFg - h.outgoingCountFg;
              const initial = h.outgoingCountFg - h.expectedFg;
              return (
                <li key={h.id}>
                  <div className="nx-hjournal">
                    <div className="nx-hjournal__head">
                      <Icon name="userSwap" />
                      <strong>{name}</strong>
                      <span className="nx-subtle">{timeText(h.at)}</span>
                      {h.blind || gap === null ? (
                        <Badge tone="pending">En transit</Badge>
                      ) : gap === 0 && h.outgoingCountFg === h.expectedFg ? (
                        <Badge tone="confirmed">Écart 0 FG</Badge>
                      ) : (
                        <Badge tone="pending" icon="alert">
                          Écart {fgText(gap + h.outgoingCountFg - h.expectedFg)}
                        </Badge>
                      )}
                    </div>
                    <p>
                      {plainName(h.outgoingName)} → {plainName(h.incomingName)}
                      {h.kind === 'forced'
                        ? ` · forcée : ${h.reason ?? ''}`
                        : h.kind === 'provisional'
                          ? ' · provisoire'
                          : ''}
                    </p>
                    {h.absentNames.length > 0 && (
                      <p className="nx-subtle" data-handover-absent>
                        Entrant absent : {h.absentNames.map(plainName).join(', ')} · caisse confiée
                        à {plainName(h.incomingName)}
                      </p>
                    )}
                    {h.blind || gap === null ? (
                      <>
                        <p className="nx-subtle">
                          Comptages révélés après les deux validations : aucun montant n’est montré
                          à l’entrant avant son propre comptage.
                        </p>
                        {supervise && h.blind && h.incomingId !== me && (
                          <Button
                            variant="ghost"
                            icon="userSwap"
                            data-handover-reroute
                            onClick={() => {
                              setReroute({
                                id: h.id,
                                outgoingId: h.outgoingId,
                                incomingId: h.incomingId,
                              });
                              setRerouteTo('');
                              setRerouteReason('');
                            }}
                          >
                            Entrant absent : confier à un autre gérant
                          </Button>
                        )}
                      </>
                    ) : (
                      <dl className="nx-kv" data-handover-gaps>
                        <dt>Attendu</dt>
                        <dd className="nx-num">{fgText(h.expectedFg)}</dd>
                        <dt>Comptage sortant</dt>
                        <dd className="nx-num">{fgText(h.outgoingCountFg)}</dd>
                        <dt>Comptage entrant</dt>
                        <dd className="nx-num">{fgText(h.incomingCountFg ?? 0)}</dd>
                        <dt>Écart initial (sortant − attendu)</dt>
                        <dd className={`nx-num ${initial ? 'nx-amber' : 'nx-mint'}`}>
                          {fgText(initial)}
                        </dd>
                        <dt>Entre les deux comptages</dt>
                        <dd className={`nx-num ${gap ? 'nx-amber' : 'nx-mint'}`}>{fgText(gap)}</dd>
                        <dt>Écart global (entrant − attendu)</dt>
                        <dd className={`nx-num ${gap + initial ? 'nx-amber' : 'nx-mint'}`}>
                          {fgText(gap + initial)}
                        </dd>
                      </dl>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <ConfirmDialog
        open={reroute !== null}
        icon="userSwap"
        title="Entrant absent"
        confirmLabel="Confier la caisse"
        busy={busy}
        confirmDisabled={rerouteTo === '' || rerouteReason.trim().length < 3}
        onCancel={() => setReroute(null)}
        onConfirm={() => {
          if (!reroute) return;
          void run('Caisse confiée · le nouvel entrant recompte', () =>
            svc.capture('shift.handover_reroute', {
              rerouteId: uuidv7(),
              handoverId: reroute.id,
              incomingMemberId: rerouteTo,
              newShiftId: uuidv7(),
              cashCountId: uuidv7(),
              transferId: uuidv7(),
              reason: rerouteReason.trim(),
            }),
          ).then((ok) => {
            if (ok) setReroute(null);
          });
        }}
      >
        <div className="nx-stack">
          <p>
            L’argent compté par le sortant reste en transit à son nom. Le nouvel entrant le recompte
            à l’aveugle ; le poste inutilisé de l’absent est clos à zéro.
          </p>
          <SelectField
            label="Nouvel entrant"
            value={rerouteTo}
            onChange={setRerouteTo}
            options={[
              { value: '', label: 'Choisir' },
              ...candidates
                .filter(
                  (s) => s.memberId !== reroute?.outgoingId && s.memberId !== reroute?.incomingId,
                )
                .map((s) => ({ value: s.memberId, label: plainName(s.name) })),
            ]}
          />
          <TextField
            label="Motif"
            value={rerouteReason}
            onValue={setRerouteReason}
            maxLength={200}
            placeholder="Ex. : entrant absent, injoignable"
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm}
        icon="userSwap"
        title="Confirmer la relève"
        confirmLabel="Confirmer la relève"
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          if (!holder) return;
          const handoverId = uuidv7();
          void run('Relève envoyée · l’entrant recompte la caisse', async () => {
            if (withStock && stockLoc && stockRows.length)
              await svc.capture('stock.count', {
                countId: uuidv7(),
                locationId: stockLoc.id,
                kind: 'spot',
                handoverId,
                lines: stockRows.map((p) => {
                  const l = stock[p.productId];
                  return {
                    productId: p.productId,
                    countedQty: Number(l?.qty ?? '0'),
                    ...(l?.damaged ? { damagedQty: l.damaged } : {}),
                    ...(l?.note.trim() ? { note: l.note.trim() } : {}),
                  };
                }),
              });
            return svc.capture('shift.handover', {
              handoverId,
              fromShiftId: holder.id,
              toShiftId: uuidv7(),
              incomingMemberId: incoming,
              cashCountId: uuidv7(),
              countedCashFg: counted,
              transferId: uuidv7(),
              kind: forced ? 'forced' : kind,
              ...(forced ? { reason: reason.trim() } : {}),
            });
          }).then((ok) => {
            if (!ok) return;
            setConfirm(false);
            setWithStock(false);
            setStock({});
            setIncoming('');
            setCounted(0);
            setReason('');
          });
        }}
      >
        <p>
          {plainName(holder?.holderName ?? '')} remet {counter?.name ?? 'le comptoir'} à{' '}
          {plainName(candidates.find((c) => c.memberId === incoming)?.name ?? '')} avec{' '}
          {fgText(counted)} comptés. Son poste est clos ; l’entrant ouvre le sien et recompte.
        </p>
      </ConfirmDialog>
    </div>
  );
}

// ============================================================================ planche 10 : clôture provisoire
interface Variance {
  id: string;
  kind: 'cash' | 'stock';
  amount: number;
  unit: 'FG' | 'unités';
  label: string;
  responsibleId: string | null;
  responsibleName: string | null;
  status: 'to_review' | 'explained';
  explanation: string | null;
  recountHolderId: string | null;
  involved: string[];
  reviews: { action: string; note: string; by: string; at: string; recountFg: number | null }[];
  assigneeId: string | null;
  assigneeName: string | null;
  assignments: { to: string; by: string; at: string; note: string | null }[];
}
interface ClosingView {
  night: { id: string; label: string; businessDate: string; status: string } | null;
  counters: {
    id: string;
    name: string;
    holderName: string | null;
    holderId: string | null;
    shiftId: string | null;
    open: boolean;
    count: {
      expectedFg: number;
      countedFg: number;
      varianceFg: number;
      toReview: boolean;
      by: string;
      at: string;
    } | null;
  }[];
  controls: {
    linesOpen: number;
    transfersInTransit: number;
    stockInTransit: number;
    paymentsToConfirm: number;
    variances: number;
    variancesFg: number;
    lateCash: number;
    lateCashFg: number;
  };
  variances: Variance[];
  late: {
    shiftId: string | null;
    counterName: string;
    holderId: string;
    holderName: string;
    amountFg: number;
    toShiftId: string | null;
    toCounterName: string | null;
  }[];
  safeId: string | null;
  safeDeposits: {
    transferId: string;
    declaredBy: string;
    declaredByName: string;
    amountFg: number;
  }[];
  lines: { counterId: string; pending: number; accepted: number }[];
  orphanLines: { lineId: string; productName: string; counterName: string; qty: number }[];
  quarantine: {
    operationId: string;
    type: string;
    authorName: string | null;
    occurredAt: string;
    reasonCode: string;
    regularizable: boolean;
    possibleDuplicates: number;
  }[];
  unpaid: {
    tabId: string;
    number: number;
    customerLabel: string | null;
    holderName: string;
    dueFg: number;
    qualifiedFg: number;
    remainingFg: number;
    reason: string | null;
    creditAuthors: string[];
    recoveryNames: string[];
  }[];
  blockers: Record<string, number>;
  caps: {
    endService: boolean;
    closeProvisional: boolean;
    closeFinal: boolean;
    arbitrate: boolean;
    consolidate: boolean;
    collectSafe: boolean;
  };
}

const NIGHT_STATE: Record<string, string> = {
  operating: 'Service en cours',
  service_ended: 'Service terminé',
  closed_provisional: 'Clôture provisoire',
  closed_final: 'Clôture définitive',
};
const BLOCKER: Record<string, [string, string]> = {
  openShifts: ['caisse ouverte', 'caisses ouvertes'],
  transfersInTransit: ['remise d’argent en transit', 'remises d’argent en transit'],
  stockInTransit: ['envoi de stock à réceptionner', 'envois de stock à réceptionner'],
  paymentsToConfirm: ['paiement à confirmer', 'paiements à confirmer'],
  linesOpen: ['ligne en attente ou à remettre', 'lignes en attente ou à remettre'],
  quarantineOpen: ['envoi hors ligne en quarantaine', 'envois hors ligne en quarantaine'],
  unpaidTabs: ['facture non soldée à qualifier', 'factures non soldées à qualifier'],
  lateCash: ['caisse close avec espèces tardives', 'caisses closes avec espèces tardives'],
};
const REVIEW: Record<string, string> = {
  contest: 'Contestation',
  recount: 'Recomptage',
  arbitrate: 'Arbitrage',
};
const DECISIONS = [
  { value: 'counting_error', label: 'Erreur de comptage' },
  { value: 'accepted_loss', label: 'Perte acceptée par l’établissement' },
  { value: 'staff_follow_up', label: 'Suivi avec la personne (aucune retenue automatique)' },
] as const;
type Decision = (typeof DECISIONS)[number]['value'];
/**
 * États d'un écart, du plus avancé au moins avancé :
 * - arbitré : décision nommée, clos ;
 * - régularisé : recompté, la différence est inscrite au registre, l'arbitrage reste à faire ;
 * - contesté : contesté, sans recomptage ;
 * - constaté : aucun examen.
 */
const VARIANCE_STATE = {
  arbitrated: 'Arbitré',
  regularized: 'Recompté · à arbitrer',
  contested: 'Contesté',
  observed: 'Constaté · à examiner',
} as const;
const varianceState = (v: Variance): keyof typeof VARIANCE_STATE =>
  v.status === 'explained'
    ? 'arbitrated'
    : v.reviews.some((r) => r.action === 'recount')
      ? 'regularized'
      : v.reviews.some((r) => r.action === 'contest')
        ? 'contested'
        : 'observed';
const stateSummary = (vs: Variance[]) => {
  const open = vs.filter((v) => v.status === 'to_review').map(varianceState);
  const n = (k: keyof typeof VARIANCE_STATE) => open.filter((x) => x === k).length;
  return [
    n('observed') ? `${String(n('observed'))} constaté(s)` : '',
    n('contested') ? `${String(n('contested'))} contesté(s)` : '',
    n('regularized') ? `${String(n('regularized'))} recompté(s)` : '',
  ]
    .filter(Boolean)
    .join(', ');
};
/** « counting_error : motif » → « Erreur de comptage : motif ». */
const decisionText = (e: string) => {
  const d = DECISIONS.find((x) => e.startsWith(`${x.value} :`));
  return d ? `${d.label} : ${e.slice(d.value.length + 3)}` : e;
};
type Ask = 'end' | 'close' | 'final' | null;
type Review = { v: Variance; action: 'contest' | 'recount' | 'arbitrate' } | null;
/** Décision nommée et motivée : refus d'une ligne ou d'une quarantaine, régularisation (D76), impayé (D83). */
type Refusal = {
  kind: 'line' | 'observe' | 'quarantine' | 'regularize' | 'unpaid';
  id: string;
  label: string;
  duplicates?: number;
  /** D80 : quantité constatée remise. */
  qty?: number;
  /** D76 : transfert à régulariser avec son montant compté à la réception. */
  transfer?: boolean;
  amountFg?: number;
} | null;
const REFUSAL_UI = {
  line: ['Refuser', 'x', 'Journalisé avec votre nom ; aucun stock ni argent ne bouge.'],
  observe: [
    'Constater la remise',
    'check',
    'La boisson a réellement été servie : le stock sort du comptoir et le reste dû suit la facture (encaisser ou qualifier en impayé).',
  ],
  quarantine: ['Refuser', 'x', 'Journalisé avec votre nom ; aucun stock ni argent ne bouge.'],
  regularize: [
    'Régulariser',
    'check',
    'La saisie est appliquée à la soirée verrouillée ; le rapport définitif reste intact, un rapport complémentaire est produit.',
  ],
  unpaid: [
    'Qualifier en impayé',
    'alert',
    'Le reste dû devient un impayé à suivre au nom du serveur titulaire ; aucune retenue automatique.',
  ],
} as const;
const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });

export function ClosingScreen() {
  useGuard();
  return (
    <AppShell title="Clôture de soirée">
      <ViewBanner />
      <Closing />
    </AppShell>
  );
}

function Closing() {
  const s = useSession();
  const svc = useService();
  const { busy, run } = useRun();
  const [view, setView] = useState<ClosingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [counted, setCounted] = useState(0);
  const [ask, setAsk] = useState<Ask>(null);
  const [review, setReview] = useState<Review>(null);
  const [note, setNote] = useState('');
  const [recount, setRecount] = useState(0);
  const [decision, setDecision] = useState<Decision>('counting_error');
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [notDup, setNotDup] = useState(false);
  const [safeCount, setSafeCount] = useState<Record<string, number>>({});
  const [assign, setAssign] = useState<Variance | null>(null);
  const [recovery, setRecovery] = useState('');
  const [regCount, setRegCount] = useState(0);
  const [assignTo, setAssignTo] = useState('');
  const nightParam = useRoute().params.get('nuit');
  const load = () =>
    s
      .call<ClosingView>(nightParam ? `/club/closing?nightId=${nightParam}` : '/club/closing')
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [svc.snap, nightParam]);
  if (error && !view)
    return (
      <Banner tone="error" title="Lecture impossible">
        {error}
      </Banner>
    );
  if (!view)
    return (
      <div className="nx-stack">
        <Skeleton />
        <Skeleton />
      </div>
    );
  if (!view.night)
    return (
      <EmptyState icon="checkCircle" title="Aucune soirée à clôturer">
        La dernière soirée est verrouillée.
      </EmptyState>
    );
  const night = view.night;
  const me = svc.snap?.me.memberId;
  const current = view.counters.find((c) => c.id === sel) ?? view.counters[0] ?? null;
  const k = view.controls;
  const openCounters = view.counters.filter((c) => c.open);
  const pending = view.lines.reduce((a, l) => a + l.pending, 0);
  const quarantine = view.blockers['quarantineOpen'] ?? 0;
  const toQualify = view.unpaid.filter((u) => u.dueFg > 0);
  const toQualifyFg = toQualify.reduce((a, u) => a + u.dueFg, 0);
  // Chaque contrôle en défaut mène directement à l'écran où il se résout (D74).
  const checks: { ok: boolean; label: string; go?: [string, () => void] }[] = [
    {
      ok: k.linesOpen === 0,
      label:
        k.linesOpen === 0
          ? 'Commandes traitées'
          : `${count(k.linesOpen, 'ligne', 'lignes')} encore en attente ou à remettre`,
      go: view.orphanLines.length
        ? ['Décider', () => jump('closing-orphans')]
        : [
            pending ? 'Décider' : 'Remettre',
            () => go(pending ? '/comptoir?f=new' : '/comptoir?f=deliver'),
          ],
    },
    {
      ok: k.transfersInTransit === 0,
      label:
        k.transfersInTransit === 0
          ? 'Remises d’argent comptées'
          : `${count(k.transfersInTransit, 'remise', 'remises')} d’argent en transit`,
      go: ['Compter', () => go('/comptoir?f=money')],
    },
    {
      ok: k.paymentsToConfirm === 0,
      label:
        k.paymentsToConfirm === 0
          ? 'Paiements confirmés'
          : `${count(k.paymentsToConfirm, 'paiement', 'paiements')} à confirmer`,
      go: ['Confirmer', () => go('/comptoir?f=money')],
    },
    {
      ok: k.stockInTransit === 0,
      label:
        k.stockInTransit === 0
          ? 'Aucun stock en transit'
          : `${count(k.stockInTransit, 'envoi', 'envois')} de stock à réceptionner`,
      go: ['Réceptionner', () => go('/comptoir/stock')],
    },
    {
      ok: openCounters.length === 0,
      label:
        openCounters.length === 0
          ? 'Toutes les caisses comptées'
          : count(openCounters.length, 'caisse ouverte', 'caisses ouvertes'),
      go: [
        'Voir',
        () => {
          setSel(openCounters[0]?.id ?? null);
          jump('closing-cash');
        },
      ],
    },
    {
      ok: k.variances === 0,
      label:
        k.variances === 0
          ? view.variances.length
            ? `${count(view.variances.length, 'écart arbitré', 'écarts arbitrés')} · aucun à examiner`
            : 'Aucun écart à examiner'
          : `${count(k.variances, 'écart', 'écarts')} à examiner (${stateSummary(view.variances)})`,
      go: ['Examiner', () => jump('closing-variances')],
    },
    {
      ok: k.lateCash === 0,
      label:
        k.lateCash === 0
          ? 'Aucune saisie tardive après comptage'
          : `${fgText(k.lateCashFg)} arrivés après comptage (${count(k.lateCash, 'caisse close', 'caisses closes')})`,
      go: ['Remettre', () => jump('closing-late')],
    },
    {
      ok: quarantine === 0,
      label:
        quarantine === 0
          ? 'Aucun envoi hors ligne en quarantaine'
          : `${count(quarantine, 'envoi hors ligne', 'envois hors ligne')} en quarantaine`,
      go: ['Traiter', () => jump('closing-quarantine')],
    },
    {
      ok: toQualify.length === 0,
      label:
        toQualify.length === 0
          ? view.unpaid.length
            ? `${count(view.unpaid.length, 'impayé qualifié', 'impayés qualifiés')} · à suivre`
            : 'Toutes les factures soldées'
          : `${fgText(toQualifyFg)} restant dû sur ${count(toQualify.length, 'facture', 'factures')}`,
      go: ['Traiter', () => jump('closing-unpaid')],
    },
  ];
  const own = current && current.open && current.holderId === me;
  // D75 : le traitement d'un écart revient à une personne qui peut arbitrer.
  const arbiters = (svc.snap?.staff ?? []).filter((m) =>
    ['owner', 'partner', 'head_manager'].includes(m.role),
  );
  const blockers = Object.entries(view.blockers).filter(([, v]) => v > 0);
  const sendRefusal = () => {
    if (!refusal) return;
    const why = note.trim();
    const k = refusal.kind;
    void run(k === 'line' ? 'Refus envoyé' : 'Traitement envoyé', () =>
      k === 'line'
        ? svc.capture('line.decide', {
            decisions: [{ lineId: refusal.id, accept: false, reason: why }],
          })
        : k === 'observe'
          ? svc.capture('line.serve', {
              items: [
                {
                  lineId: refusal.id,
                  acceptQty: refusal.qty ?? 1,
                  deliverQty: refusal.qty ?? 1,
                  deliveryId: uuidv7(),
                  observedReason: why,
                },
              ],
            })
          : k === 'unpaid'
            ? svc.capture('tab.unpaid', {
                caseId: uuidv7(),
                tabId: refusal.id,
                reason: why,
                ...(recovery ? { recoveryMemberId: recovery } : {}),
              })
            : svc.capture('quarantine.resolve', {
                operationId: refusal.id,
                resolution: k === 'regularize' ? 'applied_as_exception' : 'rejected_with_reason',
                note: why,
                ...(k === 'regularize' && refusal.duplicates ? { notDuplicate: true } : {}),
                ...(k === 'regularize' && refusal.transfer ? { amountReceivedFg: regCount } : {}),
              }),
    ).then((ok) => {
      if (ok) setRefusal(null);
      void load();
    });
  };
  const sendReview = () => {
    if (!review) return;
    const { v, action } = review;
    void run(`${REVIEW[action] ?? 'Examen'} envoyé`, () =>
      svc.capture('variance.review', {
        reviewId: uuidv7(),
        kind: v.kind,
        varianceId: v.id,
        action,
        note: note.trim(),
        ...(action === 'recount' ? { recountFg: recount } : {}),
        ...(action === 'arbitrate' ? { decision } : {}),
      }),
    ).then((ok) => {
      if (ok) setReview(null);
      void load();
    });
  };

  return (
    <div className="nx-stack nx-stack--lg">
      <PageHead
        eyebrow={`${night.label} · ${NIGHT_STATE[night.status] ?? night.status}`}
        title="Clôture de soirée"
        sub="Fin du service, comptage de chaque caisse, clôture provisoire, examen des écarts, puis clôture définitive."
      />
      <div className="nx-ops-split">
        <Card title="Comptoirs">
          <div className="nx-stack">
            <ul className="nx-list" data-closing-counters>
              {view.counters.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="nx-orow nx-orow--icon"
                    aria-current={c.id === current?.id ? 'true' : undefined}
                    onClick={() => {
                      setSel(c.id);
                      setCounted(0);
                    }}
                  >
                    <Icon name="register" />
                    <span>
                      <span className="nx-orow__title">{c.name}</span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        {plainName(c.holderName ?? 'Aucun poste')}
                      </span>
                    </span>
                    <span className="nx-orow__end">
                      {c.open ? (
                        <Badge tone="violet">Caisse ouverte</Badge>
                      ) : c.count?.toReview ? (
                        <Badge tone="pending" icon="alert">
                          À examiner
                        </Badge>
                      ) : c.shiftId ? (
                        <Badge tone="confirmed">Clôturé</Badge>
                      ) : (
                        <Badge tone="neutral">Fermé</Badge>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <h3 className="nx-h3">Contrôles</h3>
            <ul className="nx-checks" data-closing-checks>
              {checks.map((c) => (
                <li key={c.label} data-ok={c.ok || undefined}>
                  <Icon name={c.ok ? 'checkCircle' : 'alertCircle'} />
                  <span className="nx-checks__label">{c.label}</span>
                  {!c.ok && c.go && (
                    <Button variant="secondary" iconEnd="chevronRight" onClick={c.go[1]}>
                      {c.go[0]}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Card>
        {current && (
          <Card title={`${current.name} · Espèces`}>
            <div className="nx-stack" id="closing-cash">
              {current.count ? (
                <dl className="nx-kv nx-kv--big" data-closing-cash>
                  <dt>Attendu</dt>
                  <dd className="nx-num">{fgText(current.count.expectedFg)}</dd>
                  <dt>Compté</dt>
                  <dd className="nx-num">{fgText(current.count.countedFg)}</dd>
                  <dt>Écart</dt>
                  <dd className={`nx-num ${current.count.varianceFg ? 'nx-amber' : 'nx-mint'}`}>
                    {fgText(current.count.varianceFg)}
                  </dd>
                </dl>
              ) : (
                <p className="nx-subtle">
                  {current.open
                    ? `Caisse tenue par ${plainName(current.holderName ?? '')} : elle compte et clôture depuis son poste.`
                    : 'Aucun comptage pour ce comptoir.'}
                </p>
              )}
              {current.count && (
                <p className="nx-subtle">
                  Compté par {plainName(current.count.by)} à {timeText(current.count.at)}. L’écart
                  reste au nom du titulaire, à examiner ; il n’est jamais effacé.
                </p>
              )}
              {own && current.shiftId && (
                <>
                  <TextField
                    label="Espèces comptées dans ma caisse (FG)"
                    inputMode="numeric"
                    value={amountText(counted)}
                    onValue={(v) => setCounted(digits(v))}
                    hint="Comptage à l’aveugle : l’attendu s’affiche après l’envoi."
                  />
                  <Button
                    block
                    icon="register"
                    busy={busy}
                    onClick={() =>
                      void run('Comptage envoyé', () =>
                        svc.capture('shift.close', {
                          shiftId: current.shiftId ?? '',
                          cashCountId: uuidv7(),
                          countedCashFg: counted,
                        }),
                      ).then(() => load())
                    }
                  >
                    Compter et clôturer ma caisse
                  </Button>
                </>
              )}
              {view.caps.endService && (
                <Button block size="lg" icon="clock" busy={busy} onClick={() => setAsk('end')}>
                  Terminer le service
                </Button>
              )}
              {view.caps.closeProvisional && (
                <Button block size="lg" icon="check" busy={busy} onClick={() => setAsk('close')}>
                  {night.status === 'closed_provisional'
                    ? 'Nouvelle version provisoire'
                    : 'Clôture provisoire'}
                </Button>
              )}
              {view.caps.closeFinal && (
                <Button block size="lg" icon="lock" busy={busy} onClick={() => setAsk('final')}>
                  Clôture définitive
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>
      <Card title="Écarts à examiner">
        <div className="nx-stack" id="closing-variances" data-closing-variances>
          {view.variances.length === 0 && (
            <p className="nx-subtle">Aucun écart sur cette soirée.</p>
          )}
          {view.variances.map((v) => {
            const mine = me !== undefined && v.involved.includes(me);
            const open = v.status === 'to_review';
            return (
              <div key={v.id} className="nx-variance" data-variance={v.id}>
                <div className="nx-variance__head">
                  <span>
                    <span className="nx-orow__title">{v.label}</span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      {v.responsibleName
                        ? `Au nom de ${plainName(v.responsibleName)}`
                        : 'Sans titulaire'}
                    </span>
                  </span>
                  <span className={`nx-num ${v.amount ? 'nx-amber' : 'nx-mint'}`}>
                    {v.unit === 'FG'
                      ? fgText(v.amount)
                      : `${v.amount < 0 ? '−' : '+'}${count(Math.abs(v.amount), 'unité', 'unités')}`}
                  </span>
                  <Badge
                    tone={open ? 'pending' : 'confirmed'}
                    icon={open ? 'alert' : 'checkCircle'}
                  >
                    {VARIANCE_STATE[varianceState(v)]}
                  </Badge>
                </div>
                {v.explanation && <p className="nx-subtle">{decisionText(v.explanation)}</p>}
                {open && v.assigneeName && (
                  <p className="nx-subtle" data-assignee>
                    Traitement confié à {plainName(v.assigneeName)}
                    {v.assigneeId === me ? ' (vous)' : ''}
                  </p>
                )}
                {v.assignments.length > 1 && (
                  <ul className="nx-hjournal">
                    {v.assignments.map((a) => (
                      <li key={`${a.to}-${a.at}`}>
                        <strong>Confié</strong> à {plainName(a.to)} par {plainName(a.by)} ·{' '}
                        {timeText(a.at)}
                        {a.note ? ` — ${a.note}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                {v.reviews.length > 0 && (
                  <ul className="nx-hjournal">
                    {v.reviews.map((r) => (
                      <li key={`${r.action}-${r.at}`}>
                        <strong>{REVIEW[r.action] ?? r.action}</strong> · {plainName(r.by)} ·{' '}
                        {timeText(r.at)}
                        {r.recountFg !== null ? ` · ${fgText(r.recountFg)}` : ''} — {r.note}
                      </li>
                    ))}
                  </ul>
                )}
                {open && (
                  <div className="nx-row nx-row--wrap">
                    {(mine || view.caps.arbitrate) && (
                      <Button
                        variant="secondary"
                        icon="alertCircle"
                        onClick={() => {
                          setNote('');
                          setReview({ v, action: 'contest' });
                        }}
                      >
                        Contester
                      </Button>
                    )}
                    {v.kind === 'cash' && v.recountHolderId === me && (
                      <Button
                        variant="secondary"
                        icon="coins"
                        onClick={() => {
                          setNote('');
                          setRecount(0);
                          setReview({ v, action: 'recount' });
                        }}
                      >
                        Recompter
                      </Button>
                    )}
                    {view.caps.arbitrate && arbiters.length > 0 && (
                      <Button
                        variant="secondary"
                        icon="userSwap"
                        onClick={() => {
                          setNote('');
                          setAssignTo(arbiters[0]?.memberId ?? '');
                          setAssign(v);
                        }}
                      >
                        Confier le traitement
                      </Button>
                    )}
                    {view.caps.arbitrate && v.responsibleId !== me && (
                      <Button
                        icon="check"
                        onClick={() => {
                          setNote('');
                          setReview({ v, action: 'arbitrate' });
                        }}
                      >
                        Arbitrer
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
      {(view.orphanLines.length > 0 || view.quarantine.length > 0) && (
        <Card title="Saisies arrivées après fermeture">
          <div className="nx-stack">
            {view.orphanLines.length > 0 && (
              <ul className="nx-list" id="closing-orphans" data-closing-orphans>
                {view.orphanLines.map((l) => (
                  <li key={l.lineId} className="nx-variance">
                    <div className="nx-variance__head">
                      <span>
                        <span className="nx-orow__title">
                          {l.qty} × {l.productName}
                        </span>
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          {l.counterName} · caisse close, plus personne ne la tient
                        </span>
                      </span>
                      {view.caps.consolidate && (
                        <Button
                          variant="secondary"
                          icon="x"
                          onClick={() => {
                            setNote('');
                            setRefusal({
                              kind: 'line',
                              id: l.lineId,
                              label: `${l.qty} × ${l.productName}`,
                            });
                          }}
                        >
                          Refuser avec motif
                        </Button>
                      )}
                      {view.caps.consolidate && (
                        <Button
                          variant="ghost"
                          icon="check"
                          data-orphan-observe
                          onClick={() => {
                            setNote('');
                            setRefusal({
                              kind: 'observe',
                              id: l.lineId,
                              label: `${l.qty} × ${l.productName}`,
                              qty: l.qty,
                            });
                          }}
                        >
                          Constater la remise
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {view.quarantine.length > 0 && (
              <ul className="nx-list" id="closing-quarantine" data-closing-quarantine>
                {view.quarantine.map((q) => (
                  <li key={q.operationId} className="nx-variance">
                    <div className="nx-variance__head">
                      <span>
                        <span className="nx-orow__title">{OP_TITLE[q.type] ?? q.type}</span>
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          {plainName(q.authorName ?? '—')} · saisie à {timeText(q.occurredAt)} ·
                          reçue après la fermeture
                        </span>
                      </span>
                      <Badge tone="pending" icon="alert">
                        {q.possibleDuplicates > 0 ? 'Doublon possible' : 'Quarantaine'}
                      </Badge>
                      {view.caps.consolidate && q.regularizable && (
                        <Button
                          variant="secondary"
                          icon="check"
                          onClick={() => {
                            setNote('');
                            setNotDup(false);
                            setRefusal({
                              kind: 'regularize',
                              id: q.operationId,
                              label: OP_TITLE[q.type] ?? q.type,
                              duplicates: q.possibleDuplicates,
                              transfer: q.type === 'money.transfer.declare',
                            });
                            setRegCount(0);
                          }}
                        >
                          Régulariser
                        </Button>
                      )}
                      {view.caps.consolidate && (
                        <Button
                          variant="secondary"
                          icon="x"
                          onClick={() => {
                            setNote('');
                            setRefusal({
                              kind: 'quarantine',
                              id: q.operationId,
                              label: OP_TITLE[q.type] ?? q.type,
                            });
                          }}
                        >
                          Refuser avec motif
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="nx-subtle">
              Rien n’est supprimé : la saisie reste au journal avec son auteur, le refus est nommé
              et motivé.
            </p>
          </div>
        </Card>
      )}
      {view.unpaid.length > 0 && night.status !== 'operating' && (
        <Card title="Factures non soldées">
          <div className="nx-stack">
            <ul className="nx-list" id="closing-unpaid" data-closing-unpaid>
              {view.unpaid.map((u) => (
                <li key={u.tabId} className="nx-variance">
                  <div className="nx-variance__head">
                    <span>
                      <span className="nx-orow__title">
                        Facture n°{u.number}
                        {u.customerLabel ? ` · ${u.customerLabel}` : ''}
                      </span>
                      <span className="nx-orow__sub" style={{ display: 'block' }}>
                        {plainName(u.holderName)} · titulaire
                        {u.dueFg > 0 ? ` · reste dû ${fgText(u.dueFg)}` : ''}
                        {u.qualifiedFg > 0 ? ` · impayé qualifié ${fgText(u.qualifiedFg)}` : ''}
                      </span>
                      {u.reason && (
                        <span className="nx-orow__sub" style={{ display: 'block' }}>
                          Motif : {u.reason}
                        </span>
                      )}
                      {u.qualifiedFg > 0 && (
                        <span
                          className="nx-orow__sub"
                          style={{ display: 'block' }}
                          data-unpaid-roles
                        >
                          Commandes prises par{' '}
                          {u.creditAuthors.map((x) => plainName(x)).join(', ') || '—'} ·
                          recouvrement :{' '}
                          {u.recoveryNames.map((x) => plainName(x)).join(', ') || '—'} · aucune
                          dette personnelle
                        </span>
                      )}
                    </span>
                    <Badge
                      tone={u.dueFg > 0 ? 'pending' : u.remainingFg > 0 ? 'violet' : 'confirmed'}
                      icon={u.dueFg > 0 ? 'alert' : 'check'}
                    >
                      {u.dueFg > 0
                        ? 'À encaisser ou qualifier'
                        : u.remainingFg > 0
                          ? 'Impayé à suivre'
                          : 'Impayé recouvré'}
                    </Badge>
                    {u.dueFg > 0 && (
                      <Button
                        variant="secondary"
                        icon="receipt"
                        onClick={() => go(`/facture?id=${u.tabId}`)}
                      >
                        Encaisser
                      </Button>
                    )}
                    {u.dueFg > 0 && view.caps.consolidate && (
                      <Button
                        variant="secondary"
                        icon="alert"
                        onClick={() => {
                          setNote('');
                          setRefusal({
                            kind: 'unpaid',
                            id: u.tabId,
                            label: `Facture n°${String(u.number)} · ${fgText(u.dueFg)}`,
                            amountFg: u.dueFg,
                          });
                        }}
                      >
                        Qualifier en impayé
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="nx-subtle">
              La clôture définitive attend que chaque reste dû soit encaissé ou qualifié. Un impayé
              reste au registre, au nom du serveur titulaire, sans retenue automatique.
            </p>
          </div>
        </Card>
      )}
      {(view.late.length > 0 || view.safeDeposits.length > 0) && (
        <Card title="Argent arrivé après comptage">
          <div className="nx-stack" id="closing-late" data-closing-late>
            {view.late.map((l) => (
              <div key={l.shiftId ?? l.holderId} className="nx-variance">
                <div className="nx-variance__head">
                  <span>
                    <span className="nx-orow__title">{l.counterName}</span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      {l.shiftId
                        ? `Tiroir clos de ${plainName(l.holderName)}`
                        : `Détenu par ${plainName(l.holderName)} après la clôture définitive`}
                    </span>
                  </span>
                  <span className="nx-num nx-amber">{fgText(l.amountFg)}</span>
                </div>
                {l.holderId === me && view.safeId && (
                  <Button
                    block
                    variant="secondary"
                    icon="lock"
                    busy={busy}
                    onClick={() =>
                      void run('Dépôt au coffre déclaré', () =>
                        svc.capture('money.transfer.declare', {
                          transferId: uuidv7(),
                          kind: 'safe_deposit',
                          nightId: night.id,
                          ...(l.shiftId ? { fromShiftId: l.shiftId } : {}),
                          toMoneyAccountId: view.safeId ?? '',
                          amountFg: l.amountFg,
                        }),
                      ).then(() => load())
                    }
                  >
                    Déposer au coffre
                  </Button>
                )}
                {l.holderId === me && l.toShiftId ? (
                  <Button
                    block
                    icon="send"
                    busy={busy}
                    onClick={() =>
                      void run('Remise déclarée', () =>
                        svc.capture('money.transfer.declare', {
                          transferId: uuidv7(),
                          kind: 'cash_handover',
                          nightId: night.id,
                          fromShiftId: l.shiftId ?? '',
                          toShiftId: l.toShiftId ?? '',
                          amountFg: l.amountFg,
                        }),
                      ).then(() => load())
                    }
                  >
                    Remettre à {l.toCounterName ?? 'la caisse ouverte'}
                  </Button>
                ) : (
                  <p className="nx-subtle">
                    {l.toShiftId
                      ? `${plainName(l.holderName)} remet cet argent à ${l.toCounterName ?? 'la caisse ouverte'} ; il reste à son nom d’ici là.`
                      : `Aucune caisse ouverte : ${plainName(l.holderName)} le dépose au coffre, compté par le gérant principal.`}
                  </p>
                )}
              </div>
            ))}
            {view.safeDeposits.map((d) => (
              <div key={d.transferId} className="nx-variance" data-safe-deposit>
                <div className="nx-variance__head">
                  <span>
                    <span className="nx-orow__title">Dépôt au coffre</span>
                    <span className="nx-orow__sub" style={{ display: 'block' }}>
                      Déclaré par {plainName(d.declaredByName)} · en transit à son nom
                    </span>
                  </span>
                  <span className="nx-num nx-amber">{fgText(d.amountFg)}</span>
                </div>
                {view.caps.collectSafe && d.declaredBy !== me && (
                  <div className="nx-stack nx-stack--sm">
                    <TextField
                      label="Montant compté (FG)"
                      inputMode="numeric"
                      value={amountText(safeCount[d.transferId] ?? 0)}
                      onValue={(v) => setSafeCount({ ...safeCount, [d.transferId]: digits(v) })}
                      hint="Compté à l’aveugle ; un écart est inscrit à examiner, jamais corrigé en silence."
                    />
                    <Button
                      block
                      icon="check"
                      busy={busy}
                      onClick={() =>
                        void run('Réception confirmée', () =>
                          svc.capture('money.transfer.confirm', {
                            transferId: d.transferId,
                            amountReceivedFg: safeCount[d.transferId] ?? 0,
                          }),
                        ).then(() => load())
                      }
                    >
                      Confirmer la réception au coffre
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
      <ConfirmDialog
        open={ask !== null}
        icon={ask === 'end' ? 'clock' : ask === 'final' ? 'lock' : 'check'}
        title={
          ask === 'end'
            ? 'Terminer le service'
            : ask === 'final'
              ? 'Clôture définitive'
              : 'Clôture provisoire'
        }
        confirmLabel={
          ask === 'end'
            ? 'Terminer le service'
            : ask === 'final'
              ? 'Verrouiller la soirée'
              : 'Clôturer provisoirement'
        }
        confirmDisabled={ask === 'final' && blockers.length > 0}
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={() => {
          const type =
            ask === 'end'
              ? 'night.end_service'
              : ask === 'final'
                ? 'night.close_final'
                : 'night.close_provisional';
          const label =
            ask === 'end'
              ? 'Fin du service envoyée'
              : ask === 'final'
                ? 'Clôture définitive envoyée'
                : 'Clôture provisoire envoyée';
          void run(label, () => svc.capture(type, { nightId: night.id })).then((ok) => {
            if (ok) setAsk(null);
            void load();
          });
        }}
      >
        {ask === 'end' ? (
          <p>
            Plus aucune nouvelle commande sur cette soirée. Les saisies faites hors ligne avant
            cette heure restent rattachées à la soirée à leur arrivée.
          </p>
        ) : ask === 'final' ? (
          blockers.length ? (
            <div className="nx-stack">
              <p>La soirée ne peut pas être verrouillée tant que ces points restent ouverts :</p>
              <ul className="nx-checks">
                {blockers.map(([key, v]) => (
                  <li key={key}>
                    <Icon name="alertCircle" />
                    {count(v, BLOCKER[key]?.[0] ?? key, BLOCKER[key]?.[1] ?? key)}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p>
              La soirée est verrouillée et le rapport définitif figé. Une saisie hors ligne arrivée
              ensuite est mise en quarantaine, jamais perdue. Les écarts non arbitrés (
              {view.variances.filter((v) => v.status === 'to_review').length}) restent visibles.
            </p>
          )
        ) : (
          <p>
            Le rapport provisoire est figé dans une version. Les exceptions ouvertes (
            {checks.filter((c) => !c.ok).length}) restent visibles et traçables.
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={refusal !== null}
        icon={REFUSAL_UI[refusal?.kind ?? 'line'][1]}
        title={`${REFUSAL_UI[refusal?.kind ?? 'line'][0]} · ${refusal?.label ?? ''}`}
        confirmLabel={REFUSAL_UI[refusal?.kind ?? 'line'][0]}
        confirmDisabled={
          note.trim().length < 3 ||
          (refusal?.kind === 'regularize' && !!refusal.duplicates && !notDup)
        }
        busy={busy}
        onCancel={() => setRefusal(null)}
        onConfirm={sendRefusal}
      >
        <div className="nx-stack">
          {refusal?.kind === 'unpaid' && (
            <SelectField
              label="Responsable du recouvrement"
              value={recovery}
              onChange={setRecovery}
              options={[
                { value: '', label: 'Moi-même' },
                ...(svc.snap?.staff ?? [])
                  .filter((m) => m.memberId !== me)
                  .map((m) => ({ value: m.memberId, label: plainName(m.name) })),
              ]}
            />
          )}
          {refusal?.kind === 'regularize' && !!refusal.duplicates && (
            <Banner tone="pending" title="Doublon possible">
              {count(refusal.duplicates, 'saisie déjà appliquée', 'saisies déjà appliquées')} du
              même auteur, au même contenu. Vérifiez avant de régulariser.
            </Banner>
          )}
          {refusal?.kind === 'regularize' && refusal.transfer && (
            <TextField
              label="Montant compté à la réception (FG)"
              inputMode="numeric"
              value={amountText(regCount)}
              onValue={(v) => setRegCount(digits(v))}
              hint="Comptez à l’aveugle ; un écart avec le montant déclaré reste à examiner."
            />
          )}
          <TextField
            label="Motif"
            value={note}
            onValue={setNote}
            hint={REFUSAL_UI[refusal?.kind ?? 'line'][2]}
          />
          {refusal?.kind === 'regularize' && !!refusal.duplicates && (
            <Checkbox
              checked={notDup}
              onChange={setNotDup}
              label="J’ai vérifié : ce n’est pas un doublon"
            />
          )}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={assign !== null}
        icon="userSwap"
        title={`Confier le traitement · ${assign?.label ?? ''}`}
        confirmLabel="Confier"
        confirmDisabled={!assignTo}
        busy={busy}
        onCancel={() => setAssign(null)}
        onConfirm={() => {
          if (!assign) return;
          void run('Traitement confié', () =>
            svc.capture('variance.assign', {
              assignmentId: uuidv7(),
              kind: assign.kind,
              varianceId: assign.id,
              memberId: assignTo,
              ...(note.trim().length >= 3 ? { note: note.trim() } : {}),
            }),
          ).then((ok) => {
            if (ok) setAssign(null);
            void load();
          });
        }}
      >
        <div className="nx-stack">
          <SelectField
            label="Responsable du traitement"
            value={assignTo}
            onChange={setAssignTo}
            options={arbiters.map((m) => ({ value: m.memberId, label: plainName(m.name) }))}
          />
          <TextField
            label="Note (facultative)"
            value={note}
            onValue={setNote}
            hint="L’historique garde chaque affectation ; aucune retenue automatique."
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={review !== null}
        icon={review?.action === 'arbitrate' ? 'check' : 'alertCircle'}
        title={`${REVIEW[review?.action ?? ''] ?? ''} · ${review?.v.label ?? ''}`}
        confirmLabel={review?.action === 'arbitrate' ? 'Arbitrer' : 'Envoyer'}
        confirmDisabled={note.trim().length < 3}
        busy={busy}
        onCancel={() => setReview(null)}
        onConfirm={sendReview}
      >
        <div className="nx-stack">
          {review?.action === 'recount' && (
            <TextField
              label="Espèces recomptées (FG)"
              inputMode="numeric"
              value={amountText(recount)}
              onValue={(v) => setRecount(digits(v))}
              hint="La différence avec le dernier comptage est inscrite au registre ; rien n’est effacé."
            />
          )}
          {review?.action === 'arbitrate' && (
            <SelectField
              label="Décision"
              value={decision}
              onChange={setDecision}
              options={DECISIONS}
            />
          )}
          <TextField
            label="Motif"
            value={note}
            onValue={setNote}
            hint="Journalisé avec votre nom. Aucune dette personnelle n’est créée automatiquement."
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
