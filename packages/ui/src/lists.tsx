// Listes volumineuses : barre de recherche et de filtres, compteur, tableau (largeur disponible) ou cartes
// compactes (petite largeur, selon la place réelle du conteneur), menu d'actions « ⋮ », pagination accessible
// (premières, précédente, numéros, suivante, dernière, saut direct, taille de page). Composants sans état
// métier : la source (serveur ou instantané local) et la mémorisation des filtres restent à l'écran appelant.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Avatar } from './components.tsx';
import { Icon, type IconName } from './icons.tsx';

const nf = new Intl.NumberFormat('fr-FR');

// ------------------------------------------------------------------ sélecteur
export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  icon,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: readonly { value: T; label: string }[];
  icon?: IconName;
}) {
  const id = useId();
  return (
    <div className="nx-select">
      <label htmlFor={id} className="nx-select__label">
        {icon && <Icon name={icon} size={16} />}
        {label}
      </label>
      <div className="nx-select__box">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" size={18} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ recherche, filtres et compteur
export function ListToolbar({
  search,
  onSearch,
  searchLabel,
  placeholder,
  filters,
  count,
  action,
  activeFilters = 0,
}: {
  search: string;
  onSearch: (v: string) => void;
  searchLabel: string;
  placeholder?: string;
  filters?: ReactNode;
  /** Texte du compteur (« 143 employés »), annoncé aux lecteurs d'écran quand il change. */
  count: ReactNode;
  action?: ReactNode;
  /** Nombre de filtres actifs, affiché sur le bouton « Filtres » des petites largeurs. */
  activeFilters?: number;
}) {
  const id = useId();
  const filtersId = useId();
  const [open, setOpen] = useState(false);
  // Saisie locale, transmise après une courte pause : pas une requête par touche.
  const [text, setText] = useState(search);
  useEffect(() => setText(search), [search]);
  useEffect(() => {
    if (text === search) return;
    const h = setTimeout(() => onSearch(text), 300);
    return () => clearTimeout(h);
  }, [text]);
  return (
    <div className="nx-toolbar">
      <div className="nx-toolbar__row">
        <div className="nx-toolbar__search">
          <label htmlFor={id} className="nx-sr-only">
            {searchLabel}
          </label>
          <div className="nx-input">
            <Icon name="search" size={20} />
            <input
              id={id}
              type="search"
              value={text}
              placeholder={placeholder ?? searchLabel}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
            />
            {text && (
              <button
                type="button"
                className="nx-toolbar__clear"
                aria-label="Effacer la recherche"
                onClick={() => {
                  setText('');
                  onSearch('');
                }}
              >
                <Icon name="x" size={18} />
              </button>
            )}
          </div>
        </div>
        {filters && (
          <button
            type="button"
            className="nx-toolbar__toggle"
            aria-expanded={open}
            aria-controls={filtersId}
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name="menu" size={20} />
            Filtres
            {activeFilters > 0 && <span className="nx-toolbar__badge">{activeFilters}</span>}
          </button>
        )}
        {action}
      </div>
      {filters && (
        <div className="nx-toolbar__filters" id={filtersId} data-open={open || undefined}>
          {filters}
        </div>
      )}
      <p className="nx-toolbar__count" aria-live="polite">
        {count}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ menu d'actions
export interface MenuAction {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  tone?: 'danger';
  disabled?: boolean;
}

export function ActionMenu({ label, actions }: { label: string; actions: readonly MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      setOpen(false);
      root.current?.querySelector<HTMLButtonElement>('.nx-menu__trigger')?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ??
        []),
    ];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  }
  if (actions.length === 0) return null;
  return (
    <div className="nx-menu" ref={root} onKeyDown={onKey}>
      <button
        type="button"
        className="nx-menu__trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        <Icon name="more" size={22} />
      </button>
      {open && (
        <div className="nx-menu__list" role="menu" id={menuId} aria-label={label}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              className="nx-menu__item"
              data-tone={a.tone}
              disabled={a.disabled}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                a.onSelect();
              }}
            >
              {a.icon && <Icon name={a.icon} size={18} />}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tableau ou cartes
export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Largeur indicative (CSS), par exemple « 30% ». */
  width?: string;
  align?: 'end';
}

export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  card,
  onOpen,
  empty,
  busy,
}: {
  caption: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** Carte compacte affichée quand la place manque (téléphone, colonne étroite). */
  card: (row: T) => {
    title: string;
    subtitle?: ReactNode;
    status?: ReactNode;
    actions?: ReactNode;
  };
  onOpen?: (row: T) => void;
  empty: ReactNode;
  busy?: boolean;
}) {
  if (rows.length === 0 && !busy) return <div className="nx-datalist__empty">{empty}</div>;
  return (
    <div className="nx-datalist" aria-busy={busy || undefined}>
      <table className="nx-table">
        <caption className="nx-sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" style={{ width: c.width }} data-align={c.align}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              data-open={onOpen ? true : undefined}
              onClick={onOpen ? () => onOpen(r) : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} data-align={c.align}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="nx-cards" aria-label={caption}>
        {rows.map((r) => {
          const c = card(r);
          return (
            <li key={rowKey(r)} className="nx-cardrow">
              <button
                type="button"
                className="nx-cardrow__main"
                onClick={onOpen ? () => onOpen(r) : undefined}
                disabled={!onOpen}
              >
                <Avatar name={c.title} />
                <span className="nx-cardrow__text">
                  <span className="nx-cardrow__title">{c.title}</span>
                  {c.subtitle && <span className="nx-cardrow__sub">{c.subtitle}</span>}
                  {c.status && <span className="nx-cardrow__status">{c.status}</span>}
                </span>
              </button>
              {c.actions}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ pagination
/** Numéros affichés : la première, la dernière et deux voisines de la page courante. */
function pageWindow(page: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

export function Pagination({
  page,
  size,
  total,
  onPage,
  onSize,
  sizes = [10, 20, 50],
  noun = ['résultat', 'résultats'],
}: {
  page: number;
  size: number;
  total: number;
  onPage: (p: number) => void;
  onSize?: (s: number) => void;
  sizes?: readonly number[];
  noun?: readonly [string, string];
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  const [jump, setJump] = useState('');
  const sizeId = useId();
  const jumpId = useId();
  const from = total === 0 ? 0 : (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  const go = (p: number) => onPage(Math.min(pages, Math.max(1, p)));
  return (
    <nav className="nx-pager" aria-label="Pagination">
      <p className="nx-pager__range">
        {total === 0
          ? `Aucun ${noun[0]}`
          : `${nf.format(from)}–${nf.format(to)} sur ${nf.format(total)} ${total > 1 ? noun[1] : noun[0]}`}
      </p>
      {pages > 1 && (
        <ul className="nx-pager__pages">
          <li>
            <button
              type="button"
              aria-label="Page précédente"
              disabled={page <= 1}
              onClick={() => go(page - 1)}
            >
              <Icon name="arrowLeft" size={18} />
            </button>
          </li>
          {pageWindow(page, pages).map((p, i) =>
            p === null ? (
              <li key={`gap-${String(i)}`} aria-hidden className="nx-pager__gap">
                …
              </li>
            ) : (
              <li key={p}>
                <button
                  type="button"
                  aria-label={`Page ${String(p)}`}
                  aria-current={p === page ? 'page' : undefined}
                  onClick={() => go(p)}
                >
                  {p}
                </button>
              </li>
            ),
          )}
          <li>
            <button
              type="button"
              aria-label="Page suivante"
              disabled={page >= pages}
              onClick={() => go(page + 1)}
            >
              <Icon name="arrowRight" size={18} />
            </button>
          </li>
        </ul>
      )}
      <div className="nx-pager__tools">
        {pages > 5 && (
          <form
            className="nx-pager__jump"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(jump);
              if (Number.isInteger(n) && n > 0) go(n);
              setJump('');
            }}
          >
            <label htmlFor={jumpId}>Aller à la page</label>
            <input
              id={jumpId}
              inputMode="numeric"
              value={jump}
              placeholder={`1–${String(pages)}`}
              onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))}
            />
          </form>
        )}
        {onSize && (
          <div className="nx-pager__size">
            <label htmlFor={sizeId}>Par page</label>
            <select id={sizeId} value={size} onChange={(e) => onSize(Number(e.target.value))}>
              {sizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </nav>
  );
}

/** Pagination locale d'une liste déjà présente sur l'appareil (instantané, hors ligne). */
export function pageOf<T>(rows: readonly T[], page: number, size: number): T[] {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(pages, Math.max(1, page));
  return rows.slice((p - 1) * size, p * size);
}
