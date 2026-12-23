// D34 · parcours complet de l'accord nominatif :
//  - sélecteur d'accord (moi-même, demande à distance, code du responsable lu par QR) ;
//  - écran « Accords » du responsable : demandes à décider (contenu exact), mes demandes, historique ;
//  - génération du code sur le téléphone du responsable, même hors ligne, pour le contenu exact lu par QR.
// Le serveur décide de tout : une opération ne part qu'avec un accord enregistré (jamais implicite).
import type { OperationEnvelope, OperationType, Payload } from '@noctis/domain';
import { APPROVAL_KEYS, type ApprovalView, type ServiceSnapshot } from '@noctis/sync';
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  EmptyState,
  ListItem,
  Segmented,
  Tabs,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import { uuidv7 } from '../lib/device.ts';
import { useOnline } from '../lib/online.ts';
import { go, useRoute } from '../lib/router.tsx';
import { fgText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { useSync } from '../lib/sync.tsx';
import { plainName } from '../lib/text.ts';
import { OUTCOMES } from './cancel-approve.tsx';
import { AppShell, useGuard } from './home.tsx';
import { PageHead, WithSnap } from './service-ui.tsx';

type Key = keyof typeof APPROVAL_KEYS;
export const keyLabel = (k: string): string =>
  k in APPROVAL_KEYS ? APPROVAL_KEYS[k as Key] : 'Accord';

// ------------------------------------------------------------------------------ contenu exact lisible

/** Ce que le responsable autorise, lu dans l'opération elle-même (jamais un résumé saisi à part). */
export function describeTarget(
  snap: ServiceSnapshot | null,
  type: string,
  payload: Record<string, unknown>,
  known?: { name: string; unitFg: number },
  summary?: string[],
): { title: string; lines: string[] } {
  const str = (v: unknown, d: string) => (typeof v === 'string' && v !== '' ? v : d);
  const line = (id: unknown) => snap?.lines.find((l) => l.lineId === id);
  if (type === 'line.cancel') {
    const l = line(payload['lineId']);
    const qty = Number(payload['qty'] ?? 0);
    const out = OUTCOMES.find((o) => o.value === payload['outcome']);
    const refunds = (payload['refunds'] as { amountFg: number }[] | undefined) ?? [];
    const refund = refunds.reduce((a, r) => a + r.amountFg, 0);
    return {
      title: `Annulation · ${String(qty)} × ${l?.name ?? known?.name ?? 'article'}`,
      lines: [
        ...(out ? [`Devenir : ${out.label}`] : []),
        ...(l || known
          ? [
              `Valeur : ${fgText(qty * (l ? l.unitPriceFg - l.unitDiscountFg : (known?.unitFg ?? 0)))}`,
            ]
          : []),
        ...(refund > 0 ? [`Remboursement : ${fgText(refund)}`] : []),
        `Motif : ${str(payload['reason'], '—')}`,
      ],
    };
  }
  if (type === 'credit.grant') {
    const alloc = (payload['allocations'] as { amountFg: number }[] | undefined) ?? [];
    return {
      title: `Crédit · ${str(payload['customerName'], 'client')}`,
      lines: [`Montant : ${fgText(alloc.reduce((a, x) => a + x.amountFg, 0))}`],
    };
  }
  if (type === 'order.create' || type === 'sale.direct') {
    const ls = (payload['lines'] as { qty: number; unitDiscountFg?: number }[] | undefined) ?? [];
    const disc = ls.reduce((a, x) => a + x.qty * (x.unitDiscountFg ?? 0), 0);
    return {
      title: type === 'order.create' ? 'Commande avec remise' : 'Vente avec remise',
      lines: [`Remise totale : ${fgText(disc)}`],
    };
  }
  if (type === 'stock.recount')
    return {
      title: 'Correction d’une saisie de comptage',
      lines: [...(summary ?? []), `Motif : ${str(payload['reason'], '—')}`],
    };
  if (type === 'stock.variance_match')
    return {
      title: 'Transfert oublié entre deux emplacements',
      lines: [...(summary ?? []), `Motif : ${str(payload['reason'], '—')}`],
    };
  return { title: type, lines: [] };
}

// ------------------------------------------------------------------------------ QR « NXA » (hors ligne)

const NXA = 'NXA:';
const b64 = (t: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(t)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64 = (t: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
  );

interface CodeRequest {
  key: string;
  approver: string;
  env: OperationEnvelope;
}
export const encodeCodeRequest = (r: CodeRequest) => NXA + b64(JSON.stringify(r));
export function decodeCodeRequest(text: string): CodeRequest | null {
  if (!text.startsWith(NXA)) return null;
  try {
    const r = JSON.parse(unb64(text.slice(NXA.length))) as CodeRequest;
    return typeof r.key === 'string' && typeof r.approver === 'string' && r.env.id ? r : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------ sélecteur d'accord

export type Auth =
  | { mode: 'own'; by: string }
  | { mode: 'confirmation'; by: string }
  | { mode: 'code'; by: string; code: string };
type Mode = 'own' | 'remote' | 'code';

/**
 * D34 : accord nominatif pour UNE opération. `run` envoie l'opération (moi-même, code) ou la demande
 * (à distance) ; renvoie ce qui s'est passé pour le message à l'utilisateur.
 */
export function useAuthorization(
  permissionKey: string | null,
  amountFg = 0,
  ownOnly = false,
  /** La personne ne peut pas s'autoriser elle-même (ex. recompter son propre comptage). */
  excludeSelf = false,
) {
  const svc = useService();
  const sync = useSync();
  const online = useOnline();
  const snap = svc.snap as ServiceSnapshot;
  const me = snap.me;
  const fromServer = permissionKey ? snap.approvers?.[permissionKey] : undefined;
  const approvers =
    fromServer ?? snap.staff.filter((s) => s.role === 'owner' || s.role === 'partner');
  // Délégation (D34) : la liste vient des droits effectifs calculés par le serveur.
  const self = !excludeSelf && approvers.some((a) => a.memberId === me.memberId);
  const others = ownOnly ? [] : approvers.filter((a) => a.memberId !== me.memberId);
  const [mode, setMode] = useState<Mode>(self ? 'own' : 'remote');
  const [by, setBy] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState<OperationEnvelope | null>(null);
  const approver = by || others[0]?.memberId || '';
  const approverName = plainName(
    others.find((a) => a.memberId === approver)?.name ?? 'le responsable',
  );

  useEffect(() => {
    setMode(self ? 'own' : 'remote');
    setBy('');
    setCode('');
    setNote('');
    setDraft(null);
  }, [permissionKey]);

  const problem: string | null = !permissionKey
    ? null
    : mode === 'own'
      ? self
        ? null
        : ownOnly
          ? 'Ce cas réunit deux accords : un responsable habilité doit valider lui-même.'
          : 'Vous ne pouvez pas autoriser vous-même.'
      : !approver
        ? 'Aucun responsable habilité à autoriser.'
        : mode === 'remote' && !online
          ? 'Hors ligne : la demande ne peut pas partir. Utilisez un code du responsable.'
          : mode === 'code' && !draft
            ? `Affichez le QR pour ${approverName}.`
            : mode === 'code' && !/^[0-9]{6}$/.test(code)
              ? `Saisissez le code à 6 chiffres de ${approverName}.`
              : null;

  /** Prépare l'opération (contenu figé) et montre son QR au responsable. */
  async function showQr<T extends OperationType>(type: T, build: (a: Auth) => Payload<T>) {
    if (draft) await sync.discard(draft.id);
    const env = await sync.prepare(type, build({ mode: 'code', by: approver, code: '000000' }));
    setDraft(env);
  }

  async function run<T extends OperationType>(
    type: T,
    build: (a: Auth) => Payload<T>,
  ): Promise<'sent' | 'requested'> {
    if (!permissionKey || problem) throw new Error(problem ?? 'Accord incomplet');
    if (mode === 'own') {
      await svc.capture(type, build({ mode: 'own', by: me.memberId }));
      return 'sent';
    }
    if (mode === 'code') {
      if (!draft || !(await sync.releaseWithCode(draft.id, code)))
        throw new Error('Opération préparée introuvable : affichez de nouveau le QR');
      setDraft(null);
      return 'sent';
    }
    const env = await sync.prepare(type, build({ mode: 'confirmation', by: approver }));
    await svc.capture('approval.request', {
      requestId: uuidv7(),
      approverMemberId: approver,
      permissionKey,
      target: env as Payload<'approval.request'>['target'],
      ...(amountFg > 0 ? { amountFg } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    return 'requested';
  }

  function ui<T extends OperationType>(type: T, build: (a: Auth) => Payload<T>): ReactNode {
    if (!permissionKey) return null;
    const modes = [
      ...(self ? [{ value: 'own' as const, label: 'Moi-même' }] : []),
      ...(others.length ? [{ value: 'remote' as const, label: 'Demander' }] : []),
      ...(others.length ? [{ value: 'code' as const, label: 'Code' }] : []),
    ];
    return (
      <div className="nx-stack nx-stack--sm" data-auth-picker>
        <p className="nx-subtle">{keyLabel(permissionKey)} : accord nominatif requis (D34).</p>
        {modes.length > 1 && (
          <Segmented
            label="Forme de l’accord"
            value={mode}
            onChange={(v) => {
              setMode(v);
              setCode('');
            }}
            options={modes}
          />
        )}
        {mode !== 'own' && others.length > 1 && (
          <Chips
            label="Responsable sollicité"
            value={approver}
            onChange={(v) => {
              setBy(v);
              setDraft(null);
            }}
            items={others.map((a) => ({ value: a.memberId, label: plainName(a.name) }))}
          />
        )}
        {mode === 'remote' && (
          <>
            <TextField
              label="Message pour le responsable (facultatif)"
              value={note}
              onValue={(v) => setNote(v.slice(0, 280))}
            />
            <p className="nx-subtle" data-remote-hint>
              La demande part sur le téléphone de {approverName}. L’opération ne partira qu’après
              son accord (15 min au plus) ; un refus l’abandonne.
            </p>
          </>
        )}
        {mode === 'code' && (
          <div className="nx-stack nx-stack--sm" data-code-flow>
            {draft ? (
              <div
                className="nx-qr"
                role="img"
                aria-label={`QR de l’opération à autoriser par ${approverName}`}
                data-approval-qr={encodeCodeRequest({ key: permissionKey, approver, env: draft })}
                dangerouslySetInnerHTML={{
                  __html: renderSVG(
                    encodeCodeRequest({ key: permissionKey, approver, env: draft }),
                    {
                      border: 2,
                    },
                  ),
                }}
              />
            ) : (
              <Button variant="secondary" icon="qr" onClick={() => void showQr(type, build)}>
                Afficher le QR pour {approverName}
              </Button>
            )}
            <p className="nx-subtle">
              {approverName} lit ce QR avec son téléphone (même hors ligne), vérifie l’opération et
              vous dicte un code valable 5 minutes pour ce contenu exact.
            </p>
            <TextField
              label={`Code d’accord de ${approverName}`}
              inputMode="numeric"
              value={code}
              onValue={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            />
          </div>
        )}
      </div>
    );
  }

  /** Dialogue fermé sans envoi : l'opération préparée pour le QR est abandonnée. */
  async function abandon() {
    if (draft) await sync.discard(draft.id);
    setDraft(null);
  }

  return { mode, problem, run, ui, abandon, approverName };
}

// ------------------------------------------------------------------------------ écran « Accords »

const STATUS: Record<
  ApprovalView['status'],
  { label: string; tone: 'pending' | 'confirmed' | 'error' | 'neutral' }
> = {
  pending: { label: 'En attente', tone: 'pending' },
  granted: { label: 'Accordé', tone: 'confirmed' },
  used: { label: 'Accordé · utilisé', tone: 'confirmed' },
  refused: { label: 'Refusé', tone: 'error' },
  cancelled: { label: 'Retiré', tone: 'neutral' },
  expired: { label: 'Expiré', tone: 'neutral' },
};

const hm = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Conakry',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

function Remaining({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  const min = Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));
  return <span className="nx-subtle">{min > 0 ? `encore ${String(min)} min` : 'expire'}</span>;
}

function ApprovalCard({
  a,
  snap,
  actions,
}: {
  a: ApprovalView;
  snap: ServiceSnapshot;
  actions?: ReactNode;
}) {
  const d = describeTarget(snap, a.targetType, a.targetPayload, a.targetLine, a.targetSummary);
  const st = STATUS[a.status];
  const mine = a.requesterId === snap.me.memberId;
  return (
    <Card>
      <div className="nx-stack nx-stack--sm" data-approval={a.id} data-status={a.status}>
        <div className="nx-row nx-row--between" style={{ gap: 10 }}>
          <strong>{keyLabel(a.permissionKey)}</strong>
          <Badge tone={st.tone}>{st.label}</Badge>
        </div>
        <p className="nx-h2" style={{ margin: 0 }}>
          {d.title}
        </p>
        <ul className="nx-list nx-subtle">
          {d.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <p className="nx-subtle">
          {mine
            ? `Demandé à ${plainName(a.approverName)} à ${hm(a.createdAt)}`
            : `Demandé par ${plainName(a.requesterName)} à ${hm(a.createdAt)}`}
          {a.status === 'pending' && (
            <>
              {' · '}
              <Remaining until={a.expiresAt} />
            </>
          )}
        </p>
        {a.note && <p>« {a.note} »</p>}
        {a.reason && (
          <p data-reason>
            {a.status === 'refused' ? 'Motif du refus' : 'Motif'} : {a.reason}
          </p>
        )}
        {a.targetResult && (
          <p className="nx-subtle">
            Opération{' '}
            {a.targetResult.status === 'applied'
              ? 'confirmée par le serveur'
              : `refusée par le serveur (${a.targetResult.errorCode ?? '—'})`}
          </p>
        )}
        {actions}
      </div>
    </Card>
  );
}

export function ApprovalsScreen() {
  useGuard();
  return (
    <AppShell title="Accords">
      <WithSnap>{() => <Approvals />}</WithSnap>
    </AppShell>
  );
}

function Approvals() {
  const svc = useService();
  const toast = useToast();
  const online = useOnline();
  const snap = svc.snap as ServiceSnapshot;
  const all = snap.approvals ?? [];
  const me = snap.me.memberId;
  const incoming = all.filter((a) => a.approverId === me && a.status === 'pending');
  const mine = all.filter((a) => a.requesterId === me);
  const history = all.filter((a) => a.approverId === me && a.status !== 'pending');
  const [tab, setTab] = useState<'todo' | 'mine' | 'history'>(
    incoming.length || !mine.length ? 'todo' : 'mine',
  );
  const [refuse, setRefuse] = useState<{ a: ApprovalView; reason: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(a: ApprovalView, granted: boolean, reason = '') {
    setBusy(a.id);
    try {
      await svc.capture(
        'approval.decide',
        granted
          ? { requestId: a.id, decision: 'granted', approvalId: uuidv7() }
          : { requestId: a.id, decision: 'refused', reason },
      );
      toast('pending', granted ? 'Accord envoyé' : 'Refus envoyé');
      setRefuse(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(null);
    }
  }
  async function cancel(a: ApprovalView) {
    setBusy(a.id);
    try {
      await svc.capture('approval.cancel', { requestId: a.id });
      toast('pending', 'Demande retirée');
    } finally {
      setBusy(null);
    }
  }

  const list = tab === 'todo' ? incoming : tab === 'mine' ? mine : history;
  return (
    <div className="nx-stack" data-approvals>
      <PageHead
        eyebrow="Accords nominatifs (D34)"
        title="Accords"
        sub="Chaque accord vaut pour une opération exacte : rien ne part sans accord."
        action={
          <Button variant="secondary" icon="qr" onClick={() => go('/qr/lire')}>
            Lire un QR d’accord
          </Button>
        }
      />
      {!online && (
        <Banner tone="offline" title="Hors ligne" icon="cloudOff">
          Les demandes à distance attendent le réseau. Pour autoriser sans réseau, lisez le QR du
          demandeur et dictez-lui le code.
        </Banner>
      )}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'todo', label: `À décider (${String(incoming.length)})` },
          { value: 'mine', label: `Mes demandes (${String(mine.length)})` },
          { value: 'history', label: 'Historique' },
        ]}
      />
      {list.length === 0 ? (
        <EmptyState
          icon="shieldCheck"
          title={
            tab === 'todo'
              ? 'Aucune demande à décider'
              : tab === 'mine'
                ? 'Aucune demande envoyée'
                : 'Aucune décision sur 24 h'
          }
        />
      ) : (
        list.map((a) => (
          <ApprovalCard
            key={a.id}
            a={a}
            snap={snap}
            actions={
              tab === 'todo' ? (
                <div className="nx-row nx-row--wrap" style={{ gap: 10 }}>
                  <Button
                    icon="check"
                    busy={busy === a.id}
                    onClick={() => void decide(a, true)}
                    aria-label={`Accorder · ${describeTarget(snap, a.targetType, a.targetPayload, a.targetLine, a.targetSummary).title}`}
                  >
                    Accorder
                  </Button>
                  <Button
                    variant="danger"
                    icon="x"
                    onClick={() => setRefuse({ a, reason: '' })}
                    aria-label={`Refuser · ${describeTarget(snap, a.targetType, a.targetPayload, a.targetLine, a.targetSummary).title}`}
                  >
                    Refuser
                  </Button>
                </div>
              ) : tab === 'mine' && a.status === 'pending' ? (
                <Button variant="secondary" busy={busy === a.id} onClick={() => void cancel(a)}>
                  Retirer la demande
                </Button>
              ) : undefined
            }
          />
        ))
      )}
      <ConfirmDialog
        open={refuse !== null}
        tone="danger"
        icon="x"
        title="Refuser l’accord"
        confirmLabel="Refuser"
        cancelLabel="Annuler"
        confirmDisabled={(refuse?.reason.trim().length ?? 0) < 3}
        onCancel={() => setRefuse(null)}
        onConfirm={() => refuse && void decide(refuse.a, false, refuse.reason.trim())}
      >
        <TextAreaField
          label="Motif du refus (transmis au demandeur)"
          value={refuse?.reason ?? ''}
          onValue={(reason) => refuse && setRefuse({ ...refuse, reason })}
          maxLength={500}
        />
      </ConfirmDialog>
    </div>
  );
}

/** Bandeau de l'espace connecté : demandes à décider (alerte visible même en salle bruyante). */
export function ApprovalsBanner() {
  const svc = useService();
  const { path } = useRoute();
  const snap = svc.snap;
  const n = useMemo(
    () =>
      (snap?.approvals ?? []).filter(
        (a) => a.approverId === snap?.me.memberId && a.status === 'pending',
      ).length,
    [snap],
  );
  if (!n || path === '/accords') return null;
  return (
    <Banner
      tone="pending"
      title={n > 1 ? `${String(n)} demandes d’accord` : 'Demande d’accord'}
      icon="shieldCheck"
      action={<Button onClick={() => go('/accords')}>Décider</Button>}
    >
      <span data-approval-alert>Un membre de l’équipe attend votre décision.</span>
    </Banner>
  );
}

// ------------------------------------------------------------------------------ code (hors ligne)

export function ApprovalCodeScreen() {
  useGuard();
  return (
    <AppShell title="Code d’accord">
      <WithSnap>{() => <ApprovalCode />}</WithSnap>
    </AppShell>
  );
}

function ApprovalCode() {
  const { params } = useRoute();
  const s = useSession();
  const svc = useService();
  const snap = svc.snap as ServiceSnapshot;
  const req = decodeCodeRequest(params.get('d') ?? '');
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!req) return <EmptyState icon="alert" title="QR d’accord illisible ou incomplet" />;
  const d = describeTarget(snap, req.env.type, req.env.payload as Record<string, unknown>);
  const forMe = req.approver === snap.me.memberId;
  const requester = snap.staff.find((x) => x.memberId === req.env.memberId)?.name;

  async function generate() {
    if (!req) return;
    const c = await s.approvalCode(req.env, req.key);
    if (!c)
      setError(
        'Ce téléphone n’a pas de clé d’accord : recréez votre code PIN sur votre propre téléphone.',
      );
    else setCode(c);
  }

  return (
    <div className="nx-stack" data-approval-code>
      <PageHead eyebrow={keyLabel(req.key)} title="Autoriser par code" />
      <ListItem
        title={d.title}
        subtitle={`${d.lines.join(' · ')}${requester ? ` · demandé par ${plainName(requester)}` : ''}`}
      />
      {!forMe ? (
        <Banner tone="error" title="Accord demandé à un autre responsable" icon="shieldAlert">
          Seul le responsable nommé peut donner ce code.
        </Banner>
      ) : code ? (
        <Card>
          <div className="nx-stack" style={{ alignItems: 'center' }}>
            <p className="nx-subtle">Dictez ce code au demandeur :</p>
            <p className="nx-approval-code" data-code>
              {code.slice(0, 3)} {code.slice(3)}
            </p>
            <p className="nx-subtle">
              Valable 5 minutes, pour cette opération et ce contenu exacts.
            </p>
          </div>
        </Card>
      ) : (
        <Button size="lg" block icon="key" onClick={() => void generate()}>
          Générer le code d’accord
        </Button>
      )}
      {error && (
        <Banner tone="error" title="Code impossible">
          {error}
        </Banner>
      )}
    </div>
  );
}
