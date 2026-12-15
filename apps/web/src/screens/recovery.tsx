// D38 : mot de passe oublié (maquette 042). Trois méthodes : SMS, e-mail vérifié, procédure assistée
// (lien remis en main propre par un responsable). Code à 6 chiffres : 5 min, usage unique, 5 essais,
// renvoi après 60 s. La réussite ferme toutes les sessions, sans toucher aux saisies en attente (D21).
import { DEFAULT_SECURITY_POLICY } from '@noctis/domain';
import {
  Banner,
  Button,
  CodeField,
  formatDuration,
  gnE164,
  Icon,
  isGnMobile,
  PasswordField,
  PasswordMeter,
  PhoneField,
  Segmented,
  useCountdown,
} from '@noctis/ui';
import { useEffect, useRef, useState } from 'react';
import { api, ApiFailure, errorText } from '../lib/api.ts';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { lastPhone } from '../lib/session.tsx';
import { phoneError } from './auth.tsx';
import { AuthLayout } from './layout.tsx';

type Channel = 'sms' | 'email';
interface Started {
  requestId: string;
  channel: Channel;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  simulated: boolean;
}

const METHODS = [
  { value: 'sms', label: 'Par SMS' },
  { value: 'email', label: 'Par e-mail' },
] as const;

function AssistedNote() {
  return (
    <div className="nx-item" style={{ maxWidth: 460 }}>
      <span className="nx-item__icon">
        <Icon name="users" />
      </span>
      <span className="nx-item__body">
        <span className="nx-item__title" style={{ fontSize: 'var(--nx-fs-md)' }}>
          Ni téléphone ni e-mail ?
        </span>
        <span className="nx-item__sub">
          Demandez la procédure assistée au patron : il vérifie votre identité en personne et vous
          remet un lien à usage unique.
        </span>
      </span>
    </div>
  );
}

function SimulatedNote({ channel }: { channel: Channel }) {
  return (
    <Banner tone="info" title="Mode démonstration" icon="info">
      {channel === 'sms' ? 'SMS simulé' : 'E-mail simulé'} : aucun message réel n’est envoyé. Le
      code est déposé dans le fichier local des messages simulés de l’ordinateur de démonstration.
    </Banner>
  );
}

/** Choix du nouveau mot de passe (après un code juste, ou avec le lien d'un responsable). */
function NewPassword({
  resetToken,
  onDone,
}: {
  resetToken: string;
  onDone: (sessionsClosed: number) => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const min = DEFAULT_SECURITY_POLICY.passwordMinLength;
  const pwErr = touched && password.length < min ? `Au moins ${String(min)} caractères.` : null;
  const cErr =
    touched && confirm !== password ? 'Les deux mots de passe ne correspondent pas.' : null;

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (password.length < min || confirm !== password) return;
    setBusy(true);
    try {
      const r = await api<{ sessionsClosed: number }>('/auth/recovery/complete', {
        body: { resetToken, password },
      });
      onDone(r.sessionsClosed);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="nx-stack nx-stack--lg" onSubmit={(e) => void submit(e)} noValidate>
      <div className="nx-stack nx-stack--sm">
        <PasswordField
          label="Nouveau mot de passe"
          icon="lock"
          value={password}
          onValue={setPassword}
          autoComplete="new-password"
          error={pwErr}
          autoFocus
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
        <Banner tone="error" title="Changement impossible">
          {error}
        </Banner>
      )}
      <Button type="submit" size="lg" block busy={busy} icon="key">
        Enregistrer le mot de passe
      </Button>
    </form>
  );
}

function Done({ closed }: { closed: number }) {
  return (
    <>
      <div className="nx-hero-icon nx-pop" data-tone="confirmed">
        <Icon name="checkCircle" />
      </div>
      <header className="nx-stack nx-stack--sm nx-center">
        <h1 className="nx-title">Mot de passe modifié</h1>
        <p className="nx-lead">
          {closed > 0
            ? 'Vos sessions ouvertes ont été fermées par sécurité.'
            : 'Aucune session n’était ouverte.'}{' '}
          Les saisies en attente restent sur vos téléphones et repartiront après la reconnexion.
        </p>
      </header>
      <Button
        size="lg"
        block
        icon="user"
        onClick={() => go('/connexion?raison=PASSWORD_CHANGED', { replace: true })}
      >
        Se connecter
      </Button>
    </>
  );
}

export function ForgotScreen() {
  const online = useOnline();
  const [channel, setChannel] = useState<Channel>('sms');
  const [phone, setPhone] = useState(lastPhone());
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<Started | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [closed, setClosed] = useState<number | null>(null);
  const [resendIn, setResendIn] = useState<number | null>(null);
  const [validFor, setValidFor] = useState<number | null>(null);
  const resendLeft = useCountdown(resendIn);
  const validLeft = useCountdown(validFor);
  const sent = useRef('');
  const pErr = phoneError(phone, touched);

  function apply(r: Started) {
    setStarted(r);
    setResendIn(r.resendAfterSeconds);
    setValidFor(r.expiresInSeconds);
    setCode('');
    setCodeError(null);
    sent.current = '';
  }

  async function start(e: { preventDefault(): void }) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!isGnMobile(phone)) return;
    setBusy(true);
    try {
      apply(await api<Started>('/auth/recovery', { body: { phone: gnE164(phone), channel } }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!started) return;
    setBusy(true);
    setCodeError(null);
    try {
      apply(
        await api<Started>('/auth/recovery/resend', { body: { requestId: started.requestId } }),
      );
    } catch (err) {
      setCodeError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function verify(value: string) {
    if (!started || value.length !== 6) return;
    sent.current = value;
    setBusy(true);
    setCodeError(null);
    void api<{ resetToken: string }>('/auth/recovery/verify', {
      body: { requestId: started.requestId, code: value },
    })
      .then((r) => setResetToken(r.resetToken))
      .catch((err: unknown) => {
        const remaining =
          err instanceof ApiFailure ? (err.extra?.['remaining'] as number | undefined) : undefined;
        setCodeError(
          remaining !== undefined
            ? `Code incorrect. ${String(remaining)} essai${remaining > 1 ? 's' : ''} restant${remaining > 1 ? 's' : ''}.`
            : errorText(err),
        );
        setCode('');
      })
      .finally(() => setBusy(false));
  }
  useEffect(() => {
    if (code.length === 6 && sent.current !== code) verify(code);
  }, [code]);

  if (closed !== null)
    return (
      <AuthLayout hero="compact">
        <Done closed={closed} />
      </AuthLayout>
    );

  if (resetToken)
    return (
      <AuthLayout hero="compact">
        <header className="nx-stack nx-stack--sm">
          <h1 className="nx-title">Nouveau mot de passe</h1>
          <p className="nx-lead">
            Choisissez un mot de passe d’au moins {DEFAULT_SECURITY_POLICY.passwordMinLength}{' '}
            caractères. Une phrase facile à retenir convient très bien.
          </p>
        </header>
        <NewPassword resetToken={resetToken} onDone={setClosed} />
      </AuthLayout>
    );

  if (started)
    return (
      <AuthLayout
        back="/mot-de-passe-oublie"
        hero="none"
        foot={<AssistedNote />}
        key={started.requestId}
      >
        <div className="nx-hero-icon nx-pop">
          <Icon name={started.channel === 'sms' ? 'phone' : 'send'} />
        </div>
        <header className="nx-stack nx-stack--sm nx-center">
          <h1 className="nx-title">Saisissez le code</h1>
          <p className="nx-lead">
            {started.channel === 'sms'
              ? 'Si ce numéro correspond à un compte NOCTIS, un code à 6 chiffres vient d’être envoyé par SMS.'
              : 'Si ce numéro correspond à un compte NOCTIS avec une adresse e-mail vérifiée, un code à 6 chiffres vient d’y être envoyé.'}
          </p>
        </header>
        {started.simulated && <SimulatedNote channel={started.channel} />}
        <CodeField
          label="Code reçu"
          value={code}
          onValue={setCode}
          error={codeError}
          hint={
            validLeft > 0
              ? `Valable encore ${formatDuration(validLeft)} · une seule utilisation`
              : 'Code expiré : demandez-en un nouveau.'
          }
          autoFocus
        />
        <Button
          size="lg"
          block
          busy={busy}
          disabled={code.length !== 6 || validLeft === 0}
          onClick={() => verify(code)}
        >
          Vérifier
        </Button>
        <Button
          variant="secondary"
          block
          icon="refresh"
          disabled={resendLeft > 0 || busy}
          onClick={() => void resend()}
        >
          {resendLeft > 0 ? `Renvoyer le code (${formatDuration(resendLeft)})` : 'Renvoyer le code'}
        </Button>
      </AuthLayout>
    );

  return (
    <AuthLayout back="/connexion" hero="none" foot={<AssistedNote />}>
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Mot de passe oublié ?</h1>
        <p className="nx-lead">
          {channel === 'sms'
            ? 'Entrez le numéro de votre compte. Un code vous sera envoyé par SMS.'
            : 'Entrez le numéro de votre compte. Un code sera envoyé à l’adresse e-mail vérifiée dans « Mon compte ».'}
        </p>
      </header>
      <form className="nx-stack nx-stack--lg" onSubmit={(e) => void start(e)} noValidate>
        <Segmented
          label="Recevoir le code"
          options={METHODS}
          value={channel}
          onChange={setChannel}
        />
        <PhoneField value={phone} onValue={setPhone} error={pErr} autoFocus />
        {(error || !online) && (
          <Banner
            tone={online ? 'error' : 'offline'}
            title={online ? 'Envoi impossible' : 'Hors ligne'}
          >
            {online ? error : 'La récupération du compte exige Internet.'}
          </Banner>
        )}
        <Button type="submit" size="lg" block busy={busy} icon="send" disabled={!online}>
          Recevoir un code
        </Button>
        <a className="nx-link" href="#/connexion" style={{ justifySelf: 'center' }}>
          Retour à la connexion
        </a>
      </form>
    </AuthLayout>
  );
}

/** Procédure assistée : lien à usage unique remis par un responsable (#/recuperer?code=…). */
export function RecoverLinkScreen() {
  const { params } = useRoute();
  const token = params.get('code') ?? '';
  const [closed, setClosed] = useState<number | null>(null);
  if (closed !== null)
    return (
      <AuthLayout hero="compact">
        <Done closed={closed} />
      </AuthLayout>
    );
  return (
    <AuthLayout back="/connexion" hero="compact">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Nouveau mot de passe</h1>
        <p className="nx-lead">
          Lien remis par votre responsable après vérification de votre identité. Il ne sert qu’une
          fois.
        </p>
      </header>
      {token ? (
        <NewPassword resetToken={token} onDone={setClosed} />
      ) : (
        <Banner tone="error" title="Lien incomplet">
          Ouvrez le lien complet remis par votre responsable, ou demandez-en un nouveau.
        </Banner>
      )}
    </AuthLayout>
  );
}
