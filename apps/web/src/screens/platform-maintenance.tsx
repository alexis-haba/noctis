// D64 (A2) : le Super Admin programme une maintenance (motif interne, message affiché, début, fin prévue)
// ou la clôt avec un motif. Tout est journalisé côté serveur ; une fenêtre n'est jamais modifiée.
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  ListItem,
  Segmented,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@noctis/ui';
import { useEffect, useState } from 'react';
import { errorText } from '../lib/api.ts';
import { refreshMaintenance, whenText } from '../lib/maintenance.ts';
import { useSession } from '../lib/session.tsx';

interface Row {
  id: string;
  reason: string;
  message: string;
  startsAt: string;
  endsAt: string;
  endedAt: string | null;
  endReason: string | null;
}

const DURATIONS = [
  { value: '30', label: '30 min' },
  { value: '60', label: '1 h' },
  { value: '120', label: '2 h' },
  { value: '240', label: '4 h' },
] as const;
type Duration = (typeof DURATIONS)[number]['value'];

/** Heure de Conakry = UTC (aucun changement d'heure) : la saisie locale s'écrit telle quelle en UTC. */
const localValue = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const nextSlot = () => Math.ceil(Date.now() / 300_000) * 300_000 + 15 * 60_000;

function stateOf(
  r: Row,
  now: number,
): { label: string; tone: 'pending' | 'confirmed' | 'neutral' } {
  if (r.endedAt) return { label: 'Close', tone: 'neutral' };
  const start = Date.parse(r.startsAt);
  const end = Date.parse(r.endsAt);
  if (now >= end) return { label: 'Terminée', tone: 'neutral' };
  if (now >= start) return { label: 'En cours', tone: 'pending' };
  return { label: 'Prévue', tone: 'confirmed' };
}

export function MaintenanceCard() {
  const s = useSession();
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = {
    start: localValue(nextSlot()),
    duration: '60' as Duration,
    message: '',
    reason: '',
  };
  const [f, setF] = useState(empty);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<{ row: Row; reason: string } | null>(null);

  async function load() {
    try {
      setRows((await s.call<{ rows: Row[] }>('/platform/maintenance')).rows);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void load();
  }, [s.tokens?.accessToken]);

  const startMs = Date.parse(`${f.start}:00Z`);
  const endMs = startMs + Number(f.duration) * 60_000;
  const valid =
    Number.isFinite(startMs) &&
    endMs > Date.now() &&
    f.message.trim().length >= 3 &&
    f.reason.trim().length >= 3;

  async function schedule() {
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    try {
      await s.call('/platform/maintenance', {
        startsAt: new Date(startMs).toISOString(),
        endsAt: new Date(endMs).toISOString(),
        message: f.message.trim(),
        reason: f.reason.trim(),
      });
      toast('confirmed', 'Maintenance programmée');
      setF({ ...empty, start: localValue(nextSlot()) });
      setTouched(false);
      await Promise.all([load(), refreshMaintenance()]);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!ending || ending.reason.trim().length < 3) return;
    try {
      await s.call(`/platform/maintenance/${ending.row.id}/end`, { reason: ending.reason.trim() });
      toast('confirmed', 'Maintenance close : le service reprend');
      setEnding(null);
      await Promise.all([load(), refreshMaintenance()]);
    } catch (e) {
      toast('error', errorText(e));
    }
  }

  const now = Date.now();
  return (
    <Card title="Maintenance (D64)" action={<Badge tone="violet">Super Admin</Badge>}>
      <div className="nx-stack" data-maintenance-admin>
        <p className="nx-muted">
          Pendant une maintenance, les appareils affichent « Maintenance » (jamais « Hors ligne »)
          et gardent leurs saisies, envoyées à la fin. Annoncée aux appareils 24 h avant.
        </p>
        {error ? (
          <Banner tone="error" title="Lecture impossible">
            {error}
          </Banner>
        ) : !rows ? (
          <Skeleton height={56} />
        ) : rows.length === 0 ? (
          <p className="nx-subtle">Aucune maintenance programmée.</p>
        ) : (
          <div className="nx-stack nx-stack--sm">
            {rows.slice(0, 6).map((r) => {
              const st = stateOf(r, now);
              const open = !r.endedAt && now < Date.parse(r.endsAt);
              return (
                <ListItem
                  key={r.id}
                  title={`${whenText(r.startsAt)} → ${whenText(r.endsAt)}`}
                  subtitle={`${r.message} · Motif : ${r.reason}${r.endReason ? ` · Clôture : ${r.endReason}` : ''}`}
                  end={
                    <span className="nx-row" style={{ gap: 8 }}>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {open && (
                        <Button
                          variant="secondary"
                          onClick={() => setEnding({ row: r, reason: '' })}
                          aria-label={`Clore · ${whenText(r.startsAt)}`}
                        >
                          Clore
                        </Button>
                      )}
                    </span>
                  }
                />
              );
            })}
          </div>
        )}
        <form
          className="nx-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void schedule();
          }}
        >
          <TextField
            label="Début (heure de Conakry)"
            type="datetime-local"
            value={f.start}
            onValue={(v) => setF({ ...f, start: v })}
          />
          <Segmented
            label="Durée prévue"
            value={f.duration}
            onChange={(v) => setF({ ...f, duration: v })}
            options={DURATIONS.map((d) => ({ value: d.value, label: d.label }))}
          />
          {Number.isFinite(endMs) && (
            <p className="nx-subtle" data-maintenance-planned-end>
              Fin prévue : {whenText(new Date(endMs).toISOString())}
            </p>
          )}
          <TextAreaField
            label="Message affiché sur les appareils"
            value={f.message}
            onValue={(v) => setF({ ...f, message: v })}
            maxLength={280}
            placeholder="Ex. : mise à jour de NOCTIS, retour prévu à 05 h 30."
            error={touched && f.message.trim().length < 3 ? 'Message obligatoire.' : null}
          />
          <TextAreaField
            label="Motif (interne, journalisé)"
            value={f.reason}
            onValue={(v) => setF({ ...f, reason: v })}
            maxLength={500}
            error={touched && f.reason.trim().length < 3 ? 'Motif obligatoire.' : null}
          />
          {touched && Number.isFinite(endMs) && endMs <= Date.now() && (
            <p className="nx-field__error">La fin prévue doit être future.</p>
          )}
          <Button type="submit" icon="wrench" busy={busy}>
            Programmer la maintenance
          </Button>
        </form>
      </div>
      <ConfirmDialog
        open={ending !== null}
        icon="wrench"
        title="Clore la maintenance"
        confirmLabel="Clore et reprendre le service"
        cancelLabel="Annuler"
        onConfirm={() => void end()}
        onCancel={() => setEnding(null)}
      >
        <TextAreaField
          label="Motif de clôture"
          value={ending?.reason ?? ''}
          onValue={(reason) => ending && setEnding({ ...ending, reason })}
          maxLength={500}
        />
      </ConfirmDialog>
    </Card>
  );
}
