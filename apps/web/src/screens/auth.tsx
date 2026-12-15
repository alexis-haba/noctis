// Connexion (maquettes 043, 161, 162), mot de passe oublié (042), double authentification du Super Admin.
import {
  Banner,
  Button,
  Checkbox,
  CodeField,
  ConfirmDialog,
  formatDuration,
  gnE164,
  Icon,
  isGnMobile,
  PasswordField,
  PhoneField,
  useCountdown,
  useToast,
} from '@noctis/ui';
import { renderSVG } from 'uqr';
import { useEffect, useRef, useState } from 'react';
import { api, ApiFailure, errorText } from '../lib/api.ts';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { lastPhone, useSession } from '../lib/session.tsx';
import { AuthLayout, SessionNote } from './layout.tsx';

const REASONS: Record<string, string> = {
  SESSION_ENDED: 'Votre session sur ce téléphone emprunté s’est terminée avec la soirée.',
  SESSION_REVOKED: 'Votre session a été fermée. Reconnectez-vous.',
  ACCOUNT_DISABLED: 'Ce compte est désactivé. Contactez le patron de l’établissement.',
};

/** Identifiants gardés en mémoire le temps de saisir le code 2FA (jamais stockés). */
let pendingMfa: { phone: string; password: string } | null = null;

export function phoneError(national: string, touched: boolean): string | null {
  if (!touched) return null;
  if (!national) return 'Saisissez votre numéro de téléphone.';
  if (!isGnMobile(national)) return 'Numéro guinéen à 9 chiffres, commençant par 6.';
  return null;
}

export function LoginScreen() {
  const { params } = useRoute();
  const online = useOnline();
  const s = useSession();
  const [phone, setPhone] = useState(lastPhone());
  const [password, setPassword] = useState('');
  const [borrowed, setBorrowed] = useState(params.get('emprunte') === '1');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedFor, setBlockedFor] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const left = useCountdown(blockedFor);
  const reason = params.get('raison');
  const enrolled = s.profiles.filter((p) => !p.lockedAt);

  const pErr = phoneError(phone, touched);
  const pwErr = touched && !password ? 'Saisissez votre mot de passe.' : null;

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!isGnMobile(phone) || !password) return;
    if (!online) {
      setError('Pas de connexion Internet : la connexion avec mot de passe exige le réseau.');
      return;
    }
    setBusy(true);
    try {
      const t = await s.login({ phone: gnE164(phone), password, borrowed });
      setPassword('');
      if (t.scope === 'mfa_setup') go('/2fa/configurer', { replace: true });
      else if (t.sessionKind === 'borrowed') go('/telephone-emprunte', { replace: true });
      else go('/apres-connexion', { replace: true });
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'MFA_REQUIRED') {
        pendingMfa = { phone: gnE164(phone), password };
        go('/2fa');
      } else if (err instanceof ApiFailure && err.code === 'TOO_MANY_ATTEMPTS') {
        const sec = Number(err.extra?.['retryAfterSeconds'] ?? 900);
        setBlockedFor(sec);
        setError(null);
      } else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      foot={
        <>
          <SessionNote />
          <button
            type="button"
            className="nx-link nx-row"
            style={{ gap: 8 }}
            onClick={() => setHelp(true)}
          >
            <Icon name="headset" />
            Besoin d’aide ?
          </button>
        </>
      }
    >
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Connexion</h1>
        <p className="nx-lead">Accédez à votre espace NOCTIS.</p>
      </header>

      {reason && REASONS[reason] && (
        <Banner tone="info" title="Session terminée">
          {REASONS[reason]}
        </Banner>
      )}
      {!online && (
        <Banner tone="offline" title="Hors ligne" icon="cloudOff">
          La connexion avec mot de passe exige Internet.
          {enrolled.length > 0 ? ' Vous pouvez déverrouiller votre session avec votre PIN.' : ''}
        </Banner>
      )}
      {left > 0 && (
        <Banner tone="pending" title="Trop de tentatives" icon="hourglass">
          Par sécurité, réessayez dans {formatDuration(left)}.
        </Banner>
      )}

      <form className="nx-stack nx-stack--lg" onSubmit={(e) => void submit(e)} noValidate>
        <PhoneField value={phone} onValue={setPhone} error={pErr} label="Téléphone" />
        <div className="nx-stack nx-stack--sm">
          <PasswordField
            label="Mot de passe"
            icon="lock"
            value={password}
            onValue={setPassword}
            autoComplete="current-password"
            error={pwErr ?? error}
          />
          <div className="nx-row" style={{ justifyContent: 'flex-end' }}>
            <a className="nx-link" href="#/mot-de-passe-oublie">
              Mot de passe oublié ?
            </a>
          </div>
        </div>
        <Checkbox
          checked={borrowed}
          onChange={setBorrowed}
          label="Téléphone emprunté"
          description="Ne pas mémoriser ce compte · session limitée à la soirée"
        />
        <Button type="submit" size="lg" block busy={busy} disabled={left > 0} iconEnd="arrowRight">
          Se connecter
        </Button>
        {!online && enrolled.length > 0 && (
          <Button variant="secondary" block icon="unlock" onClick={() => go('/deverrouiller')}>
            Déverrouiller avec mon PIN
          </Button>
        )}
      </form>

      <hr className="nx-divider" />
      <div className="nx-row nx-row--between nx-row--wrap">
        <strong>Première connexion ?</strong>
        <a className="nx-link" href="#/activer">
          Activer mon compte
        </a>
      </div>

      <ConfirmDialog
        open={help}
        icon="headset"
        title="Assistance"
        confirmLabel="J’ai compris"
        cancelLabel="Fermer"
        onConfirm={() => setHelp(false)}
        onCancel={() => setHelp(false)}
      >
        Le gérant principal ou le patron de votre établissement peut vous renvoyer une invitation,
        débloquer votre accès ou fermer une session restée ouverte sur un téléphone perdu.
      </ConfirmDialog>
    </AuthLayout>
  );
}

export function ForgotScreen() {
  const online = useOnline();
  const [phone, setPhone] = useState(lastPhone());
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pErr = phoneError(phone, touched);

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!isGnMobile(phone)) return;
    setBusy(true);
    try {
      await api('/auth/recovery', { body: { phone: gnE164(phone) } });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      back="/connexion"
      hero="none"
      foot={
        <div className="nx-item" style={{ maxWidth: 440 }}>
          <span className="nx-item__icon">
            <Icon name="headset" />
          </span>
          <span className="nx-item__body">
            <span className="nx-item__title" style={{ fontSize: 'var(--nx-fs-md)' }}>
              Numéro inaccessible ?
            </span>
            <span className="nx-item__sub">
              Le patron de votre établissement peut vous renvoyer une invitation.
            </span>
          </span>
        </div>
      }
    >
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Mot de passe oublié ?</h1>
        <p className="nx-lead">
          Entrez le numéro associé à votre compte. Un code vous sera envoyé par SMS.
        </p>
      </header>
      <form className="nx-stack nx-stack--lg" onSubmit={(e) => void submit(e)} noValidate>
        <PhoneField value={phone} onValue={setPhone} error={pErr} autoFocus />
        {error && (
          <Banner
            tone={online ? 'pending' : 'offline'}
            title={online ? 'Envoi impossible pour le moment' : 'Hors ligne'}
          >
            {online ? error : 'La récupération du compte exige Internet.'}
          </Banner>
        )}
        <Button type="submit" size="lg" block busy={busy} icon="send">
          Recevoir un code
        </Button>
        <a className="nx-link" href="#/connexion" style={{ justifySelf: 'center' }}>
          Retour à la connexion
        </a>
      </form>
    </AuthLayout>
  );
}

/** Super Admin : code à 6 chiffres de l'application d'authentification (D19). */
export function MfaScreen() {
  const s = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sent = useRef('');

  useEffect(() => {
    if (!pendingMfa) go('/connexion', { replace: true });
  }, []);

  function verify(value: string) {
    if (value.length !== 6 || !pendingMfa) return;
    sent.current = value;
    setBusy(true);
    setError(null);
    void s
      .login({ ...pendingMfa, borrowed: false, totp: code })
      .then(() => {
        pendingMfa = null;
        go('/plateforme', { replace: true });
      })
      .catch((e: unknown) => {
        setError(errorText(e));
        setCode('');
      })
      .finally(() => setBusy(false));
  }
  useEffect(() => {
    if (code.length === 6 && sent.current !== code) verify(code);
  }, [code]);

  return (
    <AuthLayout back="/connexion" hero="compact" foot={<SessionNote />}>
      <div className="nx-hero-icon nx-pop">
        <Icon name="shieldCheck" />
      </div>
      <header className="nx-stack nx-stack--sm nx-center">
        <h1 className="nx-title">Double authentification</h1>
        <p className="nx-lead">
          Saisissez le code à 6 chiffres affiché par votre application d’authentification.
        </p>
      </header>
      <CodeField
        label="Code de vérification"
        value={code}
        onValue={setCode}
        error={error}
        autoFocus
      />
      <Button size="lg" block busy={busy} disabled={code.length !== 6} onClick={() => verify(code)}>
        Vérifier
      </Button>
      <p className="nx-subtle nx-center">
        Compte de la plateforme : la double authentification est obligatoire.
      </p>
    </AuthLayout>
  );
}

/** Première connexion d'un compte de la plateforme : seule la configuration de la 2FA est permise. */
export function MfaSetupScreen() {
  const s = useSession();
  const toast = useToast();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!s.tokens) {
      go('/connexion', { replace: true });
      return;
    }
    void s
      .call<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', {})
      .then(setSetup)
      .catch((e: unknown) => setError(errorText(e)));
  }, []);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      await s.call('/auth/mfa/enable', { code });
      toast('confirmed', 'Double authentification activée');
      await s.logout();
    } catch (e) {
      setError(errorText(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout hero="compact" foot={<SessionNote />}>
      <header className="nx-stack nx-stack--sm">
        <span className="nx-eyebrow">Plateforme NOCTIS · Étape obligatoire</span>
        <h1 className="nx-title">Activer la double authentification</h1>
        <p className="nx-lead">
          Scannez ce code avec votre application d’authentification, puis saisissez le code à 6
          chiffres affiché.
        </p>
      </header>
      {setup ? (
        <div
          className="nx-qr nx-pop"
          dangerouslySetInnerHTML={{ __html: renderSVG(setup.otpauthUri, { border: 1 }) }}
        />
      ) : (
        !error && (
          <div
            className="nx-skeleton"
            style={{ width: 280, height: 280, margin: '0 auto', borderRadius: 20 }}
          />
        )
      )}
      {setup && (
        <p className="nx-subtle nx-center">
          Saisie manuelle :{' '}
          <strong className="nx-num">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</strong>
        </p>
      )}
      <CodeField label="Code de vérification" value={code} onValue={setCode} error={error} />
      <Button
        size="lg"
        block
        busy={busy}
        disabled={code.length !== 6}
        onClick={() => void enable()}
      >
        Activer et me reconnecter
      </Button>
    </AuthLayout>
  );
}
