// D100 : « Règles de gestion ». Par domaine ; portée établissement → espace → comptoir → emplacement (héritage).
// Pour chaque règle : explication, valeur recommandée, conséquences, valeur actuelle et origine, retour à la valeur
// héritée ou recommandée ; historique (auteur, date, ancienne et nouvelle valeur). Seul le patron modifie.
import {
  Badge,
  Banner,
  Button,
  Card,
  Chips,
  Segmented,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@noctis/ui';
import type { RuleDef, RuleScope, RuleValue } from '@noctis/domain';
import { useEffect, useState } from 'react';
import { uuidv7 } from '../lib/device.ts';
import { fgText, timeText, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';

interface RulesView {
  canEdit: boolean;
  defs: RuleDef[];
  scopes: { scope: RuleScope; id: string | null; name: string; parentName: string | null }[];
  values: { key: string; scope: RuleScope; id: string | null; value: RuleValue; source: string }[];
  history: {
    key: string;
    scope: RuleScope;
    scopeName: string;
    value: RuleValue | null;
    previous: RuleValue | null;
    by: string;
    at: string;
    reason: string | null;
  }[];
}

const DOMAINS: { value: RuleDef['domain']; label: string }[] = [
  { value: 'stock', label: 'Stock' },
  { value: 'supply', label: 'Approvisionnement' },
];
const SCOPE_LABEL: Record<RuleScope, string> = {
  club: 'Établissement',
  area: 'Espace',
  counter: 'Comptoir',
  location: 'Emplacement',
};
const SOURCE: Record<string, string> = {
  default: 'Valeur recommandée',
  club: 'Établissement',
  area: 'Espace',
  counter: 'Comptoir',
  location: 'Emplacement',
};

export function show(def: RuleDef, v: RuleValue | null): string {
  if (v === null) return 'Valeur héritée';
  if (def.type.kind === 'bool') return v === true ? 'Oui' : 'Non';
  if (def.type.kind === 'enum')
    return def.type.options.find((o) => o.value === v)?.label ?? String(v);
  if (def.type.unit === 'FG') return Number(v) === 0 ? 'Aucun' : fgText(Number(v));
  return `${String(v)} ${def.type.unit}`;
}

function RuleRow(props: {
  def: RuleDef;
  scope: RulesView['scopes'][number];
  current: RulesView['values'][number] | undefined;
  canEdit: boolean;
  onSave: (value: RuleValue | null) => Promise<void>;
}) {
  const { def, current } = props;
  const [draft, setDraft] = useState<string>(current ? String(current.value) : '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(current ? String(current.value) : ''), [current?.value]);
  const own = current?.source === props.scope.scope;
  const save = async (v: RuleValue | null) => {
    setBusy(true);
    try {
      await props.onSave(v);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="nx-rule" data-rule={def.key}>
      <div className="nx-rule__head">
        <strong>{def.label}</strong>
        <Badge tone={own ? 'violet' : 'neutral'}>
          {current
            ? `${show(def, current.value)} · ${SOURCE[current.source] ?? current.source}`
            : '—'}
        </Badge>
      </div>
      <p className="nx-subtle">{def.help}</p>
      <p className="nx-subtle">
        Recommandé : <strong>{show(def, def.recommended)}</strong> · {def.consequences}
        {def.effect === 'next_night' ? ' Prend effet à la prochaine soirée.' : ''}
      </p>
      {props.canEdit && (
        <div className="nx-actions">
          {def.type.kind === 'bool' && (
            <Segmented
              label={def.label}
              value={current?.value === true ? 'yes' : 'no'}
              onChange={(v) => void save(v === 'yes')}
              options={[
                { value: 'yes', label: 'Oui' },
                { value: 'no', label: 'Non' },
              ]}
            />
          )}
          {def.type.kind === 'enum' && (
            <SelectField
              label="Valeur"
              value={String(current?.value ?? def.recommended)}
              onChange={(v) => void save(v)}
              options={def.type.options.map((o) => ({ value: o.value, label: o.label }))}
            />
          )}
          {def.type.kind === 'int' && (
            <>
              <TextField
                label={`Valeur (${def.type.unit})`}
                inputMode="numeric"
                value={draft}
                onValue={(v) => setDraft(v.replace(/\D/g, ''))}
              />
              <Button
                variant="secondary"
                busy={busy}
                disabled={draft === '' || Number(draft) === current?.value}
                onClick={() => void save(Number(draft))}
              >
                Enregistrer
              </Button>
            </>
          )}
          {own && (
            <Button variant="ghost" icon="refresh" busy={busy} onClick={() => void save(null)}>
              {props.scope.scope === 'club'
                ? 'Rétablir la valeur recommandée'
                : 'Rétablir la valeur héritée'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function BusinessRulesCard() {
  const s = useSession();
  const svc = useService();
  const toast = useToast();
  const [view, setView] = useState<RulesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [domain, setDomain] = useState<RuleDef['domain']>('stock');
  const [scopeKey, setScopeKey] = useState('club');
  const load = () =>
    s
      .call<RulesView>('/club/rules')
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  useEffect(() => {
    void load();
  }, [svc.snap]);
  if (error)
    return (
      <Card title="Règles de gestion">
        <Banner tone="error" title="Lecture impossible">
          {error}
        </Banner>
      </Card>
    );
  if (!view)
    return (
      <Card title="Règles de gestion">
        <Skeleton />
      </Card>
    );
  const scope = view.scopes.find((x) => (x.id ?? 'club') === scopeKey) ?? view.scopes[0];
  if (!scope) return null;
  const defs = view.defs.filter((d) => d.domain === domain && d.scopes.includes(scope.scope));
  const here = scope;
  const onSave = async (def: RuleDef, value: RuleValue | null) => {
    try {
      await svc.capture('rule.set', {
        ruleVersionId: uuidv7(),
        key: def.key,
        scope: here.scope,
        ...(here.id ? { scopeId: here.id } : {}),
        value,
      });
      toast('pending', 'Règle envoyée · en attente de confirmation du serveur');
      window.setTimeout(() => void load(), 600);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Saisie impossible');
    }
  };
  return (
    <Card title="Règles de gestion" accent>
      <div className="nx-stack" data-business-rules>
        <p className="nx-subtle">
          Réglez le fonctionnement de votre établissement. Chaque niveau hérite du niveau supérieur
          tant qu’il n’est pas personnalisé. Les invariants financiers, la sécurité et les limites
          de la formule ne se contournent pas.
        </p>
        {!view.canEdit && (
          <Banner tone="info" title="Lecture seule">
            Seul le patron modifie les règles de gestion.
          </Banner>
        )}
        <Chips label="Domaine" value={domain} onChange={setDomain} items={DOMAINS} />
        <SelectField
          label="Appliquer à"
          value={scope.id ?? 'club'}
          onChange={setScopeKey}
          options={view.scopes.map((x) => ({
            value: x.id ?? 'club',
            label: `${SCOPE_LABEL[x.scope]} · ${x.parentName ? `${x.parentName} · ` : ''}${x.name}`,
          }))}
        />
        {defs.length === 0 ? (
          <p className="nx-subtle">
            Aucune règle de ce domaine à ce niveau : elles se règlent à l’établissement.
          </p>
        ) : (
          defs.map((d) => (
            <RuleRow
              key={`${d.key}:${scope.id ?? 'club'}`}
              def={d}
              scope={scope}
              current={view.values.find(
                (v) => v.key === d.key && v.scope === scope.scope && v.id === scope.id,
              )}
              canEdit={view.canEdit}
              onSave={(v) => onSave(d, v)}
            />
          ))
        )}
        {view.history.length > 0 && (
          <details>
            <summary>Historique des modifications</summary>
            <ul className="nx-list">
              {view.history.slice(0, 30).map((h, i) => {
                const def = view.defs.find((d) => d.key === h.key);
                return (
                  <li key={i} className="nx-row">
                    <span>
                      {def?.label ?? h.key} · {h.scopeName} :{' '}
                      {def ? `${show(def, h.previous)} → ${show(def, h.value)}` : ''}
                    </span>
                    <span className="nx-subtle">
                      {h.by} · {timeText(h.at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}
