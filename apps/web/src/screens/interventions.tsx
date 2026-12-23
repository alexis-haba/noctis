// D82 : soirées nécessitant une intervention (clôture à terminer, écarts non arbitrés, quarantaines, impayés non
// recouvrés, espèces tardives), paginées ; chaque soirée ouvre son dossier de clôture (D75). Lu sur le serveur.
import { Badge, Banner, Card, EmptyState, Icon, ListItem, Pagination, Skeleton } from '@noctis/ui';
import { useEffect, useState } from 'react';
import { go } from '../lib/router.tsx';
import { fgText, nightTitle, useService } from '../lib/service.tsx';
import { useSession } from '../lib/session.tsx';
import { count } from '../lib/text.ts';
import { AppShell, useGuard } from './home.tsx';
import { ViewBanner } from './service-ui.tsx';

export interface InterventionNight {
  id: string;
  label: string;
  businessDate: string;
  status: string;
  variances: number;
  variancesFg: number;
  assignedToMe: number;
  quarantine: number;
  unpaid: number;
  unpaidFg: number;
  lateCash: number;
}
export interface InterventionsView {
  total: number;
  page: number;
  size: number;
  assignedToMe: number;
  nights: InterventionNight[];
}

const STATE: Record<string, string> = {
  operating: 'Service en cours',
  service_ended: 'Service terminé',
  closed_provisional: 'Clôture provisoire',
  closed_final: 'Verrouillée',
};

/** Nombre de soirées à traiter (badge de navigation) ; rien pour les rôles qui ne consolident pas. */
export function useInterventionsCount(enabled: boolean): number {
  const s = useSession();
  const svc = useService();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    s.call<InterventionsView>('/club/interventions?size=1')
      .then((v) => setN(v.total))
      .catch(() => undefined);
  }, [enabled, svc.snap]);
  return enabled ? n : 0;
}

export function InterventionsScreen() {
  useGuard();
  return (
    <AppShell title="À traiter">
      <ViewBanner />
      <Interventions />
    </AppShell>
  );
}

function Interventions() {
  const s = useSession();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [view, setView] = useState<InterventionsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    s.call<InterventionsView>(`/club/interventions?page=${String(page)}&size=${String(size)}`)
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Lecture impossible'));
  }, [page, size]);
  if (error && !view)
    return (
      <Banner tone="error" title="Lecture impossible">
        {error}
      </Banner>
    );
  if (!view)
    return (
      <div className="nx-stack">
        <Skeleton />
        <Skeleton />
      </div>
    );
  return (
    <div className="nx-stack nx-stack--lg">
      <div>
        <h1 className="nx-title">Soirées à traiter</h1>
        <p className="nx-subtle">
          Clôtures à terminer, écarts non arbitrés, quarantaines, impayés non recouvrés et espèces
          tardives. Les rapports détaillés arrivent au Lot 3.
          {view.assignedToMe > 0 &&
            ` · ${count(view.assignedToMe, 'écart vous est confié', 'écarts vous sont confiés')}.`}
        </p>
      </div>
      {view.total === 0 ? (
        <EmptyState icon="checkCircle" title="Rien à traiter">
          Toutes les soirées sont clôturées, sans écart, impayé ni saisie en attente.
        </EmptyState>
      ) : (
        <Card title={count(view.total, 'soirée', 'soirées')}>
          <ul className="nx-list" data-interventions>
            {view.nights.map((n) => (
              <li key={n.id}>
                <ListItem
                  icon={<Icon name="alertCircle" />}
                  title={nightTitle(n.businessDate)}
                  subtitle={[
                    STATE[n.status] ?? n.status,
                    n.variances
                      ? `${count(n.variances, 'écart non arbitré', 'écarts non arbitrés')} (${fgText(n.variancesFg)})`
                      : '',
                    n.assignedToMe ? `${String(n.assignedToMe)} confié(s) à vous` : '',
                    n.quarantine
                      ? count(n.quarantine, 'saisie en quarantaine', 'saisies en quarantaine')
                      : '',
                    n.unpaid
                      ? `${count(n.unpaid, 'impayé à recouvrer', 'impayés à recouvrer')} (${fgText(n.unpaidFg)})`
                      : '',
                    n.lateCash
                      ? count(
                          n.lateCash,
                          'tiroir avec espèces tardives',
                          'tiroirs avec espèces tardives',
                        )
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  end={
                    <Badge tone={n.status === 'closed_final' ? 'violet' : 'pending'}>
                      {n.status === 'closed_final' ? 'Suivi' : 'À clôturer'}
                    </Badge>
                  }
                  onClick={() => go(`/cloture?nuit=${n.id}`)}
                />
              </li>
            ))}
          </ul>
          <Pagination
            page={page}
            size={size}
            total={view.total}
            onPage={setPage}
            onSize={(x) => {
              setSize(x);
              setPage(1);
            }}
            noun={['soirée', 'soirées']}
          />
        </Card>
      )}
    </div>
  );
}
