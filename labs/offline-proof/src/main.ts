import { registerSW } from 'virtual:pwa-register';
import { capabilities } from './capabilities.ts';
import { db, record, toOperation, type LocalState, type OutboxRow } from './db.ts';
import { push, sync } from './sync.ts';
import './style.css';

registerSW({ immediate: true });

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
const STATE_LABEL: Record<LocalState, string> = {
  local: 'Sur ce téléphone',
  sent: 'Envoyée',
  received: 'Reçue',
  review: 'À vérifier',
};
const fg = new Intl.NumberFormat('fr-FR');
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('noctis-lab') : null;

async function render() {
  const rows: OutboxRow[] = await db.outbox.orderBy('seq').reverse().toArray();
  const by = (s: LocalState) => rows.filter((r) => r.state === s).length;
  $('counts').textContent =
    `${rows.length} opération(s) — ${by('local')} sur ce téléphone, ${by('sent')} envoyée(s) sans réponse, ` +
    `${by('received')} reçue(s), ${by('review')} à vérifier`;
  const list = $('ops');
  list.replaceChildren(
    ...rows.slice(0, 50).map((r) => {
      const li = document.createElement('li');
      li.dataset['state'] = r.state;
      li.dataset['id'] = r.id;
      li.innerHTML = `<span class="seq">#${r.seq}</span><span class="label"></span><span class="amount"></span><span class="state"></span>`;
      (li.querySelector('.label') as HTMLElement).textContent = r.payload.label;
      (li.querySelector('.amount') as HTMLElement).textContent =
        `${fg.format(r.payload.amountFg)} FG`;
      (li.querySelector('.state') as HTMLElement).textContent =
        STATE_LABEL[r.state] + (r.serverSeq ? ` · serveur n°${r.serverSeq}` : '');
      return li;
    }),
  );
  const net = $('net');
  net.textContent = navigator.onLine ? 'Réseau disponible' : 'Hors ligne';
  net.dataset['state'] = navigator.onLine ? 'ok' : 'offline';
}

async function renderCaps() {
  const caps = await capabilities();
  $('caps').replaceChildren(
    ...caps.map((c) => {
      const tr = document.createElement('tr');
      tr.dataset['ok'] = String(c.ok);
      tr.innerHTML = '<th></th><td></td>';
      (tr.firstChild as HTMLElement).textContent = c.label;
      (tr.lastChild as HTMLElement).textContent = c.value;
      return tr;
    }),
  );
  return caps;
}

let syncing: Promise<void> | null = null;
function trigger(reason: string) {
  syncing ??= (async () => {
    const r = await sync();
    if (r.sent) console.info(`[sync:${reason}]`, r);
    await render();
    channel?.postMessage('changed');
  })().finally(() => (syncing = null));
  return syncing;
}

const LABELS = ['2 Guiluxe', '1 Coca', 'Whisky 12 ans', '3 Skol', 'Eau minérale', 'Champagne'];
async function addOne() {
  const label = LABELS[Math.floor(Math.random() * LABELS.length)] ?? 'Article';
  await record({ label, amountFg: (1 + Math.floor(Math.random() * 30)) * 5000 });
}

$('add').addEventListener('click', () => {
  void addOne()
    .then(render)
    .then(() => trigger('saisie'));
});
$('add10').addEventListener('click', () => {
  void (async () => {
    for (let i = 0; i < 10; i++) await addOne();
    await render();
    await trigger('saisie');
  })();
});
$('sync').addEventListener('click', () => void trigger('réessayer'));

const trial = (text: string) => ($('trial').textContent = text);
$('dup').addEventListener('click', () => {
  void (async () => {
    const first = await db.outbox.orderBy('seq').first();
    if (!first) return trial("Ajouter d'abord une opération.");
    const op = toOperation(first);
    const res = await Promise.allSettled([push([op]), push([op]), push([op])]);
    trial(
      'Même opération envoyée 3 fois en parallèle :\n' +
        res
          .map(
            (r, i) =>
              `  envoi ${i + 1} → ${r.status === 'fulfilled' ? (r.value.results[0]?.status ?? '?') : r.reason}`,
          )
          .join('\n'),
    );
  })();
});
$('lost').addEventListener('click', () => {
  void (async () => {
    const row = await record({ label: 'Essai réponse coupée', amountFg: 10000 });
    await render();
    try {
      await push([toOperation(row)], '?dropResponse=1');
      trial('Inattendu : une réponse est arrivée.');
    } catch {
      await db.outbox.update(row.id, { state: 'sent', attempts: 1 });
      trial(
        `Opération #${row.seq} : le serveur l'a enregistrée mais la réponse a été coupée.\n` +
          "Elle reste « Envoyée ». Appuyer sur « Réessayer l'envoi » : le serveur doit répondre « duplicate », sans second effet.",
      );
    }
    await render();
  })();
});
$('conflict').addEventListener('click', () => {
  void (async () => {
    const first = await db.outbox.orderBy('seq').first();
    if (!first) return trial("Ajouter d'abord une opération.");
    const forged = {
      ...toOperation(first),
      payload: { ...first.payload, amountFg: first.payload.amountFg + 1000 },
    };
    try {
      const r = await push([forged]);
      trial(`Même identifiant, montant modifié → ${JSON.stringify(r.results[0])}`);
    } catch (e) {
      trial(`Erreur : ${String(e)}`);
    }
  })();
});
$('persist').addEventListener('click', () => {
  void (async () => {
    const granted = (await navigator.storage?.persist?.()) ?? false;
    trial(
      `Stockage persistant : ${granted ? 'accordé' : 'refusé (sur iPhone : installer la PWA sur l’écran d’accueil)'}`,
    );
    await renderCaps();
  })();
});
$('copy').addEventListener('click', () => {
  void (async () => {
    const caps = await renderCaps();
    const rows = await db.outbox.toArray();
    const report = {
      date: new Date().toISOString(),
      capacites: Object.fromEntries(caps.map((c) => [c.label, c.value])),
      operations: {
        total: rows.length,
        parEtat: Object.fromEntries(
          (['local', 'sent', 'received', 'review'] as const).map((s) => [
            STATE_LABEL[s],
            rows.filter((r) => r.state === s).length,
          ]),
        ),
      },
    };
    const text = JSON.stringify(report, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      trial('Rapport copié dans le presse-papiers.');
    } catch {
      trial(text);
    }
  })();
});

window.addEventListener('online', () => void trigger('online'));
window.addEventListener('offline', () => void render());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void trigger('premier-plan');
});
channel?.addEventListener('message', () => void render());
setInterval(() => void trigger('intervalle'), 15000);

void render().then(() => trigger('ouverture'));
void renderCaps();
navigator.serviceWorker?.addEventListener('controllerchange', () => void renderCaps());
