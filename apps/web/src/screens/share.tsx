// D50 (anticipation de S66) : facture partagée avec l'accord explicite de son titulaire.
// - Le deuxième serveur DEMANDE ; rien n'est ajouté avant la réponse (le silence ne suffit pas).
// - Seul le titulaire répond. Accord : le collègue commande sur la facture, chaque commande garde son serveur.
//   Refus motivé : le collègue ouvre sa propre facture, sur la même table.
// - Toute réponse affichée ici vient du serveur ; une saisie locale reste « Sur ce téléphone » ou « Envoyée ».
import type { ServiceSnapshot, ServiceTab, TabShareView } from '@noctis/sync/service';
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ListItem,
  Icon,
  SelectField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { plainName, timeText, useService } from '../lib/service.tsx';
import { SEND_STATE } from '../lib/view.ts';

/** Dernière demande de ce membre sur cette facture (la plus récente fait foi). */
export function myShare(snap: ServiceSnapshot, tabId: string): TabShareView | undefined {
  return snap.tabShares
    .filter((s) => s.tabId === tabId && s.requestedBy === snap.me.memberId)
    .at(-1);
}

/** Ce membre peut-il commander sur cette facture (titulaire, ou accord du titulaire) ? */
export function canOrderOn(snap: ServiceSnapshot, tab: Pick<ServiceTab, 'id' | 'holderId'>) {
  return tab.holderId === snap.me.memberId || myShare(snap, tab.id)?.status === 'accepted';
}

/** Ligne « facture d'un collègue » dans le choix de la facture : demander, attendre, ou commander. */
export function ColleagueTab({
  tab,
  onPick,
  compact = false,
}: {
  tab: ServiceTab;
  onPick: () => void;
  /** Carte de table (planche 02) : client · titulaire, puis « Demander son accord ». */
  compact?: boolean;
}) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [busy, setBusy] = useState(false);
  const share = myShare(snap, tab.id);
  const local = svc.pending.find(
    (o) => o.type === 'tab.share_request' && (o.env.payload as { tabId?: string }).tabId === tab.id,
  );
  const who = plainName(tab.holderName);
  const title = `Facture n° ${String(tab.number)} · ${who}`;

  async function ask() {
    setBusy(true);
    try {
      await svc.capture('tab.share_request', { shareId: uuidv7(), tabId: tab.id });
      toast('pending', `Demande enregistrée · ${who} doit répondre`);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  if (share?.status === 'accepted')
    return (
      <ListItem
        icon={<Icon name="users" />}
        title={`Ajouter à la facture n° ${String(tab.number)} de ${who}`}
        subtitle={`Accord de ${who}${share.decidedAt ? ` à ${timeText(share.decidedAt)}` : ''}`}
        end={<Badge tone="confirmed">Confirmé</Badge>}
        onClick={onPick}
      />
    );
  if (local && share?.status !== 'pending')
    return (
      <ListItem
        icon={<Icon name="user" />}
        title={title}
        subtitle={`Demande d’ajout · ${SEND_STATE[local.status].label}`}
        end={<Badge tone="pending">En attente</Badge>}
      />
    );
  if (share?.status === 'pending')
    return (
      <ListItem
        icon={<Icon name="hourglass" />}
        title={title}
        subtitle={`Demande envoyée à ${timeText(share.requestedAt)} · ${who} doit répondre`}
        end={<Badge tone="pending">En attente</Badge>}
      />
    );
  if (compact)
    return (
      <div className="nx-stack nx-stack--sm">
        <div className="nx-tabrow">
          <Avatar name={who} />
          <span>
            {tab.customerLabel ?? `Facture n° ${String(tab.number)}`}{' '}
            <span className="nx-subtle">· {who}</span>
          </span>
        </div>
        {share?.status === 'declined' ? (
          <p className="nx-subtle">
            Refusé par {who} : {share.declineReason ?? ''} · ouvrez votre facture
          </p>
        ) : (
          snap.caps.shareTabs && (
            <Button variant="secondary" block icon="lock" busy={busy} onClick={() => void ask()}>
              Demander son accord
            </Button>
          )
        )}
      </div>
    );
  return (
    <div className="nx-stack nx-stack--sm">
      <ListItem
        icon={<Icon name="user" />}
        title={title}
        subtitle={
          share?.status === 'declined'
            ? `Refusé par ${who} : ${share.declineReason ?? ''} · ouvrez votre facture`
            : 'Facture d’un collègue : son accord est nécessaire pour y ajouter'
        }
      />
      {snap.caps.shareTabs && share?.status !== 'declined' && (
        <Button variant="secondary" block icon="users" busy={busy} onClick={() => void ask()}>
          Demander à {who} d’ajouter sur sa facture
        </Button>
      )}
    </div>
  );
}

/** Demandes adressées au titulaire : accord explicite ou refus motivé. */
export function ShareRequests({ tabId, className }: { tabId?: string; className?: string }) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [decline, setDecline] = useState<TabShareView | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const answered = new Set(
    svc.pending
      .filter((o) => o.type === 'tab.share_decide')
      .map((o) => (o.env.payload as { shareId: string }).shareId),
  );
  const asks = snap.tabShares.filter(
    (s) =>
      s.status === 'pending' &&
      s.holderId === snap.me.memberId &&
      (!tabId || s.tabId === tabId) &&
      !answered.has(s.id),
  );
  if (asks.length === 0) return null;

  async function decide(s: TabShareView, accept: boolean, why?: string) {
    setBusy(s.id);
    try {
      await svc.capture('tab.share_decide', {
        shareId: s.id,
        accept,
        ...(why ? { reason: why } : {}),
      });
      toast('pending', accept ? 'Accord enregistré · envoi en cours' : 'Refus enregistré');
      setDecline(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Demandes d’ajout à vos factures" {...(className ? { className } : {})}>
      <div className="nx-stack">
        {asks.map((s) => (
          <div key={s.id} className="nx-stack nx-stack--sm" data-share={s.id}>
            <ListItem
              icon={<Icon name="users" />}
              title={`${plainName(s.requestedByName)} · facture n° ${String(s.tabNumber)}`}
              subtitle={`Veut ajouter des consommations sur votre facture · ${timeText(s.requestedAt)}${s.note ? ` · ${s.note}` : ''}`}
            />
            <div className="nx-actions">
              <Button icon="check" busy={busy === s.id} onClick={() => void decide(s, true)}>
                Accepter
              </Button>
              <Button
                variant="secondary"
                icon="x"
                disabled={busy === s.id}
                onClick={() => {
                  setDecline(s);
                  setReason('');
                }}
              >
                Refuser
              </Button>
            </div>
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={decline !== null}
        tone="danger"
        icon="x"
        title={`Refuser la demande de ${plainName(decline?.requestedByName ?? '')}`}
        confirmLabel="Refuser"
        busy={busy !== null}
        confirmDisabled={reason.trim().length < 3}
        onCancel={() => setDecline(null)}
        onConfirm={() => {
          if (decline) void decide(decline, false, reason.trim());
        }}
      >
        <div className="nx-stack" style={{ textAlign: 'left' }}>
          <TextField
            label="Motif"
            value={reason}
            onValue={setReason}
            maxLength={200}
            placeholder="Ex. : autre groupe d’amis"
          />
          <p>Votre collègue ouvrira sa propre facture sur la même table.</p>
        </div>
      </ConfirmDialog>
    </Card>
  );
}

/** Traçabilité : qui a demandé, qui a répondu, quand. */
const MANAGER_ROLES = new Set(['head_manager', 'manager']);

/**
 * Historique du partage de la facture (accords, refus, retraits) et, D85 : consignation par un gérant de l'accord
 * donné devant lui (réseau coupé), retrait motivé par le titulaire, le demandeur ou un gérant.
 */
export function ShareLog({ tabId }: { tabId: string }) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const me = snap.me.memberId;
  const manager = MANAGER_ROLES.has(snap.me.role ?? '');
  const tab = snap.tabs.find((t) => t.id === tabId);
  const rows = snap.tabShares.filter((s) => s.tabId === tabId && s.status !== 'pending');
  const [ask, setAsk] = useState<'record' | { withdraw: TabShareView } | null>(null);
  const [note, setNote] = useState('');
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const colleagues = snap.staff.filter(
    (m) =>
      m.role === 'waiter' &&
      m.memberId !== tab?.holderId &&
      !rows.some((r) => r.requestedBy === m.memberId && r.status === 'accepted'),
  );
  const canRecord = manager && tab?.status === 'open' && colleagues.length > 0;
  if (rows.length === 0 && !canRecord) return null;
  async function send() {
    if (!ask) return;
    setBusy(true);
    try {
      if (ask === 'record')
        await svc.capture('tab.share_record', {
          shareId: uuidv7(),
          tabId,
          requestedBy: who,
          note: note.trim(),
        });
      else
        await svc.capture('tab.share_withdraw', {
          shareId: ask.withdraw.id,
          reason: note.trim(),
        });
      toast(
        'pending',
        ask === 'record' ? 'Accord consigné · en attente du serveur' : 'Retrait enregistré',
      );
      setAsk(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Partage de la facture">
      <div className="nx-stack nx-stack--sm" data-share-log>
        <ul className="nx-stack nx-stack--sm" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((s) => (
            <li key={s.id} className="nx-row nx-row--between" style={{ gap: 12 }}>
              <span>
                {plainName(s.requestedByName)} ·{' '}
                {s.status === 'accepted' || s.status === 'withdrawn'
                  ? `accord de ${plainName(s.holderName)}${s.recordedByName ? `, consigné par ${plainName(s.recordedByName)}` : ''}`
                  : `refus de ${plainName(s.holderName)} : ${s.declineReason ?? ''}`}
                {s.status === 'withdrawn' && (
                  <span className="nx-subtle" style={{ display: 'block' }}>
                    Retiré par {plainName(s.withdrawnByName ?? '—')}
                    {s.withdrawnAt ? ` à ${timeText(s.withdrawnAt)}` : ''} :{' '}
                    {s.withdrawReason ?? ''}
                  </span>
                )}
              </span>
              <span className="nx-row" style={{ gap: 8 }}>
                <span className="nx-num">{s.decidedAt ? timeText(s.decidedAt) : ''}</span>
                {s.status === 'accepted' &&
                  (manager || s.holderId === me || s.requestedBy === me) && (
                    <Button
                      variant="secondary"
                      icon="x"
                      onClick={() => {
                        setNote('');
                        setAsk({ withdraw: s });
                      }}
                    >
                      Retirer l’accord
                    </Button>
                  )}
              </span>
            </li>
          ))}
        </ul>
        {canRecord && (
          <Button
            variant="secondary"
            icon="users"
            onClick={() => {
              setNote('');
              setWho(colleagues[0]?.memberId ?? '');
              setAsk('record');
            }}
          >
            Consigner l’accord des deux serveurs
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={ask !== null}
        icon={ask === 'record' ? 'users' : 'x'}
        title={ask === 'record' ? 'Consigner un accord' : 'Retirer l’accord'}
        confirmLabel={ask === 'record' ? 'Consigner' : 'Retirer'}
        confirmDisabled={note.trim().length < 3 || (ask === 'record' && !who)}
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={() => void send()}
      >
        <div className="nx-stack">
          {ask === 'record' && (
            <SelectField
              label={`Serveur autorisé par ${plainName(tab?.holderName ?? '')}`}
              value={who}
              onChange={setWho}
              options={colleagues.map((m) => ({ value: m.memberId, label: plainName(m.name) }))}
            />
          )}
          <TextField
            label="Motif"
            value={note}
            onValue={setNote}
            hint={
              ask === 'record'
                ? 'Les deux serveurs ont donné leur accord devant vous ; vous en êtes le témoin nommé.'
                : 'Ce qui a été saisi avant le retrait reste valable ; la suite est refusée.'
            }
          />
        </div>
      </ConfirmDialog>
    </Card>
  );
}
