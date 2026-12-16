// D45 (précisé par D51) : déclaration par code de secours, quand ni la caméra ni le réseau ne sont là.
// Une déclaration n'encaisse rien, ne confirme aucune remise d'argent et ne sort aucun stock : elle est
// rapprochée de la saisie signée d'origine (« Confirmé ») ou passe « À vérifier » chez le gérant.
import { normalizeRescue } from '@noctis/domain';
import type { RescueDeclarationView } from '@noctis/sync/service';
import {
  Badge,
  Button,
  Card,
  Chips,
  ListItem,
  Icon,
  StatePill,
  TextField,
  useToast,
} from '@noctis/ui';
import { useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, plainName, timeText, useService } from '../lib/service.tsx';
import { SEND_STATE } from '../lib/view.ts';

type Kind = RescueDeclarationView['kind'];
const KINDS: { value: Kind; label: string }[] = [
  { value: 'order', label: 'Commande' },
  { value: 'payment', label: 'Encaissement' },
  { value: 'cash_handover', label: 'Remise d’argent' },
  { value: 'other', label: 'Autre' },
];
const kindLabel = (k: Kind) => KINDS.find((x) => x.value === k)?.label ?? k;
const REVIEW: Record<NonNullable<RescueDeclarationView['reviewReason']>, string> = {
  kind_mismatch: 'la nature ne correspond pas à la saisie d’origine',
  amount_mismatch: 'le montant ne correspond pas à la saisie d’origine',
  night_mismatch: 'la saisie d’origine appartient à une autre soirée',
  missing: 'la saisie d’origine n’est pas arrivée',
};
const digits = (v: string) => Number(v.replace(/\D/g, '') || '0');

export function RescueCard() {
  const svc = useService();
  const toast = useToast();
  const snap = svc.snap;
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<Kind>('order');
  const [amount, setAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const night = snap?.night ?? null;
  const valid = normalizeRescue(code);
  const typed = code.replace(/[\s-]/g, '').length;
  const locals = svc.pending.filter((o) => o.type === 'rescue.declare');

  async function declare() {
    if (!valid || !night) return;
    setBusy(true);
    try {
      await svc.capture('rescue.declare', {
        declarationId: uuidv7(),
        nightId: night.id,
        code: valid,
        kind,
        ...(amount > 0 ? { amountFg: amount } : {}),
      });
      toast('pending', 'Déclaration enregistrée sur ce téléphone · rien n’est encaissé');
      setCode('');
      setAmount(0);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Sans caméra : déclarer par code de secours">
      <div className="nx-stack">
        <p className="nx-subtle">
          Saisissez le code de 8 caractères affiché sous le QR du collègue. La déclaration ne vaut
          ni paiement, ni remise d’argent, ni sortie de stock : elle sera rapprochée de la saisie
          signée de son téléphone.
        </p>
        <form
          className="nx-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void declare();
          }}
        >
          <TextField
            label="Code de secours"
            icon="key"
            value={code}
            onValue={(v) => setCode(v.toUpperCase())}
            placeholder="XXXX-XXXX"
            maxLength={10}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            error={typed >= 8 && !valid ? 'Code invalide : vérifiez chaque caractère.' : null}
            hint={valid ? `Code valide : ${valid}` : 'O se lit 0 ; I et L se lisent 1.'}
          />
          <Chips
            label="Nature de la saisie"
            value={kind}
            onChange={(v) => setKind(v)}
            items={KINDS}
          />
          {kind !== 'order' && kind !== 'other' && (
            <TextField
              label="Montant annoncé (FG, facultatif)"
              inputMode="numeric"
              value={amount ? new Intl.NumberFormat('fr-FR').format(amount) : ''}
              onValue={(v) => setAmount(digits(v))}
            />
          )}
          <Button
            type="submit"
            variant="secondary"
            block
            icon="clipboard"
            busy={busy}
            disabled={!valid || !night}
          >
            Déclarer
          </Button>
          {!night && <p className="nx-subtle">Aucune soirée en cours sur ce téléphone.</p>}
        </form>
        {(locals.length > 0 || (snap?.rescueDeclarations.length ?? 0) > 0) && (
          <ul
            className="nx-stack nx-stack--sm"
            style={{ listStyle: 'none', margin: 0, padding: 0 }}
          >
            {locals.map((o) => {
              const p = o.env.payload as { code: string; kind: Kind };
              return (
                <li key={o.id}>
                  <ListItem
                    icon={<Icon name="clipboard" />}
                    title={`${p.code} · ${kindLabel(p.kind)}`}
                    subtitle="Déclaration"
                    end={
                      <StatePill tone={SEND_STATE[o.status].tone}>
                        {SEND_STATE[o.status].label}
                      </StatePill>
                    }
                  />
                </li>
              );
            })}
            {snap?.rescueDeclarations
              .slice()
              .reverse()
              .map((d) => (
                <li key={d.id} data-rescue-declaration={d.status}>
                  <ListItem
                    icon={<Icon name="clipboard" />}
                    title={`${d.code} · ${kindLabel(d.kind)}${d.amountFg ? ` · ${fgText(d.amountFg)}` : ''}`}
                    subtitle={
                      d.status === 'matched'
                        ? `Rapprochée de la saisie de ${plainName(d.matchedByName ?? '')}`
                        : d.status === 'to_review'
                          ? `À vérifier : ${d.reviewReason ? REVIEW[d.reviewReason] : ''}`
                          : `Déclarée à ${timeText(d.declaredAt)} par ${plainName(d.declaredByName)} · en attente de la saisie d’origine`
                    }
                    end={
                      d.status === 'matched' ? (
                        <Badge tone="confirmed">Confirmé</Badge>
                      ) : d.status === 'to_review' ? (
                        <Badge tone="error">À vérifier</Badge>
                      ) : (
                        <Badge tone="pending">En attente</Badge>
                      )
                    }
                  />
                </li>
              ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
