// Lot 3 · 3.3 (S33, S43, S28, FIN-01) : contrôle des restes à la reprise et rapprochement des écarts.
// Le contrôle se fait à l'aveugle (rien n'est suggéré), avant tout mouvement de l'emplacement : l'écart appartient à
// la soirée précédente. Un rapprochement apparie un excédent et un manquant égaux et opposés d'un même produit, sur
// deux emplacements (transfert oublié) ; motif obligatoire, accord nominatif du patron (S28), jamais automatique.
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  SelectField,
  Stepper,
  TextField,
  useToast,
} from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { count } from '../lib/text.ts';
import { useAuthorization } from './approvals.tsx';
import type { ReceivingView } from './deliveries.tsx';

/** Compteur avec intitulé visible : sur une ligne de livraison, chaque quantité doit se lire sans deviner. */
export function Qty(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="nx-field">
      <span className="nx-field__label">{props.label}</span>
      <Stepper editable {...props} />
    </div>
  );
}
type Variance = ReceivingView['variances'][number];

const placeOf = (view: ReceivingView, id: string) => {
  const l = view.locations.find((x) => x.id === id);
  return l ? (l.counterName ? `${l.counterName} · ${l.name}` : l.name) : 'Emplacement';
};

/** S33 / S43 : restes trouvés à la reprise, comptés à l'aveugle avant tout mouvement. */
export function RemainderCheck(props: { view: ReceivingView; reload: () => void }) {
  const { view } = props;
  const svc = useService();
  const toast = useToast();
  const ctl = view.control;
  const [location, setLocation] = useState('');
  const [found, setFound] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [lateReason, setLateReason] = useState('');
  if (!ctl)
    return (
      <EmptyState icon="clock" title="Aucune soirée ouverte">
        Le contrôle des restes se fait à l’ouverture de la soirée, avant tout mouvement.
      </EmptyState>
    );
  const loc = ctl.locations.find((l) => l.id === location) ?? ctl.locations[0];
  const products = (loc?.products ?? [])
    .map((id) => view.products.find((p) => p.id === id))
    .filter((p) => p !== undefined);
  const missing = products.filter((p) => found[p.id] === undefined).length;
  // Mode flexible : contrôle tardif exceptionnel, motivé ; l'écart reste « période indéterminée ».
  const late = loc !== undefined && loc.moved && !loc.checked && ctl.mode === 'flexible';
  const status = (l: (typeof ctl.locations)[number]) =>
    l.checked ? 'Contrôlé' : l.moved ? 'Mouvement déjà fait' : 'À contrôler';

  async function submit() {
    if (!loc) return;
    setBusy(true);
    try {
      await svc.capture('stock.count', {
        countId: uuidv7(),
        locationId: loc.id,
        kind: 'opening',
        ...(late ? { lateReason: lateReason.trim() } : {}),
        lines: products.map((p) => ({ productId: p.id, countedQty: found[p.id] ?? 0 })),
      });
      toast('pending', 'Restes envoyés · en attente de confirmation du serveur');
      setFound({});
      setLateReason('');
      props.reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nx-ops-split" data-remainder-check>
      <Card title="Emplacements">
        <div className="nx-stack">
          <p className="nx-subtle">
            {ctl.nightLabel}
            {ctl.previousLabel ? ` · un écart revient à « ${ctl.previousLabel} »` : ''}
          </p>
          <SelectField
            label="Emplacement"
            value={loc?.id ?? ''}
            onChange={(v) => {
              setLocation(v);
              setFound({});
            }}
            options={ctl.locations.map((l) => ({
              value: l.id,
              label: `${placeOf(view, l.id)} · ${status(l)}`,
            }))}
          />
          {loc && (
            <Badge tone={loc.checked ? 'confirmed' : loc.moved ? 'error' : 'pending'}>
              {status(loc)}
            </Badge>
          )}
          <p className="nx-subtle">
            Comptez ce qui est physiquement là, sans regarder la fiche de la veille. L’écart est
            rattaché à la soirée précédente et part à l’examen ; les apports d’aujourd’hui viennent
            ensuite.
          </p>
        </div>
      </Card>
      <Card title="Restes trouvés">
        {!loc ? null : loc.checked ? (
          <Banner tone="confirmed" title="Restes contrôlés">
            Ce reste confirmé sert de base à la soirée.
          </Banner>
        ) : loc.moved && !late ? (
          <Banner tone="error" title="Contrôle impossible">
            Un mouvement a déjà eu lieu ici : l’écart d’hier se mêlerait aux apports d’aujourd’hui.
            Faites un comptage ponctuel depuis le comptoir.
          </Banner>
        ) : products.length === 0 ? (
          <EmptyState icon="box" title="Rien laissé ici">
            Aucun article n’était attendu à cet emplacement.
          </EmptyState>
        ) : !view.caps.count ? (
          <Banner tone="pending" title="Lecture seule">
            Seul le gérant affecté compte cet emplacement.
          </Banner>
        ) : (
          <div className="nx-stack">
            {late && (
              <>
                <Banner tone="pending" title="Contrôle tardif exceptionnel">
                  Des mouvements ont déjà eu lieu ici : le serveur les reconstitue, mais l’écart ne
                  peut plus être séparé entre hier et aujourd’hui. Il restera « période indéterminée
                  ».
                </Banner>
                <TextField
                  label="Motif du retard"
                  value={lateReason}
                  onValue={setLateReason}
                  maxLength={300}
                  placeholder="Ex. : gérant arrivé après la première livraison"
                />
              </>
            )}
            <div className="nx-count-grid">
              {products.map((p) => (
                <Qty
                  key={p.id}
                  label={p.name}
                  value={found[p.id] ?? 0}
                  min={0}
                  max={9999}
                  onChange={(v) => setFound({ ...found, [p.id]: v })}
                />
              ))}
            </div>
            <Button
              icon="checkCircle"
              disabled={busy || missing > 0 || (late && lateReason.trim().length < 3)}
              onClick={() => void submit()}
            >
              {missing > 0
                ? `Reste ${count(missing, 'produit', 'produits')} à compter`
                : 'Valider les restes'}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

/** S28 : écarts à examiner et appariement d'un excédent avec un manquant opposé. */
export function VarianceMatch(props: { view: ReceivingView; reload: () => void }) {
  const { view } = props;
  const svc = useService();
  const [pair, setPair] = useState<{ plus: Variance; minus: Variance } | null>(null);
  const [recount, setRecount] = useState<Variance | null>(null);
  const pairsOf = (v: Variance) =>
    v.qty > 0
      ? view.variances.filter(
          (m) => m.productId === v.productId && m.locationId !== v.locationId && m.qty === -v.qty,
        )
      : [];
  const canMatch = (view.caps.match || view.caps.decide) && svc.snap !== null;
  return (
    <div className="nx-stack nx-stack--lg" data-variance-match>
      <Card title="Écarts à examiner" flush>
        <div className="nx-stack" style={{ padding: 16 }}>
          {view.variances.length === 0 && (
            <EmptyState icon="checkCircle" title="Aucun écart en attente">
              Les écarts de comptage apparaîtront ici.
            </EmptyState>
          )}
          {view.variances.map((v) => (
            <div key={v.id} className="nx-variance" data-variance={v.id}>
              <div className="nx-variance__head">
                <span>
                  <span className="nx-orow__title">{v.productName}</span>
                  <span className="nx-orow__sub" style={{ display: 'block' }}>
                    {v.locationName} ·{' '}
                    {v.attribution === 'undetermined'
                      ? 'période indéterminée'
                      : (v.nightLabel ?? 'hors soirée')}{' '}
                    · {timeText(v.at)}
                  </span>
                </span>
                <span className="nx-row" style={{ gap: 8 }}>
                  <Badge tone={v.qty > 0 ? 'pending' : 'error'}>
                    {v.qty > 0 ? `+${String(v.qty)}` : String(v.qty)}
                  </Badge>
                  <span className="nx-num">{fgText(Math.abs(v.valueFg))}</span>
                </span>
              </div>
              {canMatch &&
                pairsOf(v).map((m) => (
                  <Button
                    key={m.id}
                    variant="secondary"
                    icon="swap"
                    onClick={() => setPair({ plus: v, minus: m })}
                  >
                    Rapprocher du manquant de {m.locationName} ({m.qty})
                  </Button>
                ))}
              {svc.snap !== null && view.caps.count && v.countId && v.lastCounted !== null && (
                <Button variant="secondary" icon="pencil" onClick={() => setRecount(v)}>
                  Recompter (erreur de saisie)
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>
      {view.matches.length > 0 && (
        <Card title="Rapprochements validés" flush>
          <div className="nx-stack" style={{ padding: 16 }} data-matches>
            {view.matches.map((m) => (
              <p key={m.id} className="nx-subtle">
                {m.productName} · {count(m.qty, 'unité', 'unités')} de {m.minusLocation} vers{' '}
                {m.plusLocation} · {plainName(m.validatedBy)}
                {m.authorizedBy && m.authorizedBy !== m.validatedBy
                  ? `, accord de ${plainName(m.authorizedBy)}`
                  : ''}{' '}
                · {m.reason}
              </p>
            ))}
          </div>
        </Card>
      )}
      {recount && svc.snap && (
        <RecountDialog
          variance={recount}
          onClose={() => {
            setRecount(null);
            props.reload();
          }}
        />
      )}
      {pair && svc.snap && (
        <MatchDialog
          pair={pair}
          onClose={() => {
            setPair(null);
            props.reload();
          }}
        />
      )}
    </div>
  );
}

function MatchDialog(props: { pair: { plus: Variance; minus: Variance }; onClose: () => void }) {
  const { plus, minus } = props.pair;
  const toast = useToast();
  const auth = useAuthorization('s28.valider_un_rapprochement');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const build = (a: Parameters<Parameters<typeof auth.run>[1]>[0]) => ({
    matchId: uuidv7(),
    plusVarianceId: plus.id,
    minusVarianceId: minus.id,
    reason: reason.trim(),
    authorization: a,
  });
  return (
    <ConfirmDialog
      open
      icon="swap"
      title="Rapprocher deux écarts"
      confirmLabel="Valider le rapprochement"
      busy={busy}
      confirmDisabled={reason.trim().length < 3 || auth.problem !== null}
      onCancel={props.onClose}
      onConfirm={() => {
        setBusy(true);
        void auth
          .run('stock.variance_match', build)
          .then((r) => {
            toast(
              'pending',
              r === 'requested'
                ? 'Demande d’accord envoyée'
                : 'Rapprochement envoyé · en attente de confirmation du serveur',
            );
            props.onClose();
          })
          .catch((e: unknown) =>
            toast('error', e instanceof Error ? e.message : 'Saisie impossible'),
          )
          .finally(() => setBusy(false));
      }}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }}>
        <p>
          {plus.productName} : +{plus.qty} à {plus.locationName}, {minus.qty} à {minus.locationName}
          . Les deux écarts se soldent ensemble ; le total du stock ne change pas.
        </p>
        <TextField
          label="Motif"
          value={reason}
          onValue={setReason}
          maxLength={300}
          placeholder="Ex. : transfert non saisi pendant le rush"
        />
        {auth.ui('stock.variance_match', build)}
      </div>
    </ConfirmDialog>
  );
}

/** 3.3 : recomptage après une erreur de saisie ; le comptage initial reste intact. */
function RecountDialog(props: { variance: Variance; onClose: () => void }) {
  const v = props.variance;
  const toast = useToast();
  const svc = useService();
  // Celui qui a compté ne s'autorise pas lui-même à corriger son comptage.
  const auth = useAuthorization(
    's44.examiner_les_ecarts_de_stock',
    0,
    false,
    v.countedBy === svc.snap?.me.memberId,
  );
  const [qty, setQty] = useState(v.lastCounted ?? 0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const build = (a: Parameters<Parameters<typeof auth.run>[1]>[0]) => ({
    recountId: uuidv7(),
    countId: v.countId ?? '',
    lines: [{ productId: v.productId, countedQty: qty }],
    reason: reason.trim(),
    authorization: a,
  });
  return (
    <ConfirmDialog
      open
      icon="pencil"
      title="Recompter"
      confirmLabel="Enregistrer le recomptage"
      busy={busy}
      confirmDisabled={reason.trim().length < 3 || qty === v.lastCounted || auth.problem !== null}
      onCancel={props.onClose}
      onConfirm={() => {
        setBusy(true);
        void auth
          .run('stock.recount', build)
          .then((r) => {
            toast(
              'pending',
              r === 'requested'
                ? 'Demande d’accord envoyée'
                : 'Recomptage envoyé · en attente de confirmation du serveur',
            );
            props.onClose();
          })
          .catch((e: unknown) =>
            toast('error', e instanceof Error ? e.message : 'Saisie impossible'),
          )
          .finally(() => setBusy(false));
      }}
    >
      <div className="nx-stack" style={{ textAlign: 'left' }}>
        <p>
          {v.productName} · {v.locationName} : saisi {v.lastCounted ?? 0}. Le comptage initial est
          conservé ; seule la différence passe au registre.
        </p>
        <Qty label="Quantité corrigée" value={qty} min={0} max={9999} onChange={setQty} />
        <TextField
          label="Motif"
          value={reason}
          onValue={setReason}
          maxLength={300}
          placeholder="Ex. : un carton oublié derrière le frigo"
        />
        {auth.ui('stock.recount', build)}
      </div>
    </ConfirmDialog>
  );
}
