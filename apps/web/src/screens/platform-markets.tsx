// D70 : catégories officielles du catalogue central ; D71 : configuration par pays (Super Admin).
// La plateforme ne lit ici aucune donnée métier d'établissement. Une version de pays est publiée avec un
// motif, jamais modifiée ; un établissement existant garde sa configuration.
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Icon,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { useSession } from '../lib/session.tsx';

export interface Category {
  name: string;
  sort: number;
  active: boolean;
}
/** D73 : sous-catégorie facultative, rattachée à une catégorie officielle. */
export interface Subcategory extends Category {
  category: string;
}

/** Catégories officielles, pour l'ordre et les suggestions du formulaire de fiche. */
export function useCategories() {
  const s = useSession();
  const [list, setList] = useState<Category[]>([]);
  const [subs, setSubs] = useState<Subcategory[]>([]);
  const load = () =>
    s
      .call<{ categories: Category[]; subcategories: Subcategory[] }>(
        '/platform/catalog/categories',
      )
      .then((r) => {
        setList(r.categories);
        setSubs(r.subcategories);
      })
      .catch(() => undefined);
  useEffect(() => {
    void load();
  }, []);
  return { list, subs, reload: load };
}

/** Sous-catégories actives d'une catégorie, dans l'ordre (formulaire de fiche, filtres). */
export const subsOf = (subs: Subcategory[], category: string) =>
  subs.filter((x) => x.category === category && x.active).sort((a, b) => a.sort - b.sort);

/** Liste de suggestions liée au champ « Catégorie » (attribut list). */
export function CategoryOptions({ id, list }: { id: string; list: Category[] }) {
  return (
    <datalist id={id}>
      {list
        .filter((c) => c.active)
        .map((c) => (
          <option key={c.name} value={c.name} />
        ))}
    </datalist>
  );
}

export function CategoriesCard() {
  const s = useSession();
  const toast = useToast();
  const { list, subs, reload } = useCategories();
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(c: Category) {
    setBusy(true);
    try {
      await s.call('/platform/catalog/categories', c);
      await reload();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const move = (i: number, d: -1 | 1) => {
    const a = list[i];
    const b = list[i + d];
    if (!a || !b) return;
    // Échange des rangs : deux enregistrements journalisés.
    void save({ ...a, sort: b.sort }).then(() => save({ ...b, sort: a.sort }));
  };
  return (
    <Card title="Catégories officielles">
      <div className="nx-stack">
        <p className="nx-subtle">
          Ordre d’affichage du catalogue central. Une catégorie n’est jamais supprimée : elle est
          mise en sommeil. Les établissements gardent leurs catégories personnalisées.
        </p>
        <ul className="nx-catlist">
          {list.map((c, i) => (
            <li key={c.name} data-off={!c.active || undefined}>
              <strong>{c.name}</strong>
              {!c.active && <Badge tone="neutral">En sommeil</Badge>}
              <span className="nx-catlist__tools">
                <Button
                  size="md"
                  variant="ghost"
                  icon={open === c.name ? 'chevronUp' : 'chevronDown'}
                  aria-expanded={open === c.name}
                  onClick={() => setOpen(open === c.name ? null : c.name)}
                >
                  Sous-catégories ({subs.filter((x) => x.category === c.name).length})
                </Button>
                <button
                  type="button"
                  className="nx-iconbtn"
                  aria-label={`Monter ${c.name}`}
                  disabled={busy || i === 0}
                  onClick={() => move(i, -1)}
                >
                  <Icon name="chevronUp" />
                </button>
                <button
                  type="button"
                  className="nx-iconbtn"
                  aria-label={`Descendre ${c.name}`}
                  disabled={busy || i === list.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <Icon name="chevronDown" />
                </button>
                <Button
                  size="md"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void save({ ...c, active: !c.active })}
                >
                  {c.active ? 'Mettre en sommeil' : 'Réactiver'}
                </Button>
              </span>
              {open === c.name && (
                <SubcategoryPanel
                  category={c.name}
                  list={subs.filter((x) => x.category === c.name).sort((a, b) => a.sort - b.sort)}
                  reload={reload}
                />
              )}
            </li>
          ))}
        </ul>
        <div className="nx-row nx-row--wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <TextField label="Nouvelle catégorie" value={name} maxLength={40} onValue={setName} />
          </div>
          <Button
            icon="plus"
            disabled={busy || name.trim().length === 0}
            onClick={() => {
              const sort = Math.max(0, ...list.map((c) => c.sort)) + 10;
              void save({ name: name.trim(), sort, active: true }).then(() => setName(''));
            }}
          >
            Ajouter
          </Button>
        </div>
      </div>
    </Card>
  );
}

/**
 * D73 : sous-catégories d'une catégorie : création, renommage (les fiches suivent, nouvelle version),
 * ordre et mise en sommeil. Jamais supprimées ; toujours facultatives sur une fiche.
 */
function SubcategoryPanel({
  category,
  list,
  reload,
}: {
  category: string;
  list: Subcategory[];
  reload: () => Promise<void>;
}) {
  const s = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<{ from: string; to: string } | null>(null);
  async function save(x: Subcategory & { previousName?: string }) {
    setBusy(true);
    try {
      await s.call('/platform/catalog/subcategories', x);
      await reload();
      return true;
    } catch (e) {
      toast('error', errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const move = (i: number, d: -1 | 1) => {
    const a = list[i];
    const b = list[i + d];
    if (!a || !b) return;
    void save({ ...a, sort: b.sort }).then(() => save({ ...b, sort: a.sort }));
  };
  return (
    <div className="nx-subcats" data-subcats={category}>
      {list.length === 0 && (
        <p className="nx-subtle">Aucune sous-catégorie : elles sont facultatives.</p>
      )}
      <ul className="nx-catlist">
        {list.map((x, i) => (
          <li key={x.name} data-off={!x.active || undefined}>
            {edit?.from === x.name ? (
              <span
                className="nx-row nx-row--wrap"
                style={{ gap: 8, flex: 1, alignItems: 'flex-end' }}
              >
                <span style={{ flex: 1, minWidth: 160 }}>
                  <TextField
                    label={`Renommer « ${x.name} »`}
                    value={edit.to}
                    maxLength={40}
                    onValue={(v) => setEdit({ from: x.name, to: v })}
                  />
                </span>
                <Button
                  disabled={busy || edit.to.trim().length === 0}
                  onClick={() =>
                    void save({ ...x, name: edit.to.trim(), previousName: x.name }).then(
                      (ok) => ok && setEdit(null),
                    )
                  }
                >
                  Enregistrer
                </Button>
                <Button variant="ghost" onClick={() => setEdit(null)}>
                  Annuler
                </Button>
              </span>
            ) : (
              <>
                <span>{x.name}</span>
                {!x.active && <Badge tone="neutral">En sommeil</Badge>}
                <span className="nx-catlist__tools">
                  <button
                    type="button"
                    className="nx-iconbtn"
                    aria-label={`Monter ${x.name}`}
                    disabled={busy || i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <Icon name="chevronUp" />
                  </button>
                  <button
                    type="button"
                    className="nx-iconbtn"
                    aria-label={`Descendre ${x.name}`}
                    disabled={busy || i === list.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="chevronDown" />
                  </button>
                  <Button
                    size="md"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setEdit({ from: x.name, to: x.name })}
                  >
                    Renommer
                  </Button>
                  <Button
                    size="md"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void save({ ...x, active: !x.active })}
                  >
                    {x.active ? 'Mettre en sommeil' : 'Réactiver'}
                  </Button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="nx-row nx-row--wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <div style={{ flex: 1, minWidth: 180 }}>
          <TextField
            label={`Nouvelle sous-catégorie de ${category}`}
            value={name}
            maxLength={40}
            onValue={setName}
          />
        </div>
        <Button
          icon="plus"
          disabled={busy || name.trim().length === 0}
          onClick={() => {
            const sort = Math.max(0, ...list.map((c) => c.sort)) + 10;
            void save({ category, name: name.trim(), sort, active: true }).then(
              (ok) => ok && setName(''),
            );
          }}
        >
          Ajouter
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ pays (D71)
const ITEMS: [string, string][] = [
  ['owner', 'Patron principal'],
  ['partner', 'Associé supplémentaire'],
  ['head_manager', 'Gérant principal'],
  ['manager', 'Gérant'],
  ['waiter', 'Serveur'],
  ['dormant', 'Mise en sommeil (forfait mensuel)'],
];
const PLANS: [string, string][] = [
  ['standard', 'Standard'],
  ['pro', 'Pro'],
];

interface MarketVersion {
  version: number;
  currency: string;
  currencyLabel: string;
  minorDigits: number;
  locale: string;
  timezone: string;
  effectiveFrom: string;
  reason: string;
  tariffs: { plan: string; item: string; amount: number | null }[];
}
interface Market {
  country: string;
  name: string;
  active: boolean;
  clubs: number;
  current: MarketVersion | null;
  history: { version: number; createdAt: string; reason: string }[];
}

/** Exemple de montant au format du pays : séparateurs de la langue locale, libellé de la devise. */
export function moneySample(v: Pick<MarketVersion, 'locale' | 'currencyLabel' | 'minorDigits'>) {
  const n = new Intl.NumberFormat(v.locale, {
    minimumFractionDigits: v.minorDigits,
    maximumFractionDigits: v.minorDigits,
  }).format(1_250_000);
  return `${n} ${v.currencyLabel}`;
}

const digits = (x: string) => x.replace(/\D/g, '');

export function MarketsCard() {
  const s = useSession();
  const toast = useToast();
  const [markets, setMarkets] = useState<Market[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{
    m: Market;
    v: Omit<MarketVersion, 'version' | 'effectiveFrom' | 'tariffs'>;
    grid: Record<string, string>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    s
      .call<{ markets: Market[] }>('/platform/markets')
      .then((r) => {
        setMarkets(r.markets);
        setError(null);
      })
      .catch((e: unknown) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);
  const open = (m: Market) => {
    const c = m.current;
    setEdit({
      m,
      v: {
        currency: c?.currency ?? 'XOF',
        currencyLabel: c?.currencyLabel ?? 'F CFA',
        minorDigits: c?.minorDigits ?? 0,
        locale: c?.locale ?? `fr-${m.country}`,
        timezone: c?.timezone ?? 'Africa/Conakry',
        reason: '',
      },
      grid: Object.fromEntries(
        (c?.tariffs ?? []).map((t) => [
          `${t.plan}:${t.item}`,
          t.amount === null ? '' : String(t.amount),
        ]),
      ),
    });
  };
  async function publish() {
    if (!edit) return;
    setBusy(true);
    try {
      const tariffs = PLANS.flatMap(([plan]) =>
        ITEMS.flatMap(([item]) => {
          const raw = edit.grid[`${plan}:${item}`];
          if (raw === undefined) return [];
          return [{ plan, item, amount: raw === '' ? null : Number(raw) }];
        }),
      );
      const r = await s.call<{ version: number }>(`/platform/markets/${edit.m.country}/versions`, {
        ...edit.v,
        reason: edit.v.reason.trim(),
        tariffs,
      });
      toast('confirmed', `${edit.m.name} : version ${String(r.version)} publiée`);
      setEdit(null);
      void load();
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Configuration par pays">
      <div className="nx-stack">
        <p className="nx-subtle">
          Devise, fuseau horaire par défaut, format monétaire, tarifs et catalogue de chaque pays.
          Chaque nouvelle version est datée et motivée ; un établissement existant garde sa propre
          configuration. L’ouverture d’un pays reste une décision du fondateur.
        </p>
        {error && (
          <Banner tone="error" title="Lecture impossible">
            {error}
          </Banner>
        )}
        {!markets && !error && <Skeleton />}
        {markets?.length === 0 && <EmptyState icon="building" title="Aucun pays" />}
        <div className="nx-markets">
          {markets?.map((m) => (
            <article key={m.country} className="nx-market" data-active={m.active || undefined}>
              <header className="nx-market__head">
                <strong className="nx-h2">{m.name}</strong>
                <span className="nx-subtle">{m.country}</span>
                {m.active ? (
                  <Badge tone="confirmed">Ouvert</Badge>
                ) : (
                  <Badge tone="neutral" icon="lock">
                    Non ouvert
                  </Badge>
                )}
              </header>
              {m.current ? (
                <dl className="nx-kv">
                  <dt>Devise</dt>
                  <dd>
                    {m.current.currency} · {m.current.currencyLabel}
                  </dd>
                  <dt>Format</dt>
                  <dd className="nx-num">{moneySample(m.current)}</dd>
                  <dt>Fuseau par défaut</dt>
                  <dd>{m.current.timezone}</dd>
                  <dt>Tarifs</dt>
                  <dd>
                    {m.current.tariffs.length
                      ? `${String(m.current.tariffs.length)} lignes`
                      : 'À définir'}
                  </dd>
                  <dt>Établissements</dt>
                  <dd className="nx-num">{m.clubs}</dd>
                  <dt>Version</dt>
                  <dd>
                    v{m.current.version} · {m.current.reason}
                  </dd>
                </dl>
              ) : (
                <p className="nx-subtle">Aucune version.</p>
              )}
              <Button variant="secondary" icon="pencil" onClick={() => open(m)}>
                Nouvelle version
              </Button>
            </article>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={edit !== null}
        icon="building"
        title={`Nouvelle version · ${edit?.m.name ?? ''}`}
        confirmLabel="Publier la version"
        busy={busy}
        confirmDisabled={!edit || edit.v.reason.trim().length < 3}
        onCancel={() => setEdit(null)}
        onConfirm={() => void publish()}
      >
        {edit && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            <div className="nx-grid2">
              <TextField
                label="Devise (code ISO)"
                value={edit.v.currency}
                maxLength={3}
                onValue={(x) => setEdit({ ...edit, v: { ...edit.v, currency: x.toUpperCase() } })}
              />
              <TextField
                label="Libellé affiché"
                value={edit.v.currencyLabel}
                maxLength={8}
                onValue={(x) => setEdit({ ...edit, v: { ...edit.v, currencyLabel: x } })}
              />
              <TextField
                label="Langue et format (ex. fr-GN)"
                value={edit.v.locale}
                maxLength={5}
                onValue={(x) => setEdit({ ...edit, v: { ...edit.v, locale: x } })}
              />
              <TextField
                label="Fuseau horaire par défaut"
                value={edit.v.timezone}
                maxLength={60}
                onValue={(x) => setEdit({ ...edit, v: { ...edit.v, timezone: x } })}
              />
            </div>
            <p className="nx-field__hint">
              Aperçu :{' '}
              {/^[a-z]{2}-[A-Z]{2}$/.test(edit.v.locale) ? moneySample(edit.v) : 'format invalide'}
            </p>
            <table className="nx-tariffs">
              <caption>
                Tarifs mensuels par rôle ({edit.v.currencyLabel}) · vide = indisponible
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rôle</th>
                  {PLANS.map(([p, l]) => (
                    <th key={p} scope="col">
                      {l}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ITEMS.map(([item, label]) => (
                  <tr key={item}>
                    <th scope="row">{label}</th>
                    {PLANS.map(([plan, pl]) => (
                      <td key={plan}>
                        <input
                          className="nx-tariffs__input"
                          inputMode="numeric"
                          aria-label={`${label} · ${pl}`}
                          value={edit.grid[`${plan}:${item}`] ?? ''}
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              grid: { ...edit.grid, [`${plan}:${item}`]: digits(e.target.value) },
                            })
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <TextAreaField
              label="Motif obligatoire"
              value={edit.v.reason}
              maxLength={500}
              onValue={(x) => setEdit({ ...edit, v: { ...edit.v, reason: x } })}
            />
            <p className="nx-field__hint">
              Établissements existants ({edit.m.clubs}) : leur configuration actuelle ne change pas.
            </p>
          </div>
        )}
      </ConfirmDialog>
    </Card>
  );
}
