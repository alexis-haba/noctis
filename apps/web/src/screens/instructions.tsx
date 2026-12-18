// Lot 1, étape 1.9 — consignes de soirée Standard (D41).
// L'ancien mémo devient une consigne, simple ou prioritaire. Elle est écrite sur l'appareil (même hors ligne),
// envoyée par la boîte d'envoi, puis diffusée à l'équipe. Les consignes prioritaires s'affichent en tête de
// l'accueil pendant toute la soirée. Accusés de lecture, ciblage, programmation et pièces jointes relèvent de
// la formule Pro (matrice des droits) et seront développés plus tard.
import type { MemoChange } from '@noctis/sync';
import type { ServiceNight } from '@noctis/sync/service';
import { Badge, Banner, Button, Card, Icon, ListItem } from '@noctis/ui';
import { go } from '../lib/router.tsx';
import { plainName, timeText, useService } from '../lib/service.tsx';
import { useSync } from '../lib/sync.tsx';

/** Avant l'ouverture, une consigne générale écrite dans les 12 h précédentes vaut pour la soirée. */
const BEFORE_OPENING_MS = 12 * 3600_000;

/** Consignes qui valent pour cette soirée : celles qui la visent, et les consignes générales récentes. */
export function nightInstructions(feed: readonly MemoChange[], night: ServiceNight | null) {
  if (!night) return [];
  const from = new Date(night.openedAt).getTime() - BEFORE_OPENING_MS;
  return feed
    .filter((m) => (m.nightId ? m.nightId === night.id : new Date(m.writtenAt).getTime() >= from))
    .sort(
      (a, b) =>
        Number(b.priority ?? false) - Number(a.priority ?? false) ||
        b.writtenAt.localeCompare(a.writtenAt),
    );
}

const who = (m: MemoChange) =>
  `${plainName(m.authorName)} · ${timeText(m.writtenAt)}${m.relayedByName ? ` · transmise par QR par ${plainName(m.relayedByName)}` : ''}`;

/** Accueil : consignes prioritaires en tête, puis les dernières consignes simples. */
export function NightInstructions({ className }: { className?: string }) {
  const sync = useSync();
  const snap = useService().snap;
  const list = nightInstructions(sync.feed, snap?.night ?? null);
  if (!snap?.night) return null;
  const urgent = list.filter((m) => m.priority);
  const simple = list.filter((m) => !m.priority).slice(0, 3);
  if (list.length === 0) return null;
  return (
    <div className={['nx-stack', className].filter(Boolean).join(' ')} data-instructions>
      {urgent.map((m) => (
        <Banner key={m.id} tone="pending" icon="alert" title="Consigne prioritaire">
          <span style={{ display: 'block', fontWeight: 650 }}>{m.body}</span>
          <span className="nx-subtle">{who(m)}</span>
        </Banner>
      ))}
      {simple.length > 0 && (
        <Card
          title="Consignes de la soirée"
          action={
            <Button variant="ghost" onClick={() => go('/memo')}>
              Toutes
            </Button>
          }
        >
          <ul className="nx-list">
            {simple.map((m) => (
              <li key={m.id}>
                <ListItem icon={<Icon name="clipboard" />} title={m.body} subtitle={who(m)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** Liste complète, sur l'écran des consignes. */
export function InstructionList({ feed }: { feed: readonly MemoChange[] }) {
  return (
    <ul className="nx-list">
      {feed.map((m) => (
        <li key={m.id}>
          <ListItem
            icon={<Icon name={m.priority ? 'alert' : 'clipboard'} />}
            title={m.body}
            subtitle={who(m)}
            end={
              m.priority ? (
                <Badge tone="pending">Prioritaire</Badge>
              ) : (
                <Badge tone="confirmed">Reçue</Badge>
              )
            }
          />
        </li>
      ))}
    </ul>
  );
}
