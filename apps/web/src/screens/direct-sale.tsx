// Vente directe (Indigo-03) : client debout, sans table. Grille de produits avec recherche, favoris et
// disponibilité ; panier permanent (colonne au grand écran, barre fixe sur téléphone) ; moyen de paiement,
// montant reçu et monnaie à rendre ; « Encaisser et remettre » = UNE opération (vente, sortie de stock,
// encaissement). Le serveur central refait tous les contrôles (prix, stock, caisse) et fait foi.
import { changeDue, fg } from '@noctis/domain';
import { displayPrice, type CatalogItem, type ServiceSnapshot } from '@noctis/sync/service';
import {
  Button,
  Chips,
  EmptyState,
  Icon,
  Segmented,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useRef, useState, type CSSProperties } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { go } from '../lib/router.tsx';
import { fgText, useService } from '../lib/service.tsx';
import { CounterFavoritesEditor, categoriesOf, FAV, itemsOf, useFavorites } from './favorites.tsx';
import { NoNight, PageHead } from './service-ui.tsx';

const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');
const amountText = (v: number) => (v ? new Intl.NumberFormat('fr-FR').format(v) : '');
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
/** Vignette typographique (initiales, teinte par catégorie) : aucune image de marque inventée. */
function ProductTile({ item }: { item: CatalogItem }) {
  const initials = item.name
    .split(/\s+/)
    .filter((w) => /^[A-Za-zÀ-ÿ]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  let h = 0;
  for (const c of item.category) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className="nx-ptile" style={{ '--nx-hue': String(h) } as CSSProperties} aria-hidden>
      {initials}
    </span>
  );
}
/** Montants reçus usuels : l'exact, puis les coupures rondes supérieures (billets guinéens). */
function quickAmounts(total: number): number[] {
  const out = new Set<number>([total]);
  for (const step of [5_000, 10_000, 20_000, 50_000, 100_000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 4);
}

export function DirectSale() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [cart, setCart] = useState<Record<string, number>>({});
  const [given, setGiven] = useState(0);
  const [method, setMethod] = useState<'cash' | 'mobile_money'>('cash');
  const [query, setQuery] = useState('');
  const [catPick, setCategory] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const favs = useFavorites();
  if (!snap.night) return <NoNight />;
  if (!snap.myShift)
    return (
      <EmptyState icon="register" title="Caisse non ouverte">
        La vente directe passe par votre caisse.
      </EmptyState>
    );
  const night = snap.night;
  const shift = snap.myShift;
  const counterName = snap.counters.find((c) => c.id === shift.counterId)?.name ?? 'Comptoir';
  const items = snap.catalog;
  const { favIds, freqIds, counterFavs } = favs.lists(shift.counterId);
  const categories = categoriesOf(items, favIds, freqIds);
  const category = catPick && categories.includes(catPick) ? catPick : favIds.length ? FAV : 'Tout';
  const q = norm(query.trim());
  const shown = q
    ? items.filter((i) => norm(`${i.name} ${i.category}`).includes(q))
    : itemsOf(items, category, favIds, freqIds);
  const free = (it: CatalogItem) => it.freeByCounter[shift.counterId] ?? it.freeUnits;
  const price = (it: CatalogItem) => displayPrice(it, null) ?? 0;
  const picked = Object.entries(cart).filter(([, n]) => n > 0);
  const lines = picked.flatMap(([fid, n]) => {
    const it = items.find((i) => i.formatId === fid);
    return it ? [{ it, n }] : [];
  });
  const count = lines.reduce((a, l) => a + l.n, 0);
  const total = lines.reduce((a, l) => a + price(l.it) * l.n, 0);
  const change =
    method === 'cash' && given >= total && given > 0 ? changeDue(fg(total), fg(given)) : null;
  const short = method === 'cash' && given > 0 && given < total;
  const set = (fid: string, n: number) => setCart((c) => ({ ...c, [fid]: n }));

  async function sell() {
    if (lock.current || lines.length === 0 || short) return;
    lock.current = true;
    setBusy(true);
    try {
      await svc.capture('sale.direct', {
        orderId: uuidv7(),
        nightId: night.id,
        counterId: shift.counterId,
        paymentId: uuidv7(),
        method,
        lines: lines.map((l) => ({ lineId: uuidv7(), saleFormatId: l.it.formatId, qty: l.n })),
      });
      toast(
        'pending',
        method === 'cash'
          ? `Vente de ${fgText(total)} envoyée${change ? ` · rendre ${fgText(change)}` : ''}`
          : `Vente de ${fgText(total)} envoyée · Mobile Money à vérifier`,
      );
      setCart({});
      setGiven(0);
      setSheet(false);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const cartPanel = (
    <section className="nx-dcart" aria-label="Panier du client debout" data-cart>
      <header className="nx-dcart__head">
        <span className="nx-dcart__icon" aria-hidden>
          <Icon name="standing" />
        </span>
        <span>
          <strong>Client debout</strong>
          <span className="nx-subtle">{counterName} · Sans table</span>
        </span>
      </header>
      {lines.length === 0 ? (
        <p className="nx-subtle">Touchez un produit pour l’ajouter.</p>
      ) : (
        <ul className="nx-dcart__lines">
          {lines.map(({ it, n }) => (
            <li key={it.formatId}>
              <span className="nx-dcart__name">{it.name}</span>
              <Stepper
                editable
                label={it.name}
                value={n}
                min={0}
                max={Math.max(n, Math.min(99, free(it) ?? 99))}
                onChange={(v) => set(it.formatId, v)}
              />
              <span className="nx-num">{fgText(price(it) * n)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="nx-dcart__total">
        <span>Total</span>
        <span className="nx-num">{fgText(total)}</span>
      </div>
      <Segmented
        label="Moyen de paiement"
        value={method}
        onChange={(m) => {
          setMethod(m);
        }}
        options={[
          { value: 'cash', label: 'Espèces' },
          { value: 'mobile_money', label: 'Mobile Money' },
        ]}
      />
      {method === 'cash' ? (
        <>
          <TextField
            label="Montant reçu (FG)"
            inputMode="numeric"
            value={amountText(given)}
            onValue={(v) => setGiven(digits(v))}
            error={short ? 'Inférieur au total.' : null}
          />
          {total > 0 && (
            <div className="nx-dcart__quick" role="group" aria-label="Montants reçus usuels">
              {quickAmounts(total).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={given === v}
                  onClick={() => setGiven(v)}
                >
                  {v === total ? 'Compte exact' : fgText(v)}
                </button>
              ))}
            </div>
          )}
          <div className="nx-dcart__change" data-change>
            <span>Monnaie à rendre</span>
            <span className="nx-num">{change !== null ? fgText(change) : '—'}</span>
          </div>
        </>
      ) : (
        <p className="nx-subtle">
          Paiement déclaré : il sera vérifié par un valideur désigné avant d’être considéré comme
          encaissé.
        </p>
      )}
      <Button
        block
        size="lg"
        icon="checkCircle"
        busy={busy}
        disabled={lines.length === 0 || short}
        onClick={() => void sell()}
      >
        <span className="nx-btn__two">
          <span>Encaisser et remettre</span>
          <span className="nx-num">{fgText(total)}</span>
        </span>
      </Button>
    </section>
  );

  return (
    <div className="nx-dsale">
      <div className="nx-dsale__main nx-stack">
        <PageHead
          eyebrow={`${counterName} · client debout, servi et encaissé au comptoir`}
          title="Vente directe"
          action={
            <span className="nx-row nx-row--wrap">
              <CounterFavoritesEditor
                items={items}
                current={counterFavs}
                onSave={(ids) => favs.saveCounter(shift.counterId, ids)}
              />
              <Button
                variant="ghost"
                icon="arrowLeft"
                onClick={() => go('/comptoir', { back: true })}
              >
                Retour au comptoir
              </Button>
            </span>
          }
        />
        <TextField
          label="Rechercher une boisson"
          value={query}
          onValue={setQuery}
          placeholder="Nom ou catégorie"
        />
        {!q && (
          <Chips
            label="Catégories"
            value={category}
            onChange={setCategory}
            items={categories.map((c) => ({ value: c, label: c }))}
          />
        )}
        {shown.length === 0 ? (
          <p className="nx-subtle">Aucune boisson ne correspond.</p>
        ) : (
          <div className="nx-pgrid">
            {shown.map((it) => {
              const n = cart[it.formatId] ?? 0;
              const left = free(it);
              const out = left !== null && left <= 0;
              const low = left !== null && left > 0 && left <= 5;
              return (
                <article
                  key={it.formatId}
                  className="nx-pcard"
                  data-picked={n > 0 || undefined}
                  data-out={out || undefined}
                >
                  <ProductTile item={it} />
                  <span className="nx-pcard__name">{it.name}</span>
                  <span className="nx-pcard__price nx-num">{fgText(price(it))}</span>
                  <span className="nx-pcard__stock" data-low={low || undefined}>
                    {out ? 'Rupture' : left === null ? '' : `${String(left)} en stock`}
                  </span>
                  {n > 0 && (
                    <span className="nx-pcard__qty nx-num" aria-label={`${String(n)} au panier`}>
                      {n}
                    </span>
                  )}
                  <button
                    type="button"
                    className="nx-pcard__add"
                    disabled={out || (left !== null && n >= left)}
                    aria-label={`Ajouter un · ${it.name}`}
                    onClick={() => set(it.formatId, n + 1)}
                  >
                    <Icon name="plus" />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <aside className="nx-dsale__side">{cartPanel}</aside>
      {/* Téléphone : panier permanent en barre fixe, détail en feuille. */}
      <div className="nx-dsale__bar" data-cartbar>
        <button type="button" className="nx-dsale__summary" onClick={() => setSheet(true)}>
          <span>
            {count} article{count > 1 ? 's' : ''} · <span className="nx-num">{fgText(total)}</span>
          </span>
          <span className="nx-subtle">Voir le panier</span>
        </button>
        <Button
          size="lg"
          icon="checkCircle"
          busy={busy}
          disabled={lines.length === 0}
          onClick={() => setSheet(true)}
        >
          Encaisser
        </Button>
      </div>
      {sheet && (
        <div className="nx-dsale__sheet" role="dialog" aria-modal="true" aria-label="Panier">
          <button type="button" className="nx-dsale__close" onClick={() => setSheet(false)}>
            <Icon name="x" /> Fermer
          </button>
          {cartPanel}
        </div>
      )}
    </div>
  );
}
