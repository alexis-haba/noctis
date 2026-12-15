// Composants réutilisables NOCTIS (étape 0.11). Règles : cibles ≥ 48 px, contraste AA,
// un état = une icône + un texte, aucune mention « reçue/payée/remise » avant confirmation serveur.
import { formatFg, fg } from '@noctis/domain';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { OWL_PATH, OWL_VIEWBOX } from './assets/owl-d6.ts';
import { Icon, type IconName } from './icons.tsx';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ------------------------------------------------------------------ logo D6
export function Owl({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      className={cx('nx-logo__owl', className)}
      viewBox={OWL_VIEWBOX}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path fill="currentColor" fillRule="evenodd" d={OWL_PATH} />
    </svg>
  );
}

export function Logo({
  variant = 'inline',
  size,
  className,
}: {
  variant?: 'inline' | 'stacked' | 'mark';
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx('nx-logo', variant === 'stacked' && 'nx-logo--stacked', className)}
      style={size ? { fontSize: size } : undefined}
      role="img"
      aria-label="NOCTIS"
    >
      <Owl />
      {variant !== 'mark' && (
        <span className="nx-logo__word" aria-hidden>
          NOCTIS
        </span>
      )}
    </span>
  );
}

// ------------------------------------------------------------------ boutons
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'lg';
  block?: boolean;
  busy?: boolean | undefined;
  icon?: IconName;
  iconEnd?: IconName;
}

export function Button({
  variant = 'primary',
  size = 'md',
  block,
  busy,
  icon,
  iconEnd,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'nx-btn',
        `nx-btn--${variant}`,
        size === 'lg' && 'nx-btn--lg',
        block && 'nx-btn--block',
        className,
      )}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && <span className="nx-spinner nx-btn__spinner" aria-hidden />}
      <span className="nx-btn__label nx-row" style={{ gap: 10 }}>
        {icon && <Icon name={icon} />}
        {children}
        {iconEnd && <Icon name={iconEnd} />}
      </span>
    </button>
  );
}

// ------------------------------------------------------------------- champs
interface FieldShellProps {
  label: ReactNode;
  icon?: IconName;
  hint?: ReactNode;
  error?: string | null | undefined;
  id: string;
  children: ReactNode;
}

function FieldShell({ label, icon, hint, error, id, children }: FieldShellProps) {
  return (
    <div className="nx-field">
      <label className="nx-field__label nx-row" htmlFor={id} style={{ gap: 10 }}>
        {icon && <Icon name={icon} size={22} className="nx-muted" />}
        {label}
      </label>
      {children}
      {error ? (
        <p className="nx-field__error" id={`${id}-err`} role="alert">
          <Icon name="alertCircle" size={20} />
          {error}
        </p>
      ) : hint ? (
        <p className="nx-field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  label: ReactNode;
  icon?: IconName;
  hint?: ReactNode;
  error?: string | null | undefined;
  onValue?: (v: string) => void;
  end?: ReactNode;
}

export function TextField({ label, icon, hint, error, onValue, end, id, ...rest }: TextFieldProps) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell label={label} hint={hint} error={error} id={fid} {...(icon ? { icon } : {})}>
      <div className="nx-input" data-invalid={error ? 'true' : undefined}>
        <input
          id={fid}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined}
          onChange={(e) => onValue?.(e.target.value)}
          {...rest}
        />
        {end}
      </div>
    </FieldShell>
  );
}

/** Champ sur plusieurs lignes (mémo, motif) : même gabarit que TextField, avec compteur si maxLength. */
export function TextAreaField({
  label,
  icon,
  hint,
  error,
  onValue,
  id,
  value,
  maxLength,
  rows = 3,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  label: ReactNode;
  icon?: IconName;
  hint?: ReactNode;
  error?: string | null | undefined;
  value: string;
  onValue?: (v: string) => void;
}) {
  const auto = useId();
  const fid = id ?? auto;
  const help = hint ?? (maxLength ? `${String(value.length)} / ${String(maxLength)}` : undefined);
  return (
    <FieldShell label={label} hint={help} error={error} id={fid} {...(icon ? { icon } : {})}>
      <div className="nx-input nx-input--area" data-invalid={error ? 'true' : undefined}>
        <textarea
          id={fid}
          rows={rows}
          value={value}
          maxLength={maxLength}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fid}-err` : help ? `${fid}-hint` : undefined}
          onChange={(e) => onValue?.(e.target.value)}
          {...rest}
        />
      </div>
    </FieldShell>
  );
}

export function PasswordField(props: Omit<TextFieldProps, 'type' | 'end'>) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      {...props}
      type={shown ? 'text' : 'password'}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      end={
        <button
          type="button"
          className="nx-input__action"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          aria-pressed={shown}
        >
          <Icon name={shown ? 'eyeOff' : 'eye'} />
        </button>
      }
    />
  );
}

/** Numéro guinéen : 9 chiffres nationaux (6XX XX XX XX), valeur renvoyée au format E.164 (+224…). */
export function formatGnNational(digits: string): string {
  const d = digits.replace(/\D/g, '').slice(0, 9);
  return [d.slice(0, 3), d.slice(3, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean).join(' ');
}
export const gnE164 = (national: string) => `+224${national.replace(/\D/g, '')}`;
export const isGnMobile = (national: string) => /^6[0-9]{8}$/.test(national.replace(/\D/g, ''));

export function PhoneField({
  label = 'Numéro de téléphone',
  value,
  onValue,
  error,
  hint,
  autoFocus,
  id,
}: {
  label?: ReactNode;
  value: string;
  onValue: (national: string) => void;
  error?: string | null | undefined;
  hint?: ReactNode;
  autoFocus?: boolean;
  id?: string;
}) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell label={label} icon="phone" hint={hint} error={error} id={fid}>
      <div className="nx-input" data-invalid={error ? 'true' : undefined}>
        <span className="nx-input__prefix" aria-label="Guinée, indicatif +224">
          <span className="nx-flag" aria-hidden />
          <span aria-hidden>+224</span>
        </span>
        <input
          id={fid}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="6XX XX XX XX"
          value={formatGnNational(value)}
          onChange={(e) => onValue(e.target.value.replace(/\D/g, '').slice(0, 9))}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined}
          autoFocus={autoFocus}
        />
      </div>
    </FieldShell>
  );
}

/** Code à 6 chiffres (2FA, code d'invitation chiffré) : un seul champ, clavier numérique du téléphone. */
export function CodeField({
  label,
  value,
  onValue,
  error,
  hint,
  length = 6,
  autoFocus,
}: {
  label: ReactNode;
  value: string;
  onValue: (v: string) => void;
  error?: string | null | undefined;
  hint?: ReactNode;
  length?: number;
  autoFocus?: boolean;
}) {
  const fid = useId();
  const cells = Array.from({ length }, (_, i) => value[i] ?? '');
  return (
    <FieldShell label={label} hint={hint} error={error} id={fid}>
      <div className="nx-code" data-invalid={error ? 'true' : undefined}>
        <input
          id={fid}
          className="nx-code__input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={length}
          value={value}
          onChange={(e) => onValue(e.target.value.replace(/\D/g, '').slice(0, length))}
          aria-invalid={error ? true : undefined}
          autoFocus={autoFocus}
        />
        {cells.map((c, i) => (
          <span
            key={i}
            className="nx-code__cell nx-num"
            data-active={i === Math.min(value.length, length - 1) ? 'true' : undefined}
            aria-hidden
          >
            {c}
          </span>
        ))}
      </div>
    </FieldShell>
  );
}

/** Force indicative d'un mot de passe (longueur d'abord : D35, 15 caractères minimum). */
export function passwordLevel(pw: string, min: number): 0 | 1 | 2 | 3 | 4 {
  if (!pw) return 0;
  if (pw.length < min) return pw.length < min / 2 ? 1 : 2;
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return pw.length >= min + 5 || kinds >= 3 ? 4 : 3;
}

export function PasswordMeter({ value, min }: { value: string; min: number }) {
  const level = passwordLevel(value, min);
  const text = [
    `Au moins ${String(min)} caractères`,
    `Trop court : ${String(value.length)} / ${String(min)}`,
    `Encore ${String(min - value.length)} caractère(s)`,
    'Longueur suffisante',
    'Mot de passe solide',
  ][level];
  return (
    <div className="nx-stack nx-stack--sm" aria-live="polite">
      <div className="nx-meter" data-level={level} aria-hidden>
        <span />
        <span />
        <span />
        <span />
      </div>
      <p className="nx-field__hint">{text}</p>
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
}) {
  return (
    <label className="nx-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="nx-check__text">
        <strong>{label}</strong>
        {description && <span className="nx-subtle">{description}</span>}
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------- PIN
export function PinDots({
  length = 6,
  filled,
  state,
}: {
  length?: number;
  filled: number;
  state?: 'error' | 'ok';
}) {
  return (
    <div
      className="nx-pin__dots"
      data-state={state}
      role="img"
      aria-label={`${String(filled)} chiffre(s) sur ${String(length)}`}
    >
      {Array.from({ length }, (_, i) => (
        <span key={i} className="nx-pin__dot" data-filled={i < filled ? 'true' : undefined} />
      ))}
    </div>
  );
}

/**
 * Saisie du PIN : pavé 3 × 4 à grandes touches (pouce), clavier physique accepté (chiffres, Retour arrière).
 * Le PIN ne transite jamais par un champ texte visible ni par l'historique du navigateur.
 */
export function PinPad({
  length = 6,
  onComplete,
  disabled,
  error,
  resetKey,
}: {
  length?: number;
  onComplete: (pin: string) => void;
  disabled?: boolean;
  /** Change à chaque erreur : secoue les points et vide la saisie. */
  error?: number;
  resetKey?: unknown;
}) {
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  const done = useRef(onComplete);
  done.current = onComplete;

  useEffect(() => {
    setPin('');
  }, [resetKey]);
  useEffect(() => {
    if (!error) return;
    setPin('');
    setShake(true);
    if ('vibrate' in navigator) navigator.vibrate(120);
    const t = setTimeout(() => setShake(false), 420);
    return () => clearTimeout(t);
  }, [error]);

  const press = useCallback(
    (k: string) => {
      if (disabled) return;
      setPin((p) => {
        if (k === 'back') return p.slice(0, -1);
        if (p.length >= length) return p;
        const next = p + k;
        if (next.length === length) queueMicrotask(() => done.current(next));
        return next;
      });
    },
    [disabled, length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press]);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'];
  return (
    <div className="nx-pin" data-state={shake ? 'error' : undefined}>
      <PinDots length={length} filled={pin.length} />
      <div className="nx-pin__pad" role="group" aria-label="Pavé numérique">
        {keys.map((k, i) =>
          k === '' ? (
            <span key={i} className="nx-pin__key nx-pin__key--blank" aria-hidden />
          ) : (
            <button
              key={i}
              type="button"
              className={cx('nx-pin__key', k === 'back' && 'nx-pin__key--back')}
              onClick={() => press(k)}
              disabled={disabled || (k === 'back' && pin.length === 0)}
              aria-label={k === 'back' ? 'Effacer le dernier chiffre' : k}
            >
              {k === 'back' ? <Icon name="backspace" size={30} /> : k}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------- cartes, listes
export function Card({
  children,
  accent,
  flush,
  className,
  title,
  action,
}: {
  children: ReactNode;
  accent?: boolean;
  flush?: boolean;
  className?: string;
  title?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section
      className={cx('nx-card', accent && 'nx-card--accent', flush && 'nx-card--flush', className)}
    >
      {(title || action) && (
        <header className="nx-card__head">
          {title && <h2 className="nx-h2">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function ListItem({
  icon,
  title,
  subtitle,
  end,
  onClick,
  current,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  end?: ReactNode;
  onClick?: () => void;
  current?: boolean;
}) {
  const body = (
    <>
      {icon && <span className="nx-item__icon">{icon}</span>}
      <span className="nx-item__body">
        <span className="nx-item__title">{title}</span>
        {subtitle && <span className="nx-item__sub">{subtitle}</span>}
      </span>
      {end && <span className="nx-item__end">{end}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="nx-item" onClick={onClick} aria-current={current || undefined}>
      {body}
    </button>
  ) : (
    <div className="nx-item" aria-current={current || undefined}>
      {body}
    </div>
  );
}

// ------------------------------------------------------------- montants
export function Amount({
  value,
  tone,
  size,
}: {
  value: number | bigint;
  tone?: 'positive' | 'pending' | 'negative';
  size?: 'lg';
}) {
  return (
    <span className={cx('nx-amount', size === 'lg' && 'nx-amount--lg')} data-tone={tone}>
      {formatFg(fg(value))}
    </span>
  );
}

// ---------------------------------------------------------- états, badges
export type Tone = 'confirmed' | 'pending' | 'offline' | 'error' | 'neutral' | 'violet';
const TONE_ICON: Record<Tone, IconName> = {
  confirmed: 'checkCircle',
  pending: 'clock',
  offline: 'cloudOff',
  error: 'alertCircle',
  neutral: 'info',
  violet: 'sparkle',
};

export function Badge({
  tone,
  icon,
  children,
}: {
  tone: Tone;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className="nx-badge" data-tone={tone}>
      <Icon name={icon ?? TONE_ICON[tone]} />
      {children}
    </span>
  );
}

/** Vocabulaire officiel des états : Confirmé · En attente · Hors ligne. */
export function StatusBadge({ status }: { status: 'confirmed' | 'pending' | 'offline' }) {
  const text = { confirmed: 'Confirmé', pending: 'En attente', offline: 'Hors ligne' }[status];
  return <Badge tone={status}>{text}</Badge>;
}

/** Détail d'un envoi : Sur ce téléphone → Envoyée → Reçue → (À vérifier). « Reçue » = accusé du serveur. */
export type SendStep = 'local' | 'sent' | 'received' | 'review';
export function SendSteps({ step }: { step: SendStep }) {
  const order: SendStep[] = ['local', 'sent', 'received'];
  const labels: Record<SendStep, string> = {
    local: 'Sur ce téléphone',
    sent: 'Envoyée',
    received: 'Reçue',
    review: 'À vérifier',
  };
  const idx = step === 'review' ? 3 : order.indexOf(step);
  return (
    <div className="nx-steps" aria-label={`État : ${labels[step]}`}>
      {order.map((s, i) => (
        <span key={s} className="nx-row" style={{ gap: 6 }}>
          {i > 0 && <span className="nx-steps__sep" aria-hidden />}
          <span
            className="nx-steps__step"
            data-done={i < idx || undefined}
            data-current={i === idx || undefined}
          >
            {i < idx ? <Icon name="check" size={14} /> : null}
            {labels[s]}
          </span>
        </span>
      ))}
      {step === 'review' && (
        <>
          <span className="nx-steps__sep" aria-hidden />
          <span className="nx-steps__step" style={{ color: 'var(--nx-amber)' }}>
            <Icon name="alert" size={14} />
            {labels.review}
          </span>
        </>
      )}
    </div>
  );
}

export function ConnectionPill({ online }: { online: boolean }) {
  return (
    <span className="nx-conn" data-online={online} role="status">
      <span className="nx-conn__dot" aria-hidden />
      {online ? 'En ligne' : 'Hors ligne'}
    </span>
  );
}

export function Banner({
  tone,
  title,
  children,
  icon,
  action,
}: {
  tone: 'pending' | 'offline' | 'error' | 'confirmed' | 'info';
  title: ReactNode;
  children?: ReactNode;
  icon?: IconName;
  action?: ReactNode;
}) {
  const fallback: Record<typeof tone, IconName> = {
    pending: 'clock',
    offline: 'cloudOff',
    error: 'alertCircle',
    confirmed: 'checkCircle',
    info: 'info',
  };
  return (
    <div className="nx-banner" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="nx-banner__icon">
        <Icon name={icon ?? fallback[tone]} size={26} />
      </span>
      <span className="nx-banner__body">
        <span className="nx-banner__title">{title}</span>
        {children && <span className="nx-banner__text">{children}</span>}
      </span>
      {action}
    </div>
  );
}

export function EmptyState({
  icon = 'sparkle',
  title,
  children,
  action,
}: {
  icon?: IconName;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="nx-empty">
      <span className="nx-empty__icon">
        <Icon name={icon} />
      </span>
      <h3 className="nx-h2">{title}</h3>
      {children && <p className="nx-muted">{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({
  width = '100%',
  height = 18,
  radius,
}: {
  width?: number | string;
  height?: number;
  radius?: number;
}) {
  return (
    <span
      className="nx-skeleton"
      style={{ display: 'block', width, height, borderRadius: radius }}
      aria-hidden
    />
  );
}

export function Spinner({ label = 'Chargement' }: { label?: string }) {
  return (
    <span role="status" className="nx-row" style={{ gap: 10 }}>
      <span className="nx-spinner" aria-hidden />
      <span className="nx-sr-only">{label}</span>
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span className="nx-avatar" aria-hidden>
      {initials || '?'}
    </span>
  );
}

// ------------------------------------------------------ dialogue de confirmation
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Annuler',
  tone = 'default',
  icon = 'info',
  busy,
  confirmDisabled,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  icon?: IconName;
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="nx-dialog"
      data-tone={tone}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby="nx-dialog-title"
    >
      <div className="nx-dialog__panel">
        <span className="nx-dialog__icon">
          <Icon name={icon} size={28} />
        </span>
        <h2 className="nx-h2" id="nx-dialog-title">
          {title}
        </h2>
        {children && <div className="nx-muted">{children}</div>}
        <div className="nx-dialog__actions">
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            block
            size="lg"
            busy={busy}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
          <Button variant="secondary" block onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

// ------------------------------------------------------------------ toasts
interface ToastItem {
  id: number;
  tone: 'confirmed' | 'pending' | 'error' | 'info';
  text: string;
}
const ToastCtx = createContext<(tone: ToastItem['tone'], text: string) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((tone: ToastItem['tone'], text: string) => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-2), { id, tone, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 3800);
  }, []);
  const icons: Record<ToastItem['tone'], IconName> = {
    confirmed: 'checkCircle',
    pending: 'clock',
    error: 'alertCircle',
    info: 'info',
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="nx-toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="nx-toast" data-tone={t.tone}>
            <Icon name={icons[t.tone]} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------- segments, onglets
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="nx-segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="nx-tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={t.value === value}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------- navigation
export interface NavEntry {
  href: string;
  label: string;
  icon: IconName;
  count?: number;
}

export function BottomNav({ items, current }: { items: readonly NavEntry[]; current: string }) {
  return (
    <nav className="nx-bottomnav" aria-label="Navigation principale">
      {items.map((it) => (
        <a key={it.href} href={it.href} aria-current={current === it.href ? 'page' : undefined}>
          <Icon name={it.icon} />
          {it.label}
          {it.count ? <span className="nx-bottomnav__count">{it.count}</span> : null}
        </a>
      ))}
    </nav>
  );
}

export function Sidebar({
  groups,
  current,
  footer,
}: {
  groups: readonly { title?: string; items: readonly NavEntry[] }[];
  current: string;
  footer?: ReactNode;
}) {
  return (
    <aside className="nx-sidebar" aria-label="Navigation">
      <Logo size={20} />
      {groups.map((g, i) => (
        <div key={i} className="nx-sidebar__group">
          {g.title && <span className="nx-eyebrow">{g.title}</span>}
          {g.items.map((it) => (
            <a key={it.href} href={it.href} aria-current={current === it.href ? 'page' : undefined}>
              <Icon name={it.icon} />
              {it.label}
            </a>
          ))}
        </div>
      ))}
      {footer && <div className="nx-sidebar__foot">{footer}</div>}
    </aside>
  );
}

/** Compte à rebours (blocage après trop d'essais). */
export function useCountdown(seconds: number | null): number {
  const [left, setLeft] = useState(seconds ?? 0);
  const until = useMemo(() => (seconds ? Date.now() + seconds * 1000 : 0), [seconds]);
  useEffect(() => {
    if (!until) {
      setLeft(0);
      return;
    }
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [until]);
  return left;
}

export const formatDuration = (s: number) =>
  s >= 60
    ? `${String(Math.floor(s / 60))} min ${String(s % 60).padStart(2, '0')} s`
    : `${String(s)} s`;

// ------------------------------------------------------- service (Lot 1)
/** Indicateur chiffré (maquettes 064, 091) : libellé, montant, icône. */
export function Stat({
  label,
  value,
  icon,
  tone,
  hint,
}: {
  label: string;
  value: ReactNode;
  icon: IconName;
  tone?: 'positive' | 'pending' | 'negative' | undefined;
  hint?: ReactNode;
}) {
  return (
    <div className="nx-stat" data-tone={tone}>
      <span className="nx-stat__icon">
        <Icon name={icon} />
      </span>
      <span className="nx-stat__body">
        <span className="nx-stat__label">{label}</span>
        <span className="nx-stat__value nx-num">{value}</span>
        {hint && <span className="nx-stat__hint">{hint}</span>}
      </span>
    </div>
  );
}

/** Quantité (maquette 099) : boutons de 48 px, valeur lue par les lecteurs d'écran. */
export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  return (
    <span className="nx-stepper" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={`Retirer un · ${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        <Icon name="minus" />
      </button>
      <output aria-live="polite" className="nx-num">
        {value}
      </output>
      <button
        type="button"
        aria-label={`Ajouter un · ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        <Icon name="plus" />
      </button>
    </span>
  );
}

/** Filtres à compteur (maquette 096) : une pastille par état, avec le nombre d'éléments. */
export function Chips<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: readonly { value: T; label: string; count?: number; alert?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="nx-chips" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          aria-pressed={it.value === value}
          onClick={() => onChange(it.value)}
        >
          {it.label}
          {it.count !== undefined && it.count > 0 && (
            <span className="nx-chips__count" data-alert={it.alert || undefined}>
              {it.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** État d'une commande ou d'une ligne (maquette 096) : point de couleur + texte, jamais la couleur seule. */
export type StateTone = 'new' | 'progress' | 'ready' | 'done' | 'alert' | 'muted' | 'local';
export function StatePill({ tone, children }: { tone: StateTone; children: ReactNode }) {
  return (
    <span className="nx-state" data-tone={tone}>
      <span className="nx-state__dot" aria-hidden="true" />
      {children}
    </span>
  );
}
