// Champ téléphone international (D48), commun à tous les formulaires NOCTIS : connexion, activation,
// invitations, récupération du compte, configuration des établissements.
// Pays + numéro national séparés automatiquement (frappe, collage, remplissage automatique) ; recherche
// du pays par nom, indicatif ou code ; formatage progressif ; tout fonctionne hors ligne.
import {
  allCountries,
  callingCode,
  formatNational,
  PRIORITY_COUNTRIES,
  splitPhone,
  type CountryCode,
  type PhoneValue,
} from '@noctis/domain';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';

const names = new Intl.DisplayNames(['fr'], { type: 'region' });
export const countryName = (c: CountryCode): string => names.of(c) ?? c;
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

// Drapeaux SVG chargés à la demande (module séparé, gardé par le service worker pour le hors ligne).
// Windows n'affiche pas les drapeaux en emoji : on ne s'appuie pas dessus.
type FlagSet = Record<string, string>;
let flags: FlagSet | null = null;
let loading: Promise<FlagSet> | null = null;
function loadFlags(): Promise<FlagSet> {
  loading ??= import('country-flag-icons/string/3x2').then((m) => {
    flags = m;
    return flags;
  });
  return loading;
}

export function Flag({ country, size = 24 }: { country: CountryCode; size?: number }) {
  const [set, setSet] = useState<FlagSet | null>(flags);
  useEffect(() => {
    if (!set) void loadFlags().then(setSet);
  }, [set]);
  const svg = set?.[country];
  const style = { width: size, height: Math.round((size * 2) / 3) };
  return svg ? (
    <img
      className="nx-flag nx-flag--img"
      style={style}
      alt=""
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
    />
  ) : (
    <span className="nx-flag nx-flag--code" style={style} aria-hidden>
      {country}
    </span>
  );
}

interface Entry {
  code: CountryCode;
  name: string;
  dial: string;
  key: string;
}
function useCountries(): Entry[] {
  return useMemo(() => {
    const all = allCountries().map((code) => {
      const name = countryName(code);
      const dial = callingCode(code);
      return { code, name, dial, key: `${fold(name)} ${dial} +${dial} ${code.toLowerCase()}` };
    });
    const top = PRIORITY_COUNTRIES.flatMap((c) => all.filter((e) => e.code === c));
    const rest = all
      .filter((e) => !PRIORITY_COUNTRIES.includes(e.code))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    return [...top, ...rest];
  }, []);
}

export function PhoneField({
  label = 'Numéro de téléphone',
  value,
  onValue,
  error,
  hint,
  autoFocus,
  id,
  disabled,
}: {
  label?: ReactNode;
  value: PhoneValue;
  onValue: (v: PhoneValue) => void;
  error?: string | null | undefined;
  hint?: ReactNode;
  autoFocus?: boolean;
  id?: string;
  disabled?: boolean;
}) {
  const auto = useId();
  const fid = id ?? auto;
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const country = value.country;
  const dial = callingCode(country);

  function change(raw: string) {
    const r = splitPhone(raw, country);
    if (!r) {
      setDraft(raw);
      return;
    }
    setDraft(null);
    onValue(r);
  }

  return (
    <div className="nx-field">
      <label className="nx-field__label nx-row" htmlFor={fid} style={{ gap: 10 }}>
        <Icon name="phone" size={22} className="nx-muted" />
        {label}
      </label>
      <div className="nx-phone">
        <div className="nx-input" data-invalid={error ? 'true' : undefined}>
          <button
            type="button"
            className="nx-input__prefix nx-phone__country"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`Pays : ${countryName(country)}, indicatif +${dial}. Changer de pays`}
            disabled={disabled}
            onClick={() => setOpen((o) => !o)}
          >
            <Flag country={country} />
            <span aria-hidden>+{dial}</span>
            <Icon name="chevronDown" size={18} className="nx-muted" />
          </button>
          <input
            ref={input}
            id={fid}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder={country === 'GN' ? '6XX XX XX XX' : 'Numéro'}
            value={draft ?? formatNational(value)}
            onChange={(e) => change(e.target.value)}
            onBlur={() => setDraft(null)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined}
            autoFocus={autoFocus}
            disabled={disabled}
          />
        </div>
        {open && (
          <CountryPicker
            current={country}
            onClose={() => setOpen(false)}
            onPick={(c) => {
              setOpen(false);
              setDraft(null);
              onValue({ country: c, national: value.national });
              input.current?.focus();
            }}
          />
        )}
      </div>
      {error ? (
        <p className="nx-field__error" id={`${fid}-err`} role="alert">
          <Icon name="alertCircle" size={20} />
          {error}
        </p>
      ) : hint ? (
        <p className="nx-field__hint" id={`${fid}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function CountryPicker({
  current,
  onPick,
  onClose,
}: {
  current: CountryCode;
  onPick: (c: CountryCode) => void;
  onClose: () => void;
}) {
  const all = useCountries();
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const needle = fold(q.trim()).replace(/^00/, '+');
  const list = needle ? all.filter((e) => e.key.includes(needle)) : all;
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [onClose]);
  return (
    <div
      ref={box}
      className="nx-phone__picker"
      role="dialog"
      aria-label="Choisir le pays"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="nx-input nx-phone__search">
        <Icon name="search" size={20} className="nx-muted" />
        <input
          type="search"
          autoFocus
          aria-label="Rechercher un pays, un indicatif ou un code"
          placeholder="Pays, indicatif (+224) ou code (GN)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list[0]) {
              e.preventDefault();
              onPick(list[0].code);
            }
          }}
        />
      </div>
      <ul className="nx-phone__list" role="listbox" aria-label="Pays">
        {list.length === 0 && <li className="nx-phone__none">Aucun pays trouvé.</li>}
        {list.map((e, i) => (
          <li key={e.code} role="presentation">
            {i === PRIORITY_COUNTRIES.length && !needle && <hr className="nx-divider" />}
            <button
              type="button"
              role="option"
              aria-selected={e.code === current}
              className="nx-phone__option"
              onClick={() => onPick(e.code)}
            >
              <Flag country={e.code} />
              <span className="nx-phone__name">{e.name}</span>
              <span className="nx-phone__dial">+{e.dial}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
