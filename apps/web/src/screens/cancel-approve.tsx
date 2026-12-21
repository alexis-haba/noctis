// Lot 2 · D58 : validation d'une annulation après remise. Le gérant d'origine (ou sa relève) déclare le devenir
// du produit ; les conséquences physiques (stock) et financières (créance annulée, remboursement par moyen de
// paiement) sont affichées AVANT la confirmation. Le serveur refait tous les contrôles et fait foi.
import type { CancelOutcome } from '@noctis/domain';
import type { CancelRequestView, ServiceLine, ServiceSnapshot } from '@noctis/sync/service';
import { Banner, Chips, ConfirmDialog, TextField, useToast } from '@noctis/ui';
import { useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, useService } from '../lib/service.tsx';

interface OutcomeDef {
  value: CancelOutcome;
  label: string;
  stock: string;
  /** Contrôle physique par le gérant d'origine (ou sa relève) obligatoire. */
  control?: boolean;
  /** Autorisation nominative (S22). */
  offer?: boolean;
}
/** D58 : sept devenirs distincts, chacun avec sa conséquence de stock (perte par défaut, jamais de 2e sortie). */
export const OUTCOMES: readonly OutcomeDef[] = [
  {
    value: 'returned',
    label: 'Intact, récupéré',
    stock: 'Revient au stock du comptoir (article fermé contrôlé).',
    control: true,
  },
  {
    value: 'opened_kept',
    label: 'Entamée, exploitable',
    stock: 'Rangée en « bouteille ouverte » avec le volume restant mesuré.',
    control: true,
  },
  { value: 'opened', label: 'Ouvert, perdu', stock: 'Perte « produit ouvert ».' },
  { value: 'broken', label: 'Cassé', stock: 'Perte « casse ».' },
  {
    value: 'consumed',
    label: 'Consommé',
    stock: 'Reste sorti ; consommation à justifier (écart à examiner, imputé à personne).',
  },
  {
    value: 'offered',
    label: 'Offert',
    stock: 'Reste sorti ; enregistré en consommation offerte (sur autorisation).',
    offer: true,
  },
  {
    value: 'not_recovered',
    label: 'Non récupéré',
    stock: 'Perte à examiner (écart de stock, imputé à personne).',
  },
];

const METHOD: Record<string, string> = {
  cash: 'Espèces',
  mobile_money: 'Mobile Money',
  card: 'Carte',
  bank: 'Banque',
};

/** Part déjà remise de l'annulation, créance à annuler et remboursement dû (même règle que le serveur). */
export function cancelImpact(l: ServiceLine, qty: number) {
  const fromDelivered = Math.max(0, qty - l.reservedQty);
  const unit = l.unitPriceFg - l.unitDiscountFg;
  const net = (l.qty - l.cancelledQty - (l.refusedQty ?? 0) - qty) * unit;
  const over = Math.max(0, l.paidFg + l.creditedFg - net);
  const creditFg = Math.min(over, l.creditedFg);
  return { fromDelivered, creditFg, refundFg: over - creditFg, saleFg: fromDelivered * unit };
}

/** Répartition proposée : le plus récent d'abord, sans jamais dépasser l'encaissé restant de chaque paiement. */
function suggest(rows: { left: number }[], total: number): number[] {
  let rest = total;
  return rows.map((r) => {
    const take = Math.min(rest, r.left);
    rest -= take;
    return take;
  });
}

export function CancelApproveDialog({
  request,
  line,
  onClose,
}: {
  request: CancelRequestView | null;
  line: ServiceLine | undefined;
  onClose: () => void;
}) {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap as ServiceSnapshot;
  const [outcome, setOutcome] = useState<CancelOutcome | ''>('');
  const [ml, setMl] = useState('');
  const [split, setSplit] = useState<number[]>([]);
  const [by, setBy] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const impact = request && line ? cancelImpact(line, request.qty) : null;
  const pays = useMemo(
    () =>
      line
        ? snap.payments
            .filter((p) => p.status === 'confirmed')
            .flatMap((p) => {
              const a = p.allocations?.find((x) => x.lineId === line.lineId);
              return a ? [{ p, left: a.amountFg - a.refundedFg }] : [];
            })
            .filter((r) => r.left > 0)
            .reverse()
        : [],
    [snap.payments, line],
  );
  const pendingPay = line
    ? snap.payments.some(
        (p) => p.status === 'declared' && (p.tabId === line.tabId || p.orderId === line.orderId),
      )
    : false;
  useEffect(() => {
    setOutcome('');
    setMl('');
    setBy('');
    setCode('');
    setSplit(suggest(pays, impact?.refundFg ?? 0));
    // Réinitialisé à chaque demande ouverte.
  }, [request?.id]);

  const def = OUTCOMES.find((o) => o.value === outcome);
  const needAuth = def?.offer === true || (impact?.creditFg ?? 0) > 0;
  const authorizers = snap.staff.filter((s) => s.role === 'owner' || s.role === 'partner');
  const self = authorizers.some((a) => a.memberId === snap.me.memberId);
  const authBy = by || (self ? snap.me.memberId : (authorizers[0]?.memberId ?? ''));
  const authorization =
    authBy === snap.me.memberId
      ? { mode: 'own' as const, by: authBy }
      : { mode: 'code' as const, by: authBy, code };
  const refundSum = split.reduce((a, b) => a + b, 0);
  const refundHere = line !== undefined && snap.myShift?.counterId === line.counterId;
  const cashInSplit = pays.some((r, i) => r.p.method === 'cash' && (split[i] ?? 0) > 0);
  const mlValue = Number(ml);
  const problems: string[] = [];
  if (impact && impact.fromDelivered > 0 && !def) problems.push('Choisir le devenir du produit.');
  if (def?.value === 'opened_kept' && !(mlValue > 0))
    problems.push('Indiquer le volume restant (ml).');
  if (impact && impact.refundFg > 0 && refundSum !== impact.refundFg)
    problems.push(`Répartir exactement ${fgText(impact.refundFg)} entre les paiements.`);
  if (cashInSplit && !refundHere)
    problems.push('Ouvrir sa caisse sur ce comptoir pour rendre des espèces.');
  if (needAuth && authorization.mode === 'code' && !/^[0-9]{6}$/.test(code))
    problems.push('Saisir le code d’accord à 6 chiffres.');
  if (needAuth && !authBy) problems.push('Aucun responsable habilité à autoriser.');
  if (pendingPay) problems.push('Un paiement est en attente de vérification sur cette facture.');

  async function confirm() {
    if (!request || !impact || problems.length > 0) return;
    setBusy(true);
    try {
      await svc.capture('line.cancel', {
        cancellationId: uuidv7(),
        lineId: request.lineId,
        qty: request.qty,
        reason: request.reason,
        requestId: request.id,
        ...(impact.fromDelivered > 0 && outcome !== '' ? { outcome } : {}),
        ...(outcome === 'opened_kept' ? { remainingMl: mlValue } : {}),
        ...(impact.refundFg > 0
          ? {
              refunds: pays
                .map((r, i) => ({ paymentId: r.p.id, amountFg: split[i] ?? 0 }))
                .filter((r) => r.amountFg > 0),
            }
          : {}),
        ...(def?.offer ? { offerAuthorization: authorization } : {}),
        ...(impact.creditFg > 0 ? { creditAuthorization: authorization } : {}),
      });
      toast('pending', 'Annulation envoyée · en attente de confirmation du serveur');
      onClose();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={request !== null}
      tone="danger"
      icon="alert"
      title={`Valider l’annulation · ${String(request?.qty ?? 0)} × ${line?.name ?? ''}`}
      confirmLabel={
        impact && impact.refundFg > 0
          ? `Valider et rembourser ${fgText(impact.refundFg)}`
          : 'Valider l’annulation'
      }
      busy={busy}
      confirmDisabled={!impact || problems.length > 0}
      onCancel={onClose}
      onConfirm={() => void confirm()}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }} data-cancel-outcome>
        <p>
          {plainName(request?.requestedByName ?? '')} · « {request?.reason} »
        </p>
        {impact && impact.fromDelivered > 0 ? (
          <>
            <p>
              <strong>{String(impact.fromDelivered)}</strong> déjà remise(s) : que devient le
              produit ?
            </p>
            <Chips
              label="Devenir du produit"
              value={outcome}
              onChange={setOutcome}
              items={OUTCOMES.map((o) => ({ value: o.value, label: o.label }))}
            />
            {outcome === 'opened_kept' && (
              <TextField
                label="Volume restant mesuré (ml)"
                inputMode="numeric"
                value={ml}
                onValue={(v) => setMl(v.replace(/\D/g, ''))}
              />
            )}
          </>
        ) : (
          <p className="nx-subtle">Rien n’a encore été remis : la réservation est libérée.</p>
        )}
        {needAuth && (
          <div className="nx-stack nx-stack--sm" data-cancel-auth>
            <p className="nx-subtle">
              {def?.offer ? 'Consommation offerte' : 'Annulation de la créance'} : accord nominatif
              requis.
            </p>
            {authorizers.length > 1 && (
              <Chips
                label="Responsable qui autorise"
                value={authBy}
                onChange={setBy}
                items={authorizers.map((a) => ({ value: a.memberId, label: plainName(a.name) }))}
              />
            )}
            {authorization.mode === 'code' && (
              <TextField
                label={`Code d’accord de ${plainName(authorizers.find((a) => a.memberId === authBy)?.name ?? 'la direction')}`}
                inputMode="numeric"
                value={code}
                onValue={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
              />
            )}
          </div>
        )}
        {impact && impact.refundFg > 0 && (
          <div className="nx-stack nx-stack--sm" data-refund-split>
            <p>Remboursement par moyen de paiement (jamais au-delà de l’encaissé) :</p>
            {pays.map((r, i) => (
              <TextField
                key={r.p.id}
                label={`${METHOD[r.p.method] ?? r.p.method} · encaissé ${fgText(r.left)}`}
                inputMode="numeric"
                value={String(split[i] ?? 0)}
                onValue={(v) => {
                  const next = [...split];
                  next[i] = Math.min(r.left, Number(v.replace(/\D/g, '') || 0));
                  setSplit(next);
                }}
              />
            ))}
          </div>
        )}
        {impact && (
          <dl className="nx-impact" data-impact>
            <dt>Stock</dt>
            <dd>{impact.fromDelivered > 0 ? (def?.stock ?? '—') : 'Réservation libérée.'}</dd>
            <dt>Vente</dt>
            <dd>
              {def?.offer
                ? `${fgText(impact.saleFg)} passent en consommation offerte`
                : `${fgText(impact.saleFg)} retirés de la facture`}
            </dd>
            {impact.creditFg > 0 && (
              <>
                <dt>Créance</dt>
                <dd>{fgText(impact.creditFg)} annulés (écriture inverse, historique conservé)</dd>
              </>
            )}
            {impact.refundFg > 0 && (
              <>
                <dt>Remboursement</dt>
                <dd>
                  {fgText(impact.refundFg)} rendus au client
                  {cashInSplit ? ', dont des espèces sorties de votre caisse' : ''}
                </dd>
              </>
            )}
          </dl>
        )}
        {problems.length > 0 && impact && (outcome !== '' || impact.fromDelivered === 0) && (
          <Banner tone="pending" icon="info" title="Avant de valider">
            {problems.join(' ')}
          </Banner>
        )}
      </div>
    </ConfirmDialog>
  );
}
