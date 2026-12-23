// 3.4 (S21) : bouteilles entamées suivies une à une, en ml entiers. Mesurer le reste, transférer vers un autre
// comptoir, déclarer une perte. Le serveur fait foi : l'écart d'une mesure part au registre en ml, sans déduire
// une bouteille entière. Saisie hors ligne : l'opération attend dans la boîte d'envoi.
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  ConfirmDialog,
  EmptyState,
  Icon,
  ListItem,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';

interface Bottle {
  id: string;
  number: number;
  productId: string;
  product: string;
  volumeMl: number;
  ml: number;
  locationId: string;
  openedAt: string;
  lastMeasure: { at: string; measuredMl: number; deltaMl: number } | null;
}

interface BottlesView {
  canHandle: boolean;
  locations: { id: string; name: string }[];
  products: { id: string; name: string; volumeMl: number }[];
  bottles: Bottle[];
}

type Action =
  | { kind: 'measure'; bottle: Bottle; ml: string; note: string }
  | { kind: 'transfer'; bottle: Bottle; to: string }
  | { kind: 'loss'; bottle: Bottle; ml: string; cause: Cause; reason: string }
  | { kind: 'open'; productId: string; locationId: string };

const CAUSES = [
  { value: 'spilled', label: 'Renversé' },
  { value: 'broken', label: 'Cassé' },
  { value: 'evaporation', label: 'Évaporation' },
] as const;
type Cause = (typeof CAUSES)[number]['value'];
const asCause = (v: string): Cause => (v === 'broken' || v === 'evaporation' ? v : 'spilled');
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 5);

export function BottlesPanel() {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [view, setView] = useState<BottlesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    s
      .call<BottlesView>('/club/stock/bottles')
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [svc.snap]);

  async function send() {
    if (!action) return;
    setBusy(true);
    try {
      if (action.kind === 'measure')
        await svc.capture('bottle.measure', {
          measureId: uuidv7(),
          bottleId: action.bottle.id,
          measuredMl: Number(action.ml),
          ...(action.note.trim() ? { note: action.note.trim() } : {}),
        });
      else if (action.kind === 'transfer')
        await svc.capture('bottle.transfer', {
          transferId: uuidv7(),
          bottleId: action.bottle.id,
          toLocationId: action.to,
        });
      else if (action.kind === 'loss')
        await svc.capture('bottle.loss', {
          lossId: uuidv7(),
          bottleId: action.bottle.id,
          ml: Number(action.ml),
          cause: action.cause,
          reason: action.reason.trim(),
        });
      else
        await svc.capture('bottle.open', {
          bottleId: uuidv7(),
          productId: action.productId,
          locationId: action.locationId,
        });
      toast('pending', 'Envoyée · en attente de confirmation du serveur');
      setAction(null);
      void load();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  if (error && !view)
    return (
      <Banner tone="error" title="Lecture impossible">
        {error}
      </Banner>
    );
  if (!view) return <Skeleton />;
  const valid =
    action === null
      ? false
      : action.kind === 'measure'
        ? action.ml !== '' && Number(action.ml) <= action.bottle.volumeMl
        : action.kind === 'transfer'
          ? action.to !== ''
          : action.kind === 'loss'
            ? Number(action.ml) > 0 && action.reason.trim().length >= 3
            : action.productId !== '' && action.locationId !== '';
  const title =
    action?.kind === 'measure'
      ? 'Mesurer le reste'
      : action?.kind === 'transfer'
        ? 'Transférer la bouteille'
        : action?.kind === 'loss'
          ? 'Déclarer une perte'
          : 'Ouvrir une bouteille';

  return (
    <div className="nx-stack" data-bottles-panel>
      {view.canHandle && view.products.length > 0 && view.locations.length > 0 && (
        <div className="nx-row nx-row--wrap" style={{ gap: 10 }}>
          <Button
            variant="secondary"
            icon="plus"
            onClick={() =>
              setAction({
                kind: 'open',
                productId: view.products[0]?.id ?? '',
                locationId: view.locations[0]?.id ?? '',
              })
            }
          >
            Ouvrir une bouteille
          </Button>
        </div>
      )}
      {view.locations.length === 0 ? (
        <EmptyState icon="bottle" title="Aucun comptoir à votre charge">
          Les bouteilles entamées apparaissent ici pour les comptoirs dont vous êtes responsable.
        </EmptyState>
      ) : (
        view.locations.map((loc) => {
          const here = view.bottles.filter((b) => b.locationId === loc.id);
          return (
            <Card
              key={loc.id}
              title={loc.name}
              action={
                <Badge tone="neutral">
                  {count(here.length, 'bouteille entamée', 'bouteilles entamées')}
                </Badge>
              }
            >
              {here.length === 0 ? (
                <p className="nx-muted">Aucune bouteille entamée.</p>
              ) : (
                <ul className="nx-list" data-bottles={loc.id}>
                  {here.map((b) => (
                    <li key={b.id} data-bottle={b.number}>
                      <ListItem
                        icon={<Icon name="bottle" />}
                        title={`${b.product} · bouteille n° ${String(b.number)}`}
                        subtitle={[
                          `${String(b.ml)} ml restants sur ${String(b.volumeMl)} ml (théorique)`,
                          b.lastMeasure
                            ? `mesurée ${String(b.lastMeasure.measuredMl)} ml à ${timeText(b.lastMeasure.at)}${
                                b.lastMeasure.deltaMl !== 0
                                  ? ` · écart ${b.lastMeasure.deltaMl > 0 ? '+' : ''}${String(b.lastMeasure.deltaMl)} ml`
                                  : ''
                              }`
                            : `ouverte à ${timeText(b.openedAt)}`,
                        ].join(' · ')}
                        end={
                          view.canHandle ? (
                            <span className="nx-row nx-row--wrap" style={{ gap: 8 }}>
                              <Button
                                variant="secondary"
                                icon="pencil"
                                onClick={() =>
                                  setAction({ kind: 'measure', bottle: b, ml: '', note: '' })
                                }
                              >
                                Mesurer
                              </Button>
                              <Button
                                variant="ghost"
                                icon="swap"
                                aria-label={`Transférer la bouteille n° ${String(b.number)}`}
                                disabled={view.locations.length < 2}
                                onClick={() => setAction({ kind: 'transfer', bottle: b, to: '' })}
                              />
                              <Button
                                variant="ghost"
                                icon="alert"
                                aria-label={`Déclarer une perte · bouteille n° ${String(b.number)}`}
                                onClick={() =>
                                  setAction({
                                    kind: 'loss',
                                    bottle: b,
                                    ml: '',
                                    cause: 'spilled',
                                    reason: '',
                                  })
                                }
                              />
                            </span>
                          ) : undefined
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })
      )}
      <ConfirmDialog
        open={action !== null}
        icon="bottle"
        title={title}
        confirmLabel="Envoyer"
        busy={busy}
        confirmDisabled={!valid}
        onCancel={() => setAction(null)}
        onConfirm={() => void send()}
      >
        {action && (
          <div className="nx-stack" style={{ textAlign: 'left' }}>
            {action.kind === 'measure' && (
              <>
                <TextField
                  label={`Reste mesuré (ml) · ${action.bottle.product} n° ${String(action.bottle.number)}`}
                  inputMode="numeric"
                  value={action.ml}
                  onValue={(v) => setAction({ ...action, ml: digits(v) })}
                  hint="0 ml : bouteille terminée. L’écart éventuel part au registre en ml."
                />
                <TextAreaField
                  label="Note (facultative)"
                  value={action.note}
                  onValue={(v) => setAction({ ...action, note: v })}
                  maxLength={200}
                />
              </>
            )}
            {action.kind === 'transfer' && (
              <SelectField
                label="Vers"
                value={action.to}
                onChange={(v) => setAction({ ...action, to: v })}
                options={[
                  { value: '', label: 'Choisir un emplacement' },
                  ...view.locations
                    .filter((l) => l.id !== action.bottle.locationId)
                    .map((l) => ({ value: l.id, label: l.name })),
                ]}
              />
            )}
            {action.kind === 'loss' && (
              <>
                <Chips
                  label="Cause"
                  value={action.cause}
                  onChange={(v) => setAction({ ...action, cause: asCause(v) })}
                  items={CAUSES}
                />
                <TextField
                  label="Volume perdu (ml)"
                  inputMode="numeric"
                  value={action.ml}
                  onValue={(v) => setAction({ ...action, ml: digits(v) })}
                />
                <TextAreaField
                  label="Motif"
                  value={action.reason}
                  onValue={(v) => setAction({ ...action, reason: v })}
                  maxLength={300}
                />
              </>
            )}
            {action.kind === 'open' && (
              <>
                <SelectField
                  label="Boisson"
                  value={action.productId}
                  onChange={(v) => setAction({ ...action, productId: v })}
                  options={view.products.map((p) => ({
                    value: p.id,
                    label: `${p.name} · ${String(p.volumeMl)} ml`,
                  }))}
                />
                <SelectField
                  label="Emplacement"
                  value={action.locationId}
                  onChange={(v) => setAction({ ...action, locationId: v })}
                  options={view.locations.map((l) => ({ value: l.id, label: l.name }))}
                />
                <p className="nx-muted">
                  Une bouteille pleine sort du stock du comptoir ; sinon elle s’ouvre d’elle-même à
                  la première dose servie.
                </p>
              </>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
