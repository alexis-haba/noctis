// S13 (reprise d'une facture ouverte) et S18 (déplacement d'un groupe). Le moteur revérifie les droits :
// le serveur titulaire pour sa facture, le gérant qui tient un comptoir, le gérant principal. Le vendeur
// initial, les prix déjà commandés et l'argent déjà reçu ne changent jamais ; tout est motivé et tracé.
import type { ServiceSnapshot, ServiceTab } from '@noctis/sync/service';
import { Banner, Button, Card, ConfirmDialog, SelectField, TextField, useToast } from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, useService } from '../lib/service.tsx';
import { count } from '../lib/text.ts';

type Mode = 'table' | 'holder';

/** Le serveur ou le gérant peut-il déplacer ou confier cette facture ? (masquage seulement) */
export function canMoveTab(snap: ServiceSnapshot, tab: ServiceTab) {
  if (tab.status !== 'open') return false;
  return tab.holderId === snap.me.memberId || snap.caps.counter || snap.caps.supervise;
}

const colleagues = (snap: ServiceSnapshot, exclude: string) =>
  snap.staff.filter(
    (s) =>
      s.memberId !== exclude &&
      (s.role === 'waiter' || s.role === 'manager' || s.role === 'head_manager'),
  );

export function TabMoveCard({ tab }: { tab: ServiceTab }) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [mode, setMode] = useState<Mode | null>(null);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!canMoveTab(snap, tab)) return null;
  const tables = snap.tables.filter((t) => t.active && t.id !== tab.tableId);
  const areaName = (id: string) => snap.areas.find((a) => a.id === id)?.name ?? '';
  const others = snap.tabs.filter(
    (t) => t.status === 'open' && t.tableId === tab.tableId && t.id !== tab.id,
  ).length;

  async function submit() {
    if (!mode || !target || reason.trim().length < 3) return;
    setBusy(true);
    try {
      await svc.capture('tab.transfer', {
        tabTransferId: uuidv7(),
        tabId: tab.id,
        ...(mode === 'table' ? { toTableId: target } : { toMemberId: target }),
        reason: reason.trim(),
      });
      toast(
        'pending',
        mode === 'table' ? 'Déplacement envoyé' : 'Reprise envoyée · le repreneur voit le solde',
      );
      setMode(null);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  const open = (m: Mode) => {
    setMode(m);
    setTarget('');
    setReason('');
  };

  return (
    <Card title="Table et titulaire">
      <div className="nx-stack">
        <div className="nx-actions">
          <Button variant="secondary" icon="table" onClick={() => open('table')}>
            Changer de table
          </Button>
          <Button variant="secondary" icon="userSwap" onClick={() => open('holder')}>
            Confier à un collègue
          </Button>
        </div>
        <ConfirmDialog
          open={mode !== null}
          icon={mode === 'table' ? 'table' : 'userSwap'}
          title={mode === 'table' ? 'Changer de table' : 'Confier la facture'}
          confirmLabel={mode === 'table' ? 'Déplacer le groupe' : 'Confier la facture'}
          busy={busy}
          confirmDisabled={!target || reason.trim().length < 3}
          onCancel={() => setMode(null)}
          onConfirm={() => void submit()}
        >
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            {mode === 'table' ? (
              <>
                <SelectField
                  label="Nouvelle table"
                  value={target}
                  onChange={setTarget}
                  options={[
                    { value: '', label: 'Choisir une table' },
                    ...tables.map((t) => ({
                      value: t.id,
                      label: `${t.label} · ${areaName(t.areaId)}${t.vipSectionId ? ' · VIP' : ''}`,
                    })),
                  ]}
                />
                <p>
                  Seule cette facture change de table
                  {others
                    ? ` ; ${count(others, 'autre groupe reste', 'autres groupes restent')} à sa place`
                    : ''}
                  . Les boissons déjà commandées gardent leur prix ; les prochaines suivent le tarif
                  de la nouvelle table.
                </p>
              </>
            ) : (
              <>
                <SelectField
                  label="Repreneur"
                  value={target}
                  onChange={setTarget}
                  options={[
                    { value: '', label: 'Choisir un collègue' },
                    ...colleagues(snap, tab.holderId).map((s) => ({
                      value: s.memberId,
                      label: plainName(s.name),
                    })),
                  ]}
                />
                <p>
                  Reste à percevoir : <strong className="nx-num">{fgText(tab.dueFg)}</strong> (sur{' '}
                  {fgText(tab.billedFg)} facturés, {fgText(tab.paidFg)} déjà payés). Le vendeur
                  initial est conservé ; l’argent déjà reçu reste à son nom jusqu’à sa remise.
                </p>
              </>
            )}
            <TextField
              label="Motif"
              value={reason}
              onValue={setReason}
              maxLength={200}
              placeholder={
                mode === 'table' ? 'Ex. : le groupe passe en terrasse' : 'Ex. : fin de service'
              }
            />
          </div>
        </ConfirmDialog>
      </div>
    </Card>
  );
}

/** S13 : relève d'un serveur. Le responsable confie toutes ses factures ouvertes à un repreneur. */
export function WaiterTakeover({
  waiterId,
  name,
  onClose,
}: {
  waiterId: string | null;
  name: string;
  onClose: () => void;
}) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const tabs = snap.tabs.filter((t) => t.status === 'open' && t.holderId === waiterId);
  const chosen = picked ?? tabs.map((t) => t.id);
  const due = tabs.filter((t) => chosen.includes(t.id)).reduce((a, t) => a + t.dueFg, 0);
  async function submit() {
    setBusy(true);
    try {
      for (const id of chosen)
        await svc.capture('tab.transfer', {
          tabTransferId: uuidv7(),
          tabId: id,
          toMemberId: target,
          reason: reason.trim(),
        });
      toast('pending', count(chosen.length, 'facture confiée', 'factures confiées'));
      onClose();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConfirmDialog
      open={waiterId !== null}
      icon="userSwap"
      title={`Relève de ${plainName(name)}`}
      confirmLabel={`Confier ${count(chosen.length, 'facture', 'factures')}`}
      busy={busy}
      confirmDisabled={!target || chosen.length === 0 || reason.trim().length < 3}
      onCancel={onClose}
      onConfirm={() => void submit()}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }}>
        {tabs.length === 0 ? (
          <p>Aucune facture ouverte.</p>
        ) : (
          <ul className="nx-checks" data-takeover>
            {tabs.map((t) => (
              <li key={t.id} data-ok={chosen.includes(t.id) || undefined}>
                <label className="nx-row" style={{ gap: 8, flex: 1, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(t.id)}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked ? [...chosen, t.id] : chosen.filter((x) => x !== t.id),
                      )
                    }
                  />
                  Facture n° {t.number} · reste {fgText(t.dueFg)}
                </label>
              </li>
            ))}
          </ul>
        )}
        <SelectField
          label="Repreneur"
          value={target}
          onChange={setTarget}
          options={[
            { value: '', label: 'Choisir un collègue' },
            ...colleagues(snap, waiterId ?? '').map((s) => ({
              value: s.memberId,
              label: plainName(s.name),
            })),
          ]}
        />
        <TextField label="Motif" value={reason} onValue={setReason} maxLength={200} />
        <Banner tone="info" title={`Reste à percevoir : ${fgText(due)}`} icon="info">
          Ses ventes restent à son nom ; l’argent qu’il détient reste à remettre par lui.
        </Banner>
      </div>
    </ConfirmDialog>
  );
}
