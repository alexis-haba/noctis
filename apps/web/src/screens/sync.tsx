// Écrans de l'étape 0.12 : Synchronisation (maquette 130), consignes de soirée (ancien mémo, D41),
// QR signé d'une saisie (afficher, lire et relayer), « Avant de se déconnecter » (maquette 169, droite).
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Icon,
  ListItem,
  SendSteps,
  TextAreaField,
  useToast,
  type IconName,
  Pagination,
  pageOf,
} from '@noctis/ui';
import {
  decodeQr,
  operationRescueCode,
  QrAssembler,
  scannedText,
  splitQr,
  type OpView,
} from '@noctis/sync';
import jsQR from 'jsqr';
import { useEffect, useRef, useState } from 'react';
import { renderSVG } from 'uqr';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { fgText, useService } from '../lib/service.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { RescueCard } from './rescue.tsx';
import { InstructionList, nightInstructions } from './instructions.tsx';
import { PendingStrip } from './service-ui.tsx';

const time = (ms: number | string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));

const STATUS_LABEL: Record<OpView['status'], string> = {
  local: 'Sur ce téléphone',
  sent: 'Envoyée',
  received: 'Reçue',
  review: 'À vérifier',
};
const STATUS_ICON: Record<OpView['status'], IconName> = {
  local: 'clock',
  sent: 'cloudUp',
  received: 'check',
  review: 'alert',
};
function describe(op: OpView): string {
  if (op.type === 'memo.create') {
    const raw = (op.env.payload as { body?: unknown }).body;
    const body = typeof raw === 'string' ? raw : '';
    return `Consigne · ${body.length > 34 ? `${body.slice(0, 33)}…` : body}`;
  }
  const label = OP_LABEL[op.type];
  if (op.type === 'order.create' || op.type === 'sale.direct') {
    const lines = (op.env.payload as { lines?: { qty?: number }[] }).lines ?? [];
    const n = lines.reduce((a, l) => a + (l.qty ?? 0), 0);
    return `${label ?? 'Commande'} · ${count(n, 'article', 'articles')}`;
  }
  if (op.type === 'payment.record' || op.type === 'money.transfer.declare') {
    const amount = (op.env.payload as { amountFg?: number }).amountFg ?? 0;
    return `${label ?? op.type} · ${new Intl.NumberFormat('fr-FR').format(amount)} FG`;
  }
  return label ?? 'Saisie';
}
const OP_LABEL: Record<string, string> = {
  'night.open': 'Ouverture de la soirée',
  'shift.open': 'Ouverture de caisse',
  'shift.handover': 'Relève du comptoir',
  'stock.count': 'Comptage du stock',
  'variance.review': 'Examen d’un écart',
  'quarantine.resolve': 'Traitement d’une quarantaine',
  'club.storeroom_mode': 'Mode d’approvisionnement',
  'club.remainder_mode': 'Mode du contrôle des restes',
  'stock.recount': 'Recomptage',
  'stock.takeover': 'Prise en charge du stock',
  'bottle.open': 'Ouverture d’une bouteille',
  'bottle.measure': 'Mesure d’une bouteille entamée',
  'bottle.transfer': 'Transfert d’une bouteille entamée',
  'bottle.loss': 'Perte sur une bouteille entamée',
  'stock.incident': 'Incident de stock',
  'stock.check_request': 'Contrôle demandé',
  'stock.takeover_bypass': 'Procédure exceptionnelle',
  'rule.set': 'Règle de gestion',
  'supplier.save': 'Fiche fournisseur',
  'packaging.save': 'Conditionnement',
  'supplier.invoice': 'Facture fournisseur',
  'supplier.invoice_event': 'Décision sur une facture fournisseur',
  'supplier.pay': 'Paiement fournisseur',
  'attachment.add': 'Justificatif',
  'stock.receive': 'Réception de stock',
  'damage.decide': 'Décision sur un dommage',
  'stock.variance_match': 'Rapprochement d’écarts de stock',
  'tab.transfer': 'Reprise ou déplacement de facture',
  'tab.unpaid': 'Qualification d’un impayé',
  'variance.assign': 'Traitement d’un écart confié',
  'shift.handover_reroute': 'Relève confiée à un autre entrant',
  'night.close_provisional': 'Clôture provisoire',
  'night.end_service': 'Fin du service',
  'order.create': 'Commande',
  'sale.direct': 'Vente directe',
  'line.decide': 'Décision du comptoir',
  'line.deliver': 'Remise des boissons',
  'line.serve': 'Acceptation et remise',
  'line.cancel': 'Annulation',
  'refund.pay': 'Remboursement versé',
  'line.cancel_request': 'Demande d’annulation',
  'line.cancel_decline': 'Refus d’annulation',
  'tab.share_request': 'Demande d’ajout à une facture',
  'tab.share_decide': 'Réponse à une demande d’ajout',
  'tab.share_record': 'Accord consigné par un gérant',
  'tab.share_withdraw': 'Retrait d’un accord',
  'rescue.declare': 'Déclaration par code',
  'payment.record': 'Encaissement',
  'money.transfer.declare': 'Remise d’argent',
  'money.transfer.confirm': 'Réception d’argent',
  'area.save': 'Espace',
  'night.planned_end': 'Fin prévue de la soirée',
  'club.planned_end': 'Heure de fin prévue',
  'favorite.set': 'Favoris',
  'table.save': 'Table',
  'mission.assign': 'Désignation',
};
const isPending = (o: OpView) => o.status === 'local' || o.status === 'sent';

/** Bandeaux d'état du moteur : lecture seule (D10), envoi seulement (révocation), PIN requis. */
function SyncBanners() {
  const sync = useSync();
  const s = useSession();
  if (sync.status === 'needs_pin')
    return (
      <Banner
        tone="pending"
        title="PIN requis pour vos saisies"
        icon="lock"
        action={
          <Button variant="ghost" icon="lock" onClick={() => s.lock()}>
            Saisir mon PIN
          </Button>
        }
      >
        Vos saisies sont protégées par votre PIN. Verrouillez puis déverrouillez la session pour les
        envoyer ou en ajouter.
      </Banner>
    );
  const st = sync.state;
  if (!st) return null;
  return (
    <>
      {sync.storageLow && (
        <Banner tone="pending" title="Stockage du téléphone presque plein" icon="alert">
          Libérez de l’espace (photos, vidéos) pour pouvoir continuer à saisir. Vos saisies déjà
          enregistrées sont conservées.
        </Banner>
      )}
      {st.mode === 'drain' && (
        <Banner tone="error" title="Nouvelles saisies bloquées" icon="shield">
          Cet appareil n’a plus accès au club. Les saisies en attente sont tout de même transmises,
          pour examen : rien n’est supprimé.
        </Banner>
      )}
      {st.mode !== 'drain' && st.readOnly && (
        <Banner tone="offline" title="Autorisation hors ligne expirée" icon="hourglass">
          Consultation et envoi seulement ; vos saisies sont conservées. La soirée n’est pas close
          pour autant : reconnectez-vous à Internet pour saisir à nouveau.
        </Banner>
      )}
    </>
  );
}

function OpRow({ op, onQr }: { op: OpView; onQr?: () => void }) {
  return (
    <li>
      <ListItem
        icon={
          <span data-tone={op.status} className="nx-op-icon">
            <Icon name={STATUS_ICON[op.status]} />
          </span>
        }
        title={describe(op)}
        subtitle={
          <>
            {STATUS_LABEL[op.status]} · {time(op.env.occurredAt)}
            {op.relayed ? ' · reçue par QR' : ''}
            {op.status === 'review' && op.message ? ` · ${op.message}` : ''}
          </>
        }
        end={
          onQr && isPending(op) && !op.relayed ? (
            <Button variant="ghost" icon="qr" onClick={onQr} aria-label="Afficher le QR">
              QR
            </Button>
          ) : undefined
        }
      />
    </li>
  );
}

/** Maquette 130 : état de la boîte d'envoi, saisies une à une, envoi automatique et « Réessayer ». */
export function SyncScreen() {
  const s = useGuard();
  const sync = useSync();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const st = sync.state;
  const pending = sync.items.filter(isPending);
  const received = sync.items.filter((o) => o.status === 'received');
  const review = sync.items.filter((o) => o.status === 'review');
  // Journal paginé localement ; les saisies pas encore reçues restent toujours en tête.
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const journal = [...pending, ...sync.items.filter((o) => !isPending(o))];
  const first = (s.me?.displayName ?? '').replace(/\s*\(fictif\)/, '').split(/\s+/)[0] ?? '';

  async function retry() {
    setBusy(true);
    const r = await sync.flush();
    setBusy(false);
    if (r?.error) toast('pending', 'Toujours hors ligne : vos saisies restent sur ce téléphone');
    else if (r)
      toast('confirmed', r.received ? 'Saisies reçues par le serveur' : 'Tout est à jour');
  }

  return (
    <AppShell title="Synchronisation">
      <span className="nx-eyebrow">
        {first}
        {sync.scope ? ` · ${sync.scope.clubName}` : ''}
      </span>
      <SyncBanners />
      {sync.status === 'off' ? (
        <EmptyState icon="cloudOff" title="Choisissez d’abord un club">
          La boîte d’envoi est propre à chaque club.
        </EmptyState>
      ) : (
        <>
          <div className="nx-sync-hero" data-tone={pending.length ? 'pending' : 'confirmed'}>
            <Icon name={pending.length ? 'cloudUp' : 'download'} size={30} />
            <strong>
              {pending.length
                ? `${count(pending.length, 'saisie', 'saisies')} à envoyer`
                : count(received.length, 'saisie reçue', 'saisies reçues')}
            </strong>
          </div>
          {sync.items.length > 0 && (
            <ul className="nx-list" aria-label="Mes saisies">
              {pageOf(journal, page, size).map((op) => (
                <OpRow
                  key={op.id}
                  op={op}
                  onQr={() => go(`/qr/afficher?id=${encodeURIComponent(op.id)}`)}
                />
              ))}
            </ul>
          )}
          {journal.length > 10 && (
            <Pagination
              page={Math.min(page, Math.max(1, Math.ceil(journal.length / size)))}
              size={size}
              total={journal.length}
              onPage={setPage}
              onSize={(n) => {
                setSize(n);
                setPage(1);
              }}
              noun={['saisie', 'saisies']}
            />
          )}
          {review.length > 0 && (
            <Banner
              tone="pending"
              title={`${count(review.length, 'saisie', 'saisies')} à vérifier`}
            >
              {review.length > 1
                ? 'Reçues par le serveur mais mises de côté pour examen par un responsable.'
                : 'Reçue par le serveur mais mise de côté pour examen par un responsable.'}{' '}
              Rien n’est supprimé.
            </Banner>
          )}
          {pending.length > 0 ? (
            <>
              <Banner tone="pending" title="Le serveur ne les a pas encore reçues." icon="alert" />
              <p className="nx-subtle nx-center">
                Envoi automatique au retour du réseau. Ne ressaisissez pas ces saisies.
              </p>
            </>
          ) : (
            <>
              <Banner tone="confirmed" title="Aucun envoi en attente" />
              {st?.lastContactAt && (
                <p className="nx-subtle nx-center">Dernière synchro à {time(st.lastContactAt)}</p>
              )}
            </>
          )}
          {sync.othersPending > 0 && (
            <Banner tone="info" title="Saisies d’une autre personne sur ce téléphone">
              {sync.othersPending > 1
                ? `${count(sync.othersPending, 'saisie', 'saisies')} d’un autre compte, chiffrées : elles partiront à sa prochaine connexion ici.`
                : `${count(sync.othersPending, 'saisie', 'saisies')} d’un autre compte, chiffrée : elle partira à sa prochaine connexion ici.`}
            </Banner>
          )}
          <div className="nx-stack">
            <Button
              size="lg"
              block
              icon="receipt"
              disabled={sync.status !== 'ready' || st?.readOnly === true || st?.mode === 'drain'}
              onClick={() => go('/memo')}
            >
              Nouveau mémo
            </Button>
            <Button
              variant="secondary"
              block
              icon="refresh"
              busy={busy}
              onClick={() => void retry()}
            >
              Réessayer
            </Button>
            <Button variant="ghost" block icon="qr" onClick={() => go('/qr/lire')}>
              Lire le QR d’un collègue
            </Button>
          </div>
        </>
      )}
    </AppShell>
  );
}

/** Consignes de soirée (D41, étape 1.9) : simple ou prioritaire, écrite même hors ligne, diffusée à l'équipe. */
export function MemoScreen() {
  useGuard();
  const sync = useSync();
  const toast = useToast();
  const snap = useService().snap;
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const night = snap?.night ?? null;
  // D41 : consigne prioritaire réservée aux responsables (vérifié par le serveur).
  const canPrioritize =
    snap?.me.role !== undefined && snap.me.role !== null && snap.me.role !== 'waiter';
  const list = night ? nightInstructions(sync.feed, night) : [...sync.feed].reverse();

  async function save(e: { preventDefault(): void }) {
    e.preventDefault();
    const text = body.trim();
    if (!text) {
      setError('Écrivez la consigne avant de l’enregistrer.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sync.captureMemo(text, {
        ...(night ? { nightId: night.id } : {}),
        ...(priority && canPrioritize ? { priority: true } : {}),
      });
      setBody('');
      setPriority(false);
      toast('pending', 'Consigne sur ce téléphone, en attente d’envoi');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Consignes">
      <header className="nx-stack nx-stack--sm">
        <span className="nx-eyebrow">{night ? night.label : (sync.scope?.clubName ?? '')}</span>
        <h1 className="nx-title">Consignes de soirée</h1>
        <p className="nx-lead">
          Visibles par toute l’équipe. Une consigne est enregistrée sur ce téléphone, même sans
          réseau, puis envoyée automatiquement. Elle ne se modifie pas : écrivez-en une nouvelle.
        </p>
      </header>
      <SyncBanners />
      <Card>
        <form className="nx-stack" onSubmit={(e) => void save(e)} noValidate>
          <TextAreaField
            label="Consigne"
            value={body}
            onValue={setBody}
            maxLength={280}
            rows={4}
            error={error}
            placeholder="Ex. : fût de bière à changer au Bar 2 avant 23 h"
          />
          {canPrioritize && (
            <Checkbox
              checked={priority}
              onChange={setPriority}
              label="Consigne prioritaire"
              description="Affichée en tête de l’accueil de chacun pendant la soirée."
            />
          )}
          <Button
            type="submit"
            size="lg"
            block
            busy={busy}
            icon="check"
            disabled={sync.status !== 'ready'}
          >
            Enregistrer la consigne
          </Button>
        </form>
      </Card>
      <PendingStrip types={['memo.create']} />
      <Card title={night ? 'Consignes de cette soirée' : 'Consignes reçues'}>
        {list.length === 0 ? (
          <EmptyState icon="clipboard" title="Aucune consigne pour l’instant" />
        ) : (
          <InstructionList feed={list} />
        )}
      </Card>
    </AppShell>
  );
}

/** QR d'une saisie en attente : un collègue le lit et la transmet ; elle ne sera enregistrée qu'une fois. */
export function QrShowScreen() {
  useGuard();
  const sync = useSync();
  const { params } = useRoute();
  const id = params.get('id') ?? '';
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [part, setPart] = useState(0);
  const [full, setFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const op = sync.items.find((o) => o.id === id);
  useEffect(() => {
    sync
      .qrFor(id)
      .then(async (t) => {
        setQr(t);
        const signed = decodeQr(t);
        // D51 : le code ne dépend que de l'identité de la saisie (calculé à l'identique par le serveur).
        if (signed) setCode(await operationRescueCode(signed.env.clubId, signed.env.id));
      })
      .catch(() => setError('Saisie introuvable sur ce téléphone.'));
  }, [id, sync.status]);
  const parts = qr ? splitQr(qr, id) : [];
  const shown = parts[Math.min(part, parts.length - 1)] ?? null;
  // D45 : plein écran, fond blanc, luminosité maximale demandée quand le navigateur le permet (écran allumé).
  useEffect(() => {
    if (!full) return;
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Partial<Navigator>;
    const root = document.documentElement as Partial<HTMLElement>;
    void nav.wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => undefined);
    void root.requestFullscreen?.().catch(() => undefined);
    return () => {
      void lock?.release().catch(() => undefined);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [full]);

  return (
    <AppShell title="QR de la saisie">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Transmettre par QR</h1>
        <p className="nx-lead">
          Montrez ce code à un gérant connecté : il transmettra cette saisie à votre place. Elle ne
          sera enregistrée qu’une fois, même si votre téléphone l’envoie aussi.
        </p>
      </header>
      {error ? (
        <Banner tone="error" title="QR indisponible">
          {error}
        </Banner>
      ) : (
        <Card>
          <div className="nx-stack" style={{ alignItems: 'center' }}>
            {shown && (
              <div
                className="nx-qr nx-qr--large"
                role="img"
                aria-label={
                  parts.length > 1
                    ? `QR signé de la saisie, partie ${String(part + 1)} sur ${String(parts.length)}`
                    : 'QR signé de la saisie'
                }
                data-qr={qr ?? ''}
                data-part={shown}
                dangerouslySetInnerHTML={{ __html: renderSVG(shown, { border: 2 }) }}
              />
            )}
            {parts.length > 1 && (
              <div className="nx-row" style={{ gap: 12 }}>
                <Button
                  variant="secondary"
                  icon="arrowLeft"
                  disabled={part === 0}
                  onClick={() => setPart((p) => p - 1)}
                >
                  Précédent
                </Button>
                <strong className="nx-num">
                  {part + 1} / {parts.length}
                </strong>
                <Button
                  variant="secondary"
                  iconEnd="arrowRight"
                  disabled={part >= parts.length - 1}
                  onClick={() => setPart((p) => p + 1)}
                >
                  Suivant
                </Button>
              </div>
            )}
            {code && (
              <div className="nx-stack nx-stack--sm" style={{ alignItems: 'center' }}>
                <span className="nx-eyebrow">Code de secours</span>
                <span className="nx-rescue" data-rescue={code}>
                  {code}
                </span>
              </div>
            )}
            {qr && (
              <Button block size="lg" icon="expand" onClick={() => setFull(true)}>
                Agrandir en plein écran
              </Button>
            )}
            {op && (
              <>
                <strong>{describe(op)}</strong>
                <SendSteps step={op.status} />
              </>
            )}
            <p className="nx-subtle nx-center">
              Signé par ce téléphone : un code modifié est refusé.
            </p>
          </div>
        </Card>
      )}
      <Button
        variant="secondary"
        block
        icon="arrowLeft"
        onClick={() => go('/envois', { back: true })}
      >
        Retour aux envois
      </Button>
      {full && shown && (
        <div className="nx-qrfull" role="dialog" aria-modal="true" aria-label="QR en plein écran">
          <div dangerouslySetInnerHTML={{ __html: renderSVG(shown, { border: 4 }) }} />
          {parts.length > 1 && (
            <div className="nx-row" style={{ gap: 12, justifyContent: 'center' }}>
              <button type="button" disabled={part === 0} onClick={() => setPart((p) => p - 1)}>
                Précédent
              </button>
              <strong className="nx-num">
                Partie {part + 1} / {parts.length}
              </strong>
              <button
                type="button"
                disabled={part >= parts.length - 1}
                onClick={() => setPart((p) => p + 1)}
              >
                Suivant
              </button>
            </div>
          )}
          {code && <span className="nx-qrfull__code">{code}</span>}
          <span className="nx-qrfull__hint">Montez la luminosité de l’écran au maximum.</span>
          <button type="button" onClick={() => setFull(false)}>
            Fermer
          </button>
        </div>
      )}
    </AppShell>
  );
}

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/** Lecture d'un QR de saisie : caméra (BarcodeDetector, sinon jsQR) ou collage du texte. */
export function QrScanScreen() {
  useGuard();
  const sync = useSync();
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<'off' | 'on' | 'denied'>('off');
  const [text, setText] = useState('');
  const [result, setResult] = useState<{
    tone: 'confirmed' | 'pending' | 'error';
    title: string;
    text: string;
  } | null>(null);
  const handled = useRef(new Set<string>());
  const assembler = useRef(new QrAssembler());

  async function submit(raw: string) {
    const piece = scannedText(raw);
    if (!piece || handled.current.has(piece)) return;
    handled.current.add(piece);
    // D45 : QR découpé — les morceaux s'assemblent dans n'importe quel ordre.
    const got = assembler.current.push(piece);
    if (got && 'total' in got) {
      setResult({
        tone: 'pending',
        title: `Partie lue : ${String(got.got)} sur ${String(got.total)}`,
        text: 'Lisez les autres parties du même QR, dans n’importe quel ordre.',
      });
      return;
    }
    const value = got?.done ?? piece;
    // D34 : demande de code d’accord (hors ligne) — le responsable voit l’opération exacte.
    if (value.startsWith('NXA:')) {
      go(`/accords/code?d=${encodeURIComponent(value)}`);
      return;
    }
    const r = await sync.relay(value);
    const map = {
      stored: {
        tone: 'confirmed',
        title: 'Saisie récupérée',
        text: 'Signature vérifiée. Elle part avec vos envois ; le serveur ne l’enregistrera qu’une fois.',
      },
      duplicate: {
        tone: 'pending',
        title: 'Déjà lue',
        text: 'Cette saisie est déjà sur ce téléphone : elle ne sera pas comptée deux fois.',
      },
      invalid: {
        tone: 'error',
        title: 'QR refusé',
        text: 'Code illisible ou modifié : la signature du téléphone d’origine ne correspond pas.',
      },
      other_club: {
        tone: 'error',
        title: 'Autre club',
        text: 'Cette saisie appartient à un autre club.',
      },
      unknown_device: {
        tone: 'error',
        title: 'Téléphone inconnu',
        text: 'Le téléphone d’origine n’est pas encore connu ici. Réessayez avec du réseau.',
      },
    } as const;
    const m = map[r.status];
    setResult({ ...m });
    toast(
      m.tone === 'confirmed' ? 'confirmed' : m.tone === 'pending' ? 'pending' : 'error',
      m.title,
    );
  }

  useEffect(() => {
    if (camera !== 'on') return;
    let stream: MediaStream | null = null;
    let timer = 0;
    const ctl = { stop: false };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
      } catch {
        setCamera('denied');
        return;
      }
      const v = video.current;
      if (!v || ctl.stop) return;
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      const detector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
      const canvas = document.createElement('canvas');
      const tick = async () => {
        if (ctl.stop || !v.videoWidth) {
          timer = window.setTimeout(() => void tick(), 250);
          return;
        }
        let found: string | null = null;
        if (detector) found = (await detector.detect(v).catch(() => []))[0]?.rawValue ?? null;
        else {
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            found = jsQR(img.data, img.width, img.height)?.data ?? null;
          }
        }
        if (found) await submit(found);
        timer = window.setTimeout(() => void tick(), 300);
      };
      void tick();
    })();
    return () => {
      ctl.stop = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera]);

  return (
    <AppShell title="Lire un QR">
      <header className="nx-stack nx-stack--sm">
        <h1 className="nx-title">Lire le QR d’un collègue</h1>
        <p className="nx-lead">
          Sa saisie est vérifiée sur ce téléphone, même sans réseau, puis transmise avec vos envois.
        </p>
      </header>
      <SyncBanners />
      {result && (
        <Banner tone={result.tone} title={result.title}>
          {result.text}
        </Banner>
      )}
      <Card title="Caméra">
        {camera === 'on' ? (
          <div className="nx-stack">
            <video ref={video} className="nx-video" muted playsInline aria-label="Caméra" />
            <Button variant="secondary" block icon="x" onClick={() => setCamera('off')}>
              Arrêter la caméra
            </Button>
          </div>
        ) : (
          <div className="nx-stack">
            {camera === 'denied' && (
              <Banner tone="error" title="Caméra indisponible">
                Autorisez la caméra dans le navigateur, ou collez le contenu du QR ci-dessous.
              </Banner>
            )}
            <Button
              block
              icon="qr"
              disabled={sync.status !== 'ready'}
              onClick={() => setCamera('on')}
            >
              Scanner un QR
            </Button>
          </div>
        )}
      </Card>
      <Card title="Ou coller le contenu du QR">
        <form
          className="nx-stack"
          onSubmit={(e) => {
            e.preventDefault();
            handled.current.delete(scannedText(text));
            void submit(text);
          }}
        >
          <TextAreaField
            label="Contenu (commence par NX2: ou NX1:)"
            value={text}
            onValue={setText}
            rows={3}
          />
          <Button
            type="submit"
            variant="secondary"
            block
            disabled={!text.trim() || sync.status !== 'ready'}
          >
            Vérifier et récupérer
          </Button>
        </form>
      </Card>
      <RescueCard />
    </AppShell>
  );
}

/** Maquette 169, droite : déconnexion demandée alors que des saisies attendent leur envoi. */
export function BeforeLogoutScreen() {
  const s = useSession();
  const sync = useSync();
  const online = useOnline();
  const pending = sync.items.filter(isPending);
  const borrowed = s.tokens?.sessionKind === 'borrowed';
  // Argent encore au nom de la personne : se déconnecter ne le remet à personne (D6, D33).
  const position = useService().snap?.position;
  const held = position?.heldFg ?? 0;
  const transit = position?.inTransitFg ?? 0;
  useEffect(() => {
    if (s.ready && !s.tokens) go('/connexion', { replace: true });
  }, [s.ready, s.tokens]);

  return (
    <main className="nx-page nx-screen">
      <div className="nx-row nx-row--between">
        <Button
          variant="ghost"
          icon="arrowLeft"
          aria-label="Retour"
          onClick={() => go('/envois', { back: true })}
        />
        {!(online && !s.offline) && (
          <Badge tone="pending" icon="wifiOff">
            Hors ligne
          </Badge>
        )}
      </div>
      <h1 className="nx-title">Avant de se déconnecter</h1>
      <div className="nx-hero-icon nx-pop" data-tone="pending">
        <Icon name={pending.length > 0 ? 'cloudOff' : 'wallet'} />
      </div>
      {held > 0 && (
        <Banner tone="pending" title={`${fgText(held)} à remettre`} icon="wallet">
          Cet argent reste à votre nom après la déconnexion, jusqu’à sa remise au gérant et son
          comptage.
        </Banner>
      )}
      {transit > 0 && (
        <Banner tone="pending" title={`${fgText(transit)} en transit`} icon="hourglass">
          Remise déclarée, pas encore comptée par le gérant : elle reste à votre nom d’ici là.
        </Banner>
      )}
      {held > 0 && (
        <Button size="lg" block icon="wallet" onClick={() => go('/argent')}>
          Remettre l’argent au gérant
        </Button>
      )}
      {pending.length > 0 && (
        <>
          <Banner
            tone="pending"
            title={`${count(pending.length, 'saisie', 'saisies')} en attente`}
            icon="alertCircle"
          />
          <ul className="nx-list">
            {pending.map((op) => (
              <OpRow key={op.id} op={op} />
            ))}
          </ul>
          <p className="nx-lead">
            Ces saisies sont encore sur ce téléphone. Reconnectez-vous à Internet pour les envoyer.
          </p>
        </>
      )}
      <div className="nx-stack">
        {borrowed ? (
          <Button size="lg" block icon="qr" onClick={() => go('/envois')}>
            Transmettre par QR à un gérant
          </Button>
        ) : (
          <Button size="lg" block icon="lock" onClick={() => s.lock()}>
            Verrouiller maintenant
          </Button>
        )}
        <Button variant="secondary" block onClick={() => go('/accueil', { back: true })}>
          Retour au service
        </Button>
        <Button variant="danger" block icon="logout" onClick={() => void s.logout()}>
          Se déconnecter quand même
        </Button>
      </div>
      <p className="nx-subtle nx-center nx-row" style={{ justifyContent: 'center', gap: 8 }}>
        <Icon name="info" size={18} />
        {borrowed
          ? 'Elles restent chiffrées ici et partiront à votre prochaine connexion sur ce téléphone.'
          : 'Les données restent protégées par votre PIN.'}
      </p>
    </main>
  );
}
