// Étape 0.12 : synchronisation hors ligne et QR signés, de bout en bout.
// Moteur RÉEL du téléphone (packages/sync, IndexedDB simulée) ↔ transport SIMULÉ (coupure, réponse perdue)
// ↔ API RÉELLE ↔ PostgreSQL réel avec RLS. Le transport est abstrait (D9) : aucun réseau ici.
import 'fake-indexeddb/auto';
import {
  CaptureRefused,
  decodeQr,
  encodeQr,
  generateDeviceKey,
  Outbox,
  scopeOf,
  signEnvelope,
  SyncEngine,
  TransportError,
  type SyncRequest,
  type SyncResponse,
  type Transport,
  type WebKey,
  type WebKeyPair,
} from '@noctis/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, fx, loginToClub, newId, type TestApp, startApp, Device } from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

const horizon = fx.clubs.horizon;
type Session = Awaited<ReturnType<typeof loginToClub>>;

/** Transport simulé : appelle l'API par injection ; peut couper le réseau ou perdre la réponse. */
class SimTransport implements Transport {
  offline = false;
  /** Nombre de réponses à perdre APRÈS traitement par le serveur (coupure au retour). */
  dropResponses = 0;
  calls = 0;
  token: string;
  constructor(token: string) {
    this.token = token;
  }
  private async req(method: 'GET' | 'POST', url: string, body?: unknown) {
    if (this.offline) throw new TransportError('offline', 'Pas de réseau');
    const r = await call(t, method, url, {
      token: this.token,
      ...(body === undefined ? {} : { body }),
    });
    if (r.status >= 400)
      throw new TransportError('refused', r.body.error?.message ?? 'refus', r.body.error?.code);
    return r.body;
  }
  /** Types d'opérations de chaque lot envoyé (ordre des envois). */
  batches: string[][] = [];
  async sync(req: SyncRequest): Promise<SyncResponse> {
    this.calls += 1;
    this.batches.push(req.operations.map((o) => o.env.type));
    const body = (await this.req('POST', '/club/sync', req)) as unknown as SyncResponse;
    if (this.dropResponses > 0) {
      this.dropResponses -= 1;
      throw new TransportError('ambiguous', 'Réponse perdue');
    }
    return body;
  }
  async deviceKeys() {
    return ((await this.req('GET', '/club/device-keys')) as { keys: Record<string, string> }).keys;
  }
  async registerDeviceKey(publicKey: string) {
    await this.req('POST', '/device/key', { publicKey });
  }
}

let dbn = 0;
const aesKey = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

/** Un téléphone : sa base locale, sa clé de signature ; une session = un moteur. */
class Phone {
  readonly dbName = `outbox-test-${String(++dbn)}`;
  outbox = new Outbox({ dbName: this.dbName });
  signing!: WebKeyPair;
  async init() {
    this.signing = await this.outbox.deviceKey(generateDeviceKey);
    return this;
  }
  /** Fermeture forcée de l'application : la base est refermée puis rouverte. */
  restart() {
    this.outbox.close();
    this.outbox = new Outbox({ dbName: this.dbName });
  }
  engine(s: Session, key: WebKey, transport: SimTransport, now?: () => number) {
    return new SyncEngine({
      outbox: this.outbox,
      transport,
      accountId: s.accountId,
      clubId: s.clubId,
      memberId: s.memberId,
      deviceId: s.deviceId,
      key,
      signing: this.signing,
      ...(now ? { now } : {}),
    });
  }
}

async function memoRows(id: string) {
  return (
    await t.admin.query<{ source: string; relayed_by: string | null }>(
      'SELECT source, relayed_by FROM club.memo WHERE club_id = $1 AND id = $2',
      [horizon.id, id],
    )
  ).rows;
}
const memoIdOf = (env: { payload: unknown }) => (env.payload as { memoId: string }).memoId;

describe('essai prioritaire (doc 04) : réponse coupée, relance, 3 envois → 1 seul effet', () => {
  it('saisie hors ligne, deux réponses perdues, relance de l’application : une seule opération', async () => {
    const s = await loginToClub(t, 'horizon', horizon.waiters[20]!);
    const phone = await new Phone().init();
    const key = await aesKey();
    const tr = new SimTransport(s.accessToken);
    let e = phone.engine(s, key, tr);
    await e.init();
    tr.offline = true;
    e.setOnline(false);
    const env = await e.capture('memo.create', { memoId: newId(), body: 'Table 12 : client VIP' });
    expect(env.capturedOffline).toBe(true);
    expect((await e.flush()).error).toBe('Pas de réseau');
    expect((await e.state()).local).toBe(1);

    tr.offline = false;
    tr.dropResponses = 2;
    await e.flush(); // 1er envoi : traité par le serveur, réponse perdue
    expect((await e.state()).sent).toBe(1);
    phone.restart(); // relance de l'application
    e = phone.engine(s, key, tr);
    await e.flush(); // 2e envoi : réponse perdue
    const r = await e.flush(); // 3e envoi
    expect(r.replays).toBe(1);
    const st = await e.state();
    expect(st).toMatchObject({ local: 0, sent: 0, received: 1 });
    expect(tr.calls).toBe(4);
    expect(await memoRows(memoIdOf(env))).toHaveLength(1);
    const ops = await t.admin.query('SELECT 1 FROM club.operation WHERE club_id = $1 AND id = $2', [
      horizon.id,
      env.id,
    ]);
    expect(ops.rowCount).toBe(1);
  });
});

describe('fermeture forcée et redémarrage', () => {
  it('une saisie en mode avion survit à la fermeture, puis part une seule fois', async () => {
    const s = await loginToClub(t, 'horizon', horizon.waiters[21]!);
    const phone = await new Phone().init();
    const key = await aesKey();
    const tr = new SimTransport(s.accessToken);
    tr.offline = true;
    const e = phone.engine(s, key, tr);
    e.setOnline(false);
    const env = await e.capture('memo.create', { memoId: newId(), body: 'Fût de bière à changer' });
    phone.restart();
    phone.restart();
    tr.offline = false;
    const again = phone.engine(s, key, tr);
    expect((await again.state()).local).toBe(1);
    expect(await phone.outbox.unconfirmed()).toBe(1); // mise à jour de la PWA bloquée
    await again.flush();
    await again.flush();
    expect((await again.state()).received).toBe(1);
    expect(await phone.outbox.unconfirmed()).toBe(0); // mise à jour possible
    expect(await memoRows(memoIdOf(env))).toHaveLength(1);
  });
});

describe('QR signé : lu sur un autre appareil, transmis par les deux → une seule opération', () => {
  it('relais par le gérant, envoi par le serveur ; QR modifié refusé hors ligne et par le serveur', async () => {
    const waiter = await loginToClub(t, 'horizon', horizon.waiters[22]!);
    const manager = await loginToClub(t, 'horizon', horizon.managers[3]!);
    const pA = await new Phone().init();
    const pB = await new Phone().init();
    const trA = new SimTransport(waiter.accessToken);
    const trB = new SimTransport(manager.accessToken);
    const eA = pA.engine(waiter, await aesKey(), trA);
    const eB = pB.engine(manager, await aesKey(), trB);
    await eA.init(); // clé publique du téléphone du serveur enregistrée
    await eB.init(); // le gérant met en cache les clés des appareils de l'équipe
    // Coupure Internet pour les deux.
    trA.offline = true;
    trB.offline = true;
    eA.setOnline(false);
    eB.setOnline(false);
    const env = await eA.capture('memo.create', {
      memoId: newId(),
      body: 'Encaissement table 7 remis au gérant',
    });
    const qr = await eA.qrFor(env.id);
    expect(await eB.relay(qr)).toMatchObject({ status: 'stored' });
    expect(await eB.relay(qr)).toMatchObject({ status: 'duplicate' });
    // QR modifié : même signature, contenu changé → refusé hors ligne.
    const op = decodeQr(qr)!;
    const forged = encodeQr({
      ...op,
      env: { ...op.env, payload: { ...(op.env.payload as object), body: 'Rien remis' } },
    });
    expect((await eB.relay(forged)).status).toBe('invalid');
    // Retour du réseau : le gérant d'abord, puis le serveur.
    trB.offline = false;
    await eB.flush();
    expect(await memoRows(memoIdOf(env))).toEqual([
      { source: 'qr', relayed_by: horizon.managers[3] },
    ]);
    trA.offline = false;
    const rA = await eA.flush();
    expect(rA.replays).toBe(1);
    expect(await memoRows(memoIdOf(env))).toHaveLength(1);
    // Le serveur refuse aussi le QR modifié, même transmis directement.
    const direct = await call(t, 'POST', '/club/sync', {
      token: manager.accessToken,
      body: { operations: [decodeQr(forged)], cursor: null },
    });
    expect((direct.body['results'] as { errorCode: string }[])[0]?.errorCode).toBe(
      'SIGNATURE_INVALID',
    );
    // Le flux de changements du gérant montre le mémo une seule fois, avec son relais.
    await eB.flush();
    const feed = (await eB.feed()).filter((m) => m.id === memoIdOf(env));
    expect(feed).toHaveLength(1);
    expect(feed[0]?.relayedByName).toBeTruthy();
  });
});

describe('prêt de téléphone : isolation et conservation', () => {
  it('B ne lit rien de A ; les saisies de A restent intactes et repartent à la reconnexion de A', async () => {
    const a = await loginToClub(t, 'horizon', horizon.waiters[23]!);
    const phone = await new Phone().init();
    const keyA = await aesKey();
    const trA = new SimTransport(a.accessToken);
    trA.offline = true;
    const eA = phone.engine(a, keyA, trA);
    eA.setOnline(false);
    const env = await eA.capture('memo.create', { memoId: newId(), body: 'Note privée de A' });
    // B se connecte sur le même téléphone (téléphone emprunté) : autre clé, autre portée.
    const b = await loginToClub(t, 'horizon', horizon.waiters[24]!, undefined, a.deviceId);
    const keyB = await phone.outbox.borrowedKey(b.accountId);
    const eB = phone.engine(b, keyB, new SimTransport(b.accessToken));
    expect(await eB.list()).toHaveLength(0);
    expect(await phone.outbox.list(scopeOf(a.accountId, a.clubId), keyB)).toEqual([]);
    await eB.flush(); // l'envoi de B ne touche pas aux saisies de A
    // D65 : dernière synchronisation propre à chaque compte (l'échange de B ne compte pas pour A).
    expect(await phone.outbox.lastContactOf(a.accountId)).toBeNull();
    expect(await phone.outbox.lastContactOf(b.accountId)).toBeTypeOf('number');
    // Même portée que A mais autre clé (ex. session de A avant son PIN) : la saisie reste intacte, non lue.
    const wrong = phone.engine(a, keyB, new SimTransport(a.accessToken));
    expect((await wrong.flush()).sent).toBe(0);
    expect((await phone.outbox.row(env.id))?.status).toBe('local');
    expect(await phone.outbox.unconfirmed({ accountId: a.accountId })).toBe(1);
    // A revient (nouvelle session sur son téléphone) : ses saisies partent.
    const a2 = await loginToClub(t, 'horizon', horizon.waiters[23]!, undefined, a.deviceId);
    const eA2 = phone.engine(a2, keyA, new SimTransport(a2.accessToken));
    await eA2.flush();
    expect((await eA2.state()).received).toBe(1);
    expect(await phone.outbox.lastContactOf(a.accountId)).toBeTypeOf('number');
    expect(await memoRows(memoIdOf(env))).toHaveLength(1);
  });

  it('saisie d’une autre personne restée sur l’appareil après sa session : quarantaine, jamais perdue', async () => {
    const owner = await loginToClub(t, 'horizon', horizon.waiters[25]!);
    const phone = await new Phone().init();
    const tr = new SimTransport(owner.accessToken);
    await phone.engine(owner, await aesKey(), tr).init();
    // Saisie de B sur ce téléphone, signée par l'appareil, jamais envoyée par B.
    const dev = new Device(horizon.id, horizon.waiters[26]!, owner.deviceId);
    const env = dev.op(
      'memo.create',
      { memoId: newId(), body: 'Saisie oubliée par un collègue' },
      { offline: true },
    );
    const sig = await signEnvelope(phone.signing.privateKey, { ...env, deviceSeq: 900 });
    const r = await call(t, 'POST', '/club/sync', {
      token: owner.accessToken,
      body: { operations: [{ env: { ...env, deviceSeq: 900 }, sig }], cursor: null },
    });
    expect((r.body['results'] as { status: string; errorCode: string }[])[0]).toMatchObject({
      status: 'quarantined',
      errorCode: 'CARRIED_BY_OTHER',
    });
  });
});

describe('révocation pendant une coupure (S76, D21)', () => {
  it('saisies en attente transmises puis en quarantaine ; nouvelles saisies bloquées', async () => {
    const hm = await loginToClub(t, 'horizon', horizon.headManager);
    const hmDev = new Device(horizon.id, horizon.headManager, hm.deviceId);
    const s = await loginToClub(t, 'horizon', horizon.waiters[27]!);
    const phone = await new Phone().init();
    const tr = new SimTransport(s.accessToken);
    const e = phone.engine(s, await aesKey(), tr);
    await e.init();
    tr.offline = true;
    e.setOnline(false);
    const env = await e.capture('memo.create', { memoId: newId(), body: 'Saisie avant la perte' });
    const rev = await call(t, 'POST', '/club/operations', {
      token: hm.accessToken,
      body: {
        operations: [
          hmDev.op('device.revoke', { deviceId: s.deviceId, reason: 'Téléphone perdu' }),
        ],
      },
    });
    expect((rev.body['results'] as { status: string }[])[0]?.status).toBe('applied');
    tr.offline = false;
    const r = await e.flush();
    expect(r.review).toBe(1);
    const st = await e.state();
    expect(st).toMatchObject({ mode: 'drain', review: 1, local: 0 });
    const q = await t.admin.query('SELECT 1 FROM club.quarantine_item WHERE operation_id = $1', [
      env.id,
    ]);
    expect(q.rowCount).toBe(1);
    await expect(
      e.capture('memo.create', { memoId: newId(), body: 'Après la révocation' }),
    ).rejects.toBeInstanceOf(CaptureRefused);
    // La saisie est toujours sur le téléphone, marquée « À vérifier », avec le motif du serveur.
    const [v] = await e.list();
    expect(v).toMatchObject({ status: 'review', errorCode: 'DEVICE_REVOKED' });
  });
});

describe('durée hors ligne (D10) et horloge', () => {
  it('au-delà : lecture seule et envoi ; le retour du réseau rétablit la saisie', async () => {
    const s = await loginToClub(t, 'horizon', horizon.waiters[28]!);
    const phone = await new Phone().init();
    const tr = new SimTransport(s.accessToken);
    let shift = 0;
    const e = phone.engine(s, await aesKey(), tr, () => Date.now() + shift);
    await e.flush(); // premier contact : échéance hors ligne connue
    const st = await e.state();
    // D42 : fin de la soirée en cours + 8 h, ou dernier contact + 16 h sans soirée.
    expect(st.offlineUntil).toBeGreaterThan(Date.now() + 3600_000);
    expect(Math.abs(st.clockOffsetMs)).toBeLessThan(5_000);
    tr.offline = true;
    e.setOnline(false);
    await e.capture('memo.create', { memoId: newId(), body: 'Pendant la coupure' });
    shift = st.offlineUntil! - Date.now() + 3600_000; // une heure après l'échéance, sans contact
    const refused = await e
      .capture('memo.create', { memoId: newId(), body: 'Trop tard' })
      .catch((x: unknown) => x);
    expect(refused).toBeInstanceOf(CaptureRefused);
    expect((refused as CaptureRefused).code).toBe('OFFLINE_TOO_LONG');
    expect((await e.state()).readOnly).toBe(true);
    // L'envoi reste possible ; il rétablit la saisie.
    tr.offline = false;
    shift = 0;
    await e.flush();
    expect((await e.state()).readOnly).toBe(false);
    expect((await e.state()).received).toBe(1);
  });
});

describe('effacement local (D44)', () => {
  it('confirmée : contenu effacé, référence gardée contre les doublons ; en attente et à vérifier intactes', async () => {
    const s = await loginToClub(t, 'horizon', horizon.waiters[30]!);
    const phone = await new Phone().init();
    const tr = new SimTransport(s.accessToken);
    const e = phone.engine(s, await aesKey(), tr);
    await e.init();
    const done = await e.capture('memo.create', { memoId: newId(), body: 'Confirmé' });
    await e.flush();
    tr.offline = true;
    e.setOnline(false);
    const waiting = await e.capture('memo.create', { memoId: newId(), body: 'En attente' });
    const qr = await e.qrFor(done.id).catch(() => null);
    expect(qr).not.toBeNull();
    // Effacement immédiat (cas du téléphone emprunté) pour ce compte seulement.
    expect(await phone.outbox.purgeReceived(0, { accountId: 'autre-compte' })).toBe(0);
    expect(await phone.outbox.purgeReceived(0, { accountId: s.accountId })).toBe(1);
    const ref = await phone.outbox.row(done.id);
    expect(ref).toMatchObject({ status: 'received', data: new Uint8Array(0) });
    expect(ref?.purgedAt).toBeTypeOf('number');
    // La saisie confirmée n'est plus lisible ; celle en attente l'est toujours et partira.
    expect((await e.list()).map((o) => o.id)).toEqual([waiting.id]);
    // Une copie retrouvée (QR relu) est reconnue comme doublon grâce à la référence.
    expect(
      await phone.outbox.put(
        scopeOf(s.accountId, s.clubId),
        s.accountId,
        await aesKey(),
        decodeQr(qr!)!,
      ),
    ).toBe('duplicate');
    // Les références tombent après leur délai ; jamais une saisie en attente.
    expect(await phone.outbox.purgeReceived(0, { referenceMs: -1 })).toBe(0);
    expect(await phone.outbox.row(done.id)).toBeUndefined();
    expect((await phone.outbox.row(waiting.id))?.status).toBe('local');
    tr.offline = false;
    await e.flush();
    expect(await memoRows(memoIdOf(waiting))).toHaveLength(1);
  });
});

describe('clé de l’appareil', () => {
  it('enregistrée une fois ; une autre clé pour le même appareil est refusée', async () => {
    const s = await loginToClub(t, 'horizon', horizon.waiters[29]!);
    const phone = await new Phone().init();
    await phone.engine(s, await aesKey(), new SimTransport(s.accessToken)).init();
    const other = await generateDeviceKey();
    const { exportPublicKey } = await import('@noctis/sync');
    const r = await call(t, 'POST', '/device/key', {
      token: s.accessToken,
      body: { publicKey: await exportPublicKey(other.publicKey) },
    });
    expect(r.body.error?.code).toBe('DEVICE_KEY_MISMATCH');
  });
});

describe('envois volumineux (D66, photos)', () => {
  it('douze photos saisies hors ligne partent en plusieurs lots sous la limite du serveur, sans perte', async () => {
    const s = await loginToClub(t, 'horizon', horizon.owner);
    const phone = await new Phone().init();
    const key = await aesKey();
    const tr = new SimTransport(s.accessToken);
    const e = phone.engine(s, key, tr);
    e.setOnline(false);
    const webp = () => {
      const b = Buffer.alloc(60_000, 5);
      b.write('RIFF', 0, 'ascii');
      b.writeUInt32LE(60_000 - 8, 4);
      b.write('WEBPVP8 ', 8, 'ascii');
      b.writeUInt32LE(60_000 - 20, 16);
      return b.toString('base64');
    };
    for (let i = 0; i < 12; i++)
      await e.capture('product.photo', {
        productId: horizon.products[1]!.id,
        photo: { photoId: newId(), mime: 'image/webp', data: webp() },
      });
    e.setOnline(true);
    await e.flush();
    expect((await e.state()).received).toBe(12);
    expect(tr.calls).toBeGreaterThanOrEqual(2);
  });

  it('D68 : une photo saisie avant une opération métier part après elle, dans un lot à part', async () => {
    const s = await loginToClub(t, 'horizon', horizon.owner);
    const phone = await new Phone().init();
    const tr = new SimTransport(s.accessToken);
    const e2 = phone.engine(s, await aesKey(), tr);
    e2.setOnline(false);
    const b = Buffer.alloc(900, 5);
    b.write('RIFF', 0, 'ascii');
    b.writeUInt32LE(900 - 8, 4);
    b.write('WEBPVP8 ', 8, 'ascii');
    b.writeUInt32LE(900 - 20, 16);
    const productId = newId();
    await e2.capture('product.save', {
      productId,
      name: `Produit lot média ${productId.slice(-6)}`,
      category: 'Tests',
      stockUnit: 'bottle',
      active: true,
    });
    await e2.capture('product.photo', {
      productId,
      photo: { photoId: newId(), mime: 'image/webp', data: b.toString('base64') },
    });
    await e2.capture('product.save', {
      productId,
      name: `Produit lot média ${productId.slice(-6)} bis`,
      category: 'Tests',
      stockUnit: 'bottle',
      active: true,
    });
    e2.setOnline(true);
    await e2.flush();
    expect((await e2.state()).received).toBe(3);
    const withPhoto = tr.batches.findIndex((x) => x.includes('product.photo'));
    expect(tr.batches[withPhoto]).toEqual(['product.photo']);
    expect(tr.batches.slice(0, withPhoto).flat()).toEqual(['product.save', 'product.save']);
  });
});
