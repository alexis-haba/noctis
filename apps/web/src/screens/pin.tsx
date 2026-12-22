// Activation par invitation (maquettes 042, 164), création du PIN (042), déverrouillage par PIN (162).
import { DEFAULT_COUNTRY, DEFAULT_SECURITY_POLICY, toE164, type PhoneValue } from '@noctis/domain';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Icon,
  ListItem,
  PasswordField,
  PasswordMeter,
  PhoneField,
  PinPad,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { api, ApiFailure, errorText } from '../lib/api.ts';
import { ROLE_LABEL } from '../lib/device.ts';
import { whenText } from '../lib/maintenance.ts';
import { reportNetwork, useOnline } from '../lib/online.ts';
import { outbox } from '../lib/outbox.ts';
import { go, useRoute } from '../lib/router.tsx';
import { useSession } from '../lib/session.tsx';
import { phoneError } from './auth.tsx';
import { AuthLayout, SessionNote } from './layout.tsx';
import { count, firstName, greeting } from '../lib/text.ts';

interface Preview {
  clubName: string;
  role: string;
  displayName: string | null;
  invitedBy: string | null;
  phoneRequired: boolean;
  phoneFixed: boolean;
  expiresAt: string;
  passwordMinLength: number;
}

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

export function ActivateScreen() {
  const { params } = useRoute();
  const s = useSession();
  const online = useOnline();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [phone, setPhone] = useState<PhoneValue>({ country: DEFAULT_COUNTRY, national: '' });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check(token: string) {
    setChecking(true);
    setCodeError(null);
    try {
      setPreview(
        await api<Preview>('/auth/invitation', { body: { invitationToken: token.trim() } }),
      );
    } catch (e) {
      setCodeError(
        e instanceof ApiFailure && e.offline
          ? 'Pas de connexion : l’activation exige Internet.'
          : errorText(e),
      );
    } finally {
      setChecking(false);
    }
  }
  // Lien d'invitation ouvert (y compris quand l'écran d'activation est déjà affiché).
  const linkCode = params.get('code');
  useEffect(() => {
    if (!linkCode) return;
    setCode(linkCode);
    void check(linkCode);
  }, [linkCode]);

  const min = preview?.passwordMinLength ?? DEFAULT_SECURITY_POLICY.passwordMinLength;
  const pwErr = touched && password.length < min ? `Au moins ${String(min)} caractères.` : null;
  const cErr =
    touched && confirm !== password ? 'Les deux mots de passe ne correspondent pas.' : null;
  // phoneFixed : le numéro est imposé par l'invitation et n'est pas révélé (0013) ; aucun champ à saisir.
  const askPhone = preview?.phoneRequired === true && !preview.phoneFixed;
  const pErr = askPhone ? phoneError(phone, touched) : null;

  async function activate(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (password.length < min || confirm !== password || (askPhone && !toE164(phone))) return;
    setBusy(true);
    try {
      await s.activate({
        invitationToken: code.trim(),
        password,
        ...(askPhone ? { phone: toE164(phone) ?? '' } : {}),
      });
      go('/pin/creer', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!preview)
    return (
      <AuthLayout back="/connexion" foot={<SessionNote />}>
        <header className="nx-stack nx-stack--sm">
          <h1 className="nx-title">Activer mon compte</h1>
          <p className="nx-lead">
            Saisissez le code reçu avec votre invitation, ou ouvrez directement le lien reçu.
          </p>
        </header>
        {!online && (
          <Banner tone="offline" title="Hors ligne">
            L’activation d’un compte exige Internet.
          </Banner>
        )}
        <form
          className="nx-stack nx-stack--lg"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length < 10) setCodeError('Code d’invitation incomplet.');
            else void check(code);
          }}
          noValidate
        >
          <TextField
            label="Code d’invitation"
            icon="key"
            value={code}
            onValue={setCode}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="nin_…"
            error={codeError}
            hint="Valable 72 h, à usage unique."
          />
          <Button type="submit" size="lg" block busy={checking}>
            Continuer
          </Button>
          <a className="nx-link" href="#/connexion" style={{ justifySelf: 'center' }}>
            Retour à la connexion
          </a>
        </form>
      </AuthLayout>
    );

  const first = firstName(preview.displayName ?? '');
  return (
    <AuthLayout back="/connexion" foot={<SessionNote />}>
      <header className="nx-stack nx-center" style={{ justifyItems: 'center' }}>
        <h1 className="nx-title">Mon invitation</h1>
        <Badge tone="violet" icon="building">
          {preview.clubName}
        </Badge>
        {first && (
          <p className="nx-h2">
            {greeting()} {first}
          </p>
        )}
      </header>
      <dl className="nx-kv nx-card">
        <dt>Rôle</dt>
        <dd>{ROLE_LABEL[preview.role] ?? preview.role}</dd>
        {preview.invitedBy && (
          <>
            <dt>Invité par</dt>
            <dd>{preview.invitedBy.replace(/\s*\(fictif\)/, '')}</dd>
          </>
        )}
        <dt>Valable jusqu’au</dt>
        <dd>{dateTime(preview.expiresAt)}</dd>
      </dl>
      <form className="nx-stack nx-stack--lg" onSubmit={(e) => void activate(e)} noValidate>
        {askPhone ? (
          <PhoneField value={phone} onValue={setPhone} error={pErr} />
        ) : (
          preview.phoneFixed && (
            <p className="nx-field__hint">
              Le numéro enregistré dans votre invitation sera utilisé, sans saisie supplémentaire.
            </p>
          )
        )}
        <div className="nx-stack nx-stack--sm">
          <PasswordField
            label="Mot de passe"
            icon="lock"
            value={password}
            onValue={setPassword}
            autoComplete="new-password"
            error={pwErr}
          />
          <PasswordMeter value={password} min={min} />
        </div>
        <PasswordField
          label="Confirmer le mot de passe"
          icon="lock"
          value={confirm}
          onValue={setConfirm}
          autoComplete="new-password"
          error={cErr}
        />
        {error && (
          <Banner tone="error" title="Activation impossible">
            {error}
          </Banner>
        )}
        <Button type="submit" size="lg" block busy={busy}>
          Activer et me connecter
        </Button>
      </form>
    </AuthLayout>
  );
}

export function PinCreateScreen() {
  const s = useSession();
  const toast = useToast();
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (s.ready && !s.tokens) go('/connexion', { replace: true });
    if (s.tokens?.sessionKind === 'borrowed') go('/telephone-emprunte', { replace: true });
  }, [s.ready, s.tokens]);

  async function complete(pin: string) {
    if (!first) {
      setFirst(pin);
      setMessage(null);
      return;
    }
    if (pin !== first) {
      setFirst(null);
      setErr((x) => x + 1);
      setMessage('Les deux codes ne correspondent pas. Recommencez.');
      return;
    }
    setBusy(true);
    try {
      await s.createPin(pin);
      setDone(true);
      toast('confirmed', 'Code PIN enregistré sur ce téléphone');
      setTimeout(() => go('/apres-connexion', { replace: true }), 900);
    } catch (e) {
      setFirst(null);
      setErr((x) => x + 1);
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <AuthLayout hero="compact">
        <div className="nx-stack nx-center" style={{ marginTop: 40 }}>
          <div className="nx-hero-icon nx-pop" style={{ color: 'var(--nx-mint)' }}>
            <Icon name="checkCircle" />
          </div>
          <h1 className="nx-title">Code PIN enregistré</h1>
          <p className="nx-lead">Il déverrouillera NOCTIS sur ce téléphone, même hors ligne.</p>
        </div>
      </AuthLayout>
    );

  return (
    <AuthLayout
      hero="compact"
      foot={
        <p className="nx-shield-note">
          <Icon name="lock" size={24} />
          Gardez ce code secret.
        </p>
      }
    >
      <header className="nx-stack nx-stack--sm" key={first ? 'confirm' : 'create'}>
        <span className="nx-eyebrow">Étape {first ? '2' : '1'} sur 2</span>
        <h1 className="nx-title nx-screen">
          {first ? 'Confirmez votre code PIN' : 'Créer mon code PIN'}
        </h1>
        <p className="nx-lead">
          {first
            ? 'Saisissez à nouveau les 6 mêmes chiffres.'
            : 'Choisissez 6 chiffres pour déverrouiller NOCTIS sur cet appareil.'}
        </p>
      </header>
      {message && (
        <p className="nx-field__error nx-center" role="alert" style={{ justifyContent: 'center' }}>
          <Icon name="alertCircle" size={20} />
          {message}
        </p>
      )}
      <PinPad onComplete={(p) => void complete(p)} error={err} resetKey={first} disabled={busy} />
    </AuthLayout>
  );
}

export function UnlockScreen() {
  const s = useSession();
  const online = useOnline();
  const [err, setErr] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const profile = s.profiles[0];
  // D65 : état local de CE compte seulement (dernier échange, saisies en attente) ; aucune donnée d'un autre.
  const [local, setLocal] = useState<{ last: number | null; pending: number } | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    if (s.ready && !profile) go('/connexion', { replace: true });
    if (profile?.lockedAt) setLocked(true);
  }, [s.ready, profile]);
  useEffect(() => {
    if (!profile) return;
    void Promise.all([
      outbox.lastContactOf(profile.accountId),
      outbox.unconfirmed({ accountId: profile.accountId }),
    ]).then(([last, pending]) => setLocal({ last, pending }));
  }, [profile?.accountId, online]);

  async function probe() {
    setProbing(true);
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      reportNetwork(r.ok);
    } catch {
      reportNetwork(false);
    } finally {
      setProbing(false);
    }
  }

  if (!profile) return null;
  const max = DEFAULT_SECURITY_POLICY.pinMaxFailures;

  async function complete(pin: string) {
    if (!profile) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await s.unlock(profile.accountId, pin);
      go(r.offline ? '/accueil' : '/apres-connexion', { replace: true });
    } catch (e) {
      setErr((x) => x + 1);
      if (e instanceof ApiFailure && e.code === 'PIN_LOCKED') setLocked(true);
      else if (e instanceof ApiFailure && e.code === 'PIN_INVALID') {
        const remaining = e.extra?.['remaining'];
        setMessage(
          typeof remaining === 'number'
            ? `PIN incorrect. Encore ${String(remaining)} essai${remaining > 1 ? 's' : ''} avant blocage.`
            : 'PIN incorrect.',
        );
      } else setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      hero="compact"
      foot={
        online ? (
          <a className="nx-link nx-row" href="#/connexion" style={{ gap: 8 }}>
            <Icon name="userSwap" />
            Changer de compte
          </a>
        ) : (
          <p className="nx-subtle">Connexion requise pour changer de compte</p>
        )
      }
    >
      <div className="nx-person">
        {!online && (
          <Badge tone="pending" icon="cloudOff">
            Hors ligne
          </Badge>
        )}
        <Avatar name={profile.displayName.replace(/\s*\(fictif\)/, '')} />
        <h1 className="nx-title" style={{ fontSize: 'var(--nx-fs-xl)' }}>
          {profile.displayName}
        </h1>
        {profile.subtitle && <p className="nx-muted">{profile.subtitle}</p>}
      </div>
      {locked ? (
        <div className="nx-stack nx-pop">
          <Banner tone="error" title="PIN bloqué" icon="lock">
            {max} erreurs successives. Connectez-vous avec votre mot de passe
            {online ? '' : ' dès le retour du réseau'} : vos saisies restent sur ce téléphone.
          </Banner>
          <Button size="lg" block disabled={!online} onClick={() => go('/connexion')}>
            Se connecter avec le mot de passe
          </Button>
        </div>
      ) : (
        <>
          {!online && local && (
            <section
              className="nx-stack nx-stack--sm"
              data-offline-state
              aria-label="Sans connexion"
            >
              <h2 className="nx-h2">Sans connexion</h2>
              <ListItem
                icon={<Icon name="clock" style={{ color: 'var(--nx-violet-300)' }} />}
                title="Dernière synchronisation"
                subtitle={
                  local.last
                    ? `À ${whenText(new Date(local.last).toISOString())}, sur ce téléphone`
                    : 'Aucune synchronisation sur ce téléphone'
                }
              />
              <ListItem
                icon={<Icon name="cloudUp" style={{ color: 'var(--nx-amber)' }} />}
                title={count(
                  local.pending,
                  'saisie en attente',
                  'saisies en attente',
                  'Aucune saisie en attente',
                )}
                subtitle={
                  local.pending
                    ? `Conservée${local.pending > 1 ? 's' : ''} ici : envoi automatique au retour du réseau.`
                    : 'Tout ce qui a été saisi ici est déjà parti.'
                }
              />
              <Button
                variant="ghost"
                block
                icon="refresh"
                busy={probing}
                onClick={() => void probe()}
              >
                Réessayer la connexion
              </Button>
            </section>
          )}
          <h2 className="nx-h2 nx-center">Déverrouiller ma session</h2>
          <div aria-live="assertive" style={{ minHeight: 24 }}>
            {message && (
              <p className="nx-field__error" style={{ justifyContent: 'center' }}>
                <Icon name="alertCircle" size={20} />
                {message}
              </p>
            )}
          </div>
          <PinPad onComplete={(p) => void complete(p)} error={err} disabled={busy} />
        </>
      )}
    </AuthLayout>
  );
}
