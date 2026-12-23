// Accès aux données d'un établissement. Le club vient TOUJOURS de la session (jamais de la requête) ;
// chaque transaction pose app.club_id, la RLS fait le reste : un identifiant d'un autre club est « introuvable ».
import { photoRef } from './library.ts';
import {
  applyOperation,
  decideFor,
  rightsReport,
  roleAt,
  securityPolicy,
  withClub,
  type ApplyOptions,
  type ApplyResult,
} from '@noctis/db';
import { envelopeSchema, fg, offlineDeadline, waiterPosition } from '@noctis/domain';
import {
  importPublicKey,
  verifyEnvelope,
  type MemoChange,
  type SyncResponse,
  type SyncResult,
} from '@noctis/sync/protocol';
import type pg from 'pg';
import { ApiError, forbidden, notFound } from './errors.ts';
import { wakeClub } from './wake.ts';
import type { AuthContext } from './identity.ts';

export interface ClubContext {
  clubId: string;
  memberId: string;
  status: 'active' | 'invited' | 'left';
}

export class ClubService {
  readonly pool: pg.Pool;
  readonly now: () => number;
  constructor(pool: pg.Pool, now: () => number = Date.now) {
    this.pool = pool;
    this.now = now;
  }

  private at(): string {
    return new Date(this.now()).toISOString();
  }

  /** Membre du club actif de la session ; un membre retiré n'a plus accès (sauf envoi en attente). */
  async context(auth: AuthContext, { allowLeft = false } = {}): Promise<ClubContext> {
    const clubId = auth.activeClubId;
    if (!clubId) throw new ApiError(409, 'CLUB_NOT_SELECTED', 'Choisissez un établissement');
    const r = await withClub(this.pool, clubId, (c) =>
      c.query<{ id: string; status: ClubContext['status'] }>(
        'SELECT id, status FROM club.member WHERE club_id = $1 AND account_id = $2',
        [clubId, auth.accountId],
      ),
    );
    const m = r.rows[0];
    if (!m || (m.status !== 'active' && !allowLeft)) throw notFound();
    return { clubId, memberId: m.id, status: m.status };
  }

  /** Vérifie un droit de la matrice pour l'acteur, avec le point de décision unique (0.10). */
  async require(ctx: ClubContext, key: string): Promise<void> {
    const d = await withClub(this.pool, ctx.clubId, (c) =>
      decideFor(c, { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() }, key, {}),
    );
    if (!d.allowed) throw forbidden('RIGHT_DENIED', d.reason);
  }

  async info(ctx: ClubContext) {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const club = await c.query<{ name: string; entry_regime: string; is_demo: boolean }>(
        'SELECT name, entry_regime, is_demo FROM platform.club WHERE id = $1',
        [ctx.clubId],
      );
      const sub = await c.query<{ plan: string; phase: string; phase_ends_at: Date | null }>(
        'SELECT plan, phase, phase_ends_at FROM platform.subscription WHERE club_id = $1',
        [ctx.clubId],
      );
      const role = await roleAt(c, { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() });
      return {
        clubId: ctx.clubId,
        name: club.rows[0]?.name,
        entryRegime: club.rows[0]?.entry_regime,
        demo: club.rows[0]?.is_demo,
        plan: sub.rows[0]?.plan,
        phase: sub.rows[0]?.phase,
        phaseEndsAt: sub.rows[0]?.phase_ends_at?.toISOString() ?? null,
        me: { memberId: ctx.memberId, role },
      };
    });
  }

  /**
   * Étape 1.7 : configuration de l'établissement (patron, associé, gérant principal en lecture).
   * Les éléments désactivés restent visibles : rien n'est supprimé.
   */
  /** Configuration réservée au patron, à l'associé et au gérant principal. */
  async requireConfig(ctx: ClubContext): Promise<void> {
    await withClub(this.pool, ctx.clubId, async (c) => {
      const role = await roleAt(c, { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() });
      if (role !== 'owner' && role !== 'partner' && role !== 'head_manager')
        throw forbidden('RIGHT_DENIED', 'Configuration réservée au patron et au gérant principal');
    });
  }

  async config(ctx: ClubContext) {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const at = this.at();
      const role = await roleAt(c, { clubId: ctx.clubId, memberId: ctx.memberId, at });
      // D68 : le gérant consulte le catalogue (photos à proposer) ; équipe et invitations lui restent masquées.
      const reader = role === 'manager';
      if (role !== 'owner' && role !== 'partner' && role !== 'head_manager' && !reader)
        throw forbidden('RIGHT_DENIED', 'Configuration réservée au patron et au gérant principal');
      const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
        (await c.query<T>(sql, [ctx.clubId, ...params])).rows;
      const counters = await q<{
        id: string;
        name: string;
        default_area_id: string | null;
        active: boolean;
      }>(
        'SELECT id, name, default_area_id, active FROM club.counter WHERE club_id = $1 ORDER BY name',
      );
      const locations = await q<{
        id: string;
        kind: string;
        counter_id: string | null;
        name: string;
        active: boolean;
      }>(
        `SELECT id, kind, counter_id, name, active FROM club.stock_location
          WHERE club_id = $1 AND kind IN ('storeroom', 'fridge', 'counter_shelf') ORDER BY kind, name`,
      );
      const products = await q<{
        id: string;
        name: string;
        category: string;
        subcategory: string | null;
        stock_unit: string;
        volume_ml: number | null;
        active: boolean;
        catalog_item_id: string | null;
        photo_id: string | null;
        image_id: string | null;
        barcode: string | null;
        overrides: string[];
        catalog_version: number | null;
        central_version: number | null;
        proposed: string[];
      }>(
        `SELECT p.id, p.name, p.category, p.subcategory, p.stock_unit, p.volume_ml, p.active, p.catalog_item_id, p.photo_id, ci.image_id,
                p.barcode, p.overrides, p.catalog_version, ci.version AS central_version,
                ARRAY(SELECT f.id FROM club.product_photo f
                       WHERE f.club_id = p.club_id AND f.product_id = p.id AND f.proposed
                         AND NOT EXISTS (SELECT 1 FROM club.product_photo_decision d
                                          WHERE d.club_id = f.club_id AND d.photo_id = f.id)
                       ORDER BY f.created_at DESC) AS proposed
           FROM club.product p LEFT JOIN platform.catalog_item ci ON ci.id = p.catalog_item_id
          WHERE p.club_id = $1 ORDER BY p.category, p.name`,
      );
      const formats = await q<{
        id: string;
        product_id: string;
        label: string;
        kind: string;
        units_out: number | null;
        active: boolean;
        price_fg: string | null;
        valid_from: Date | null;
        special: number;
      }>(
        `SELECT f.id, f.product_id, f.label, f.kind, f.units_out, f.active, p.price_fg::text, p.valid_from,
                (SELECT count(DISTINCT coalesce(x.area_id, x.vip_section_id))::int FROM club.price x
                  WHERE x.club_id = f.club_id AND x.sale_format_id = f.id
                    AND (x.area_id IS NOT NULL OR x.vip_section_id IS NOT NULL)) AS special
           FROM club.sale_format f
           LEFT JOIN LATERAL (
             SELECT price_fg, valid_from FROM club.price
              WHERE club_id = f.club_id AND sale_format_id = f.id AND area_id IS NULL AND vip_section_id IS NULL
                AND valid_from <= $2
              ORDER BY valid_from DESC, created_at DESC LIMIT 1) p ON true
          WHERE f.club_id = $1 ORDER BY f.label`,
        [at],
      );
      const team = await q<{
        id: string;
        display_name: string;
        status: string;
        role: string | null;
      }>(
        `SELECT m.id, m.display_name, m.status,
                (SELECT r.role FROM club.member_role_period r
                  WHERE r.club_id = m.club_id AND r.member_id = m.id AND r.valid @> $2::timestamptz LIMIT 1) AS role
           FROM club.member m WHERE m.club_id = $1 AND m.status <> 'left' ORDER BY m.display_name`,
        [at],
      );
      const invitations = await q<{
        id: string;
        role: string;
        display_name: string | null;
        expires_at: Date;
      }>(
        `SELECT id, role, display_name, expires_at FROM platform.invitation
          WHERE club_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC`,
        [at],
      );
      const mode = await q<{ m: string | null; r: string | null }>(
        `SELECT (SELECT value->>'mode' FROM club.club_setting WHERE club_id = $1 AND key = 'storeroom_mode'
            AND valid_from <= $2::timestamptz ORDER BY valid_from DESC, id DESC LIMIT 1) AS m,
                (SELECT value->>'mode' FROM club.club_setting WHERE club_id = $1 AND key = 'remainder_check_mode'
            AND valid_from <= $2::timestamptz ORDER BY valid_from DESC, id DESC LIMIT 1) AS r`,
        [at],
      );
      return {
        role,
        /** D74 : approvisionnement simple (le gérant se sert lui-même) ou double contrôle. */
        storeroomMode: mode[0]?.m === 'simple' ? ('simple' as const) : ('dual' as const),
        /** 3.3 : contrôle des restes strict (défaut) ou flexible. */
        remainderMode: mode[0]?.r === 'flexible' ? ('flexible' as const) : ('strict' as const),
        counters: counters.map((x) => ({
          id: x.id,
          name: x.name,
          defaultAreaId: x.default_area_id,
          active: x.active,
        })),
        locations: locations.map((x) => ({
          id: x.id,
          kind: x.kind,
          counterId: x.counter_id,
          name: x.name,
          active: x.active,
        })),
        products: products.map((x) => ({
          id: x.id,
          name: x.name,
          category: x.category,
          subcategory: x.subcategory,
          stockUnit: x.stock_unit,
          volumeMl: x.volume_ml,
          active: x.active,
          catalogItemId: x.catalog_item_id,
          photo: photoRef(x.photo_id, x.image_id),
          barcode: x.barcode,
          overrides: x.overrides,
          catalogUpdate: x.central_version !== null && x.central_version > (x.catalog_version ?? 0),
          proposedPhotos: x.proposed,
        })),
        formats: formats.map((x) => ({
          id: x.id,
          productId: x.product_id,
          label: x.label,
          kind: x.kind,
          unitsOut: x.units_out,
          active: x.active,
          priceFg: x.price_fg === null ? null : Number(x.price_fg),
          priceSince: x.valid_from?.toISOString() ?? null,
          specialPrices: x.special,
        })),
        team: (reader ? [] : team).map((x) => ({
          memberId: x.id,
          name: x.display_name,
          status: x.status,
          role: x.role,
        })),
        invitations: (reader ? [] : invitations).map((x) => ({
          id: x.id,
          role: x.role,
          name: x.display_name,
          expiresAt: x.expires_at.toISOString(),
        })),
      };
    });
  }

  async member(ctx: ClubContext, memberId: string) {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const r = await c.query<{ id: string; display_name: string; status: string }>(
        'SELECT id, display_name, status FROM club.member WHERE club_id = $1 AND id = $2',
        [ctx.clubId, memberId],
      );
      const m = r.rows[0];
      if (!m) throw notFound();
      const role = await roleAt(c, { clubId: ctx.clubId, memberId, at: this.at() });
      return { memberId: m.id, displayName: m.display_name, status: m.status, role };
    });
  }

  async night(ctx: ClubContext, nightId: string) {
    const r = await withClub(this.pool, ctx.clubId, (c) =>
      c.query<{ id: string; status: string; business_date: string; label: string }>(
        'SELECT id, status, business_date::text, label FROM club.night WHERE club_id = $1 AND id = $2',
        [ctx.clubId, nightId],
      ),
    );
    const n = r.rows[0];
    if (!n) throw notFound();
    return { nightId: n.id, status: n.status, businessDate: n.business_date, label: n.label };
  }

  /** Diagnostic des droits effectifs (0.10) : le patron pour tout membre, chacun pour lui-même. */
  async rights(ctx: ClubContext, memberId: string) {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const exists = await c.query('SELECT 1 FROM club.member WHERE club_id = $1 AND id = $2', [
        ctx.clubId,
        memberId,
      ]);
      if (!exists.rowCount) throw notFound();
      // D36 : chacun voit les siens ; le patron, les associés expressément autorisés, et le gérant
      // principal (lecture seule) pour son équipe : serveurs et gérants.
      if (memberId !== ctx.memberId) {
        const target = await roleAt(c, { clubId: ctx.clubId, memberId, at: this.at() });
        const d = await decideFor(
          c,
          { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() },
          'd36.consulter_les_droits_d_un_membre',
          { assigned: target === 'waiter' || target === 'manager' },
        );
        if (!d.allowed)
          throw forbidden(
            'RIGHT_DENIED',
            'Diagnostic réservé au patron, aux associés autorisés et au gérant principal pour son équipe',
          );
      }
      return rightsReport(c, { clubId: ctx.clubId, memberId, at: this.at() });
    });
  }

  /** D33 : ce que le serveur détient et ce qu'il doit remettre à chaque comptoir, pour une soirée. */
  async position(ctx: ClubContext, nightId?: string) {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const n = nightId
        ? await c.query<{ id: string }>(
            'SELECT id FROM club.night WHERE club_id = $1 AND id = $2',
            [ctx.clubId, nightId],
          )
        : await c.query<{ id: string }>(
            `SELECT id FROM club.night WHERE club_id = $1 AND status <> 'closed_final'
              ORDER BY opened_at DESC LIMIT 1`,
            [ctx.clubId],
          );
      const night = n.rows[0]?.id;
      if (!night) throw notFound();
      const collected = await c.query<{ counter_id: string; amount: number }>(
        `SELECT l.counter_id, sum(pa.amount_fg)::bigint AS amount
           FROM club.payment p
           JOIN club.payment_allocation pa ON pa.club_id = p.club_id AND pa.payment_id = p.id
           JOIN club.order_line l ON l.club_id = pa.club_id AND l.id = pa.line_id
          WHERE p.club_id = $1 AND p.night_id = $2 AND p.received_by = $3 AND p.method = 'cash'
            AND p.shift_id IS NULL AND p.status = 'confirmed'
          GROUP BY l.counter_id`,
        [ctx.clubId, night, ctx.memberId],
      );
      const handovers = await c.query<{
        counter_id: string;
        declared: number;
        received: number | null;
        status: string;
      }>(
        `SELECT s.counter_id, t.amount_declared_fg AS declared, t.amount_received_fg AS received, t.status
           FROM club.money_transfer t
           JOIN club.ledger_account a ON a.club_id = t.club_id AND a.id = t.to_account_id
           JOIN club.shift s ON s.club_id = a.club_id AND s.id = a.shift_id
          WHERE t.club_id = $1 AND t.night_id = $2 AND t.declared_by = $3 AND t.kind = 'cash_handover'`,
        [ctx.clubId, night, ctx.memberId],
      );
      const pos = waiterPosition(
        collected.rows.map((r) => ({ counterId: r.counter_id, amount: fg(r.amount) })),
        handovers.rows.map((h) => ({
          counterId: h.counter_id,
          declared: fg(h.declared),
          ...(h.status !== 'declared' && h.received !== null ? { received: fg(h.received) } : {}),
        })),
      );
      // Montants en nombres entiers de FG (JSON) ; jamais de flottant.
      return {
        nightId: night,
        heldFg: Number(pos.held),
        inTransitFg: Number(pos.inTransit),
        counters: pos.counters.map((x) => ({
          counterId: x.counterId,
          collectedFg: Number(x.collected),
          declaredFg: Number(x.declared),
          inTransitFg: Number(x.inTransit),
          receivedFg: Number(x.received),
          varianceFg: Number(x.variance),
          toHandOverFg: Number(x.toHandOver),
        })),
      };
    });
  }

  /**
   * Envoi d'opérations (chemin de la synchronisation, étape 0.12) : l'auteur et l'appareil sont ceux de la
   * session ; le club est celui de la session. Les droits sont revérifiés par le moteur pour chaque opération.
   */
  async submit(auth: AuthContext, ctx: ClubContext, ops: unknown[]): Promise<ApplyResult[]> {
    for (const raw of ops) {
      const o = (raw ?? {}) as { clubId?: unknown; memberId?: unknown; deviceId?: unknown };
      if (o.clubId !== ctx.clubId) throw notFound();
      if (o.memberId !== ctx.memberId)
        throw forbidden('AUTHOR_MISMATCH', "L'auteur d'une opération est la personne connectée");
      if (o.deviceId !== undefined && o.deviceId !== auth.deviceId)
        throw forbidden('DEVICE_MISMATCH', "L'appareil d'une opération est celui de la session");
    }
    const out: ApplyResult[] = [];
    for (const raw of ops) out.push(await applyOperation(this.pool, raw));
    if (out.some((r) => r.status !== 'rejected' && !r.replay)) wakeClub(ctx.clubId);
    return out;
  }

  /** Compte et rôle actuel d'un membre actif de ce club (procédure assistée, D38). */
  async memberAccount(
    ctx: ClubContext,
    memberId: string,
  ): Promise<{ accountId: string; role: string }> {
    return withClub(this.pool, ctx.clubId, async (c) => {
      const r = await c.query<{ account_id: string | null; status: string }>(
        'SELECT account_id, status FROM club.member WHERE club_id = $1 AND id = $2',
        [ctx.clubId, memberId],
      );
      const m = r.rows[0];
      if (!m?.account_id || m.status !== 'active') throw notFound();
      const role = await roleAt(c, { clubId: ctx.clubId, memberId, at: this.at() });
      if (!role) throw notFound();
      return { accountId: m.account_id, role };
    });
  }

  /**
   * Étape 0.12 : synchronisation. Chaque opération signée est vérifiée avec la clé publique de son appareil
   * d'origine, puis appliquée par le moteur (droits revérifiés, idempotence). Trois cas :
   * - saisie de la personne connectée sur son appareil (cas courant) ;
   * - saisie d'un autre appareil lue par QR et relayée : appliquée au nom de son auteur, relais noté ;
   * - saisie d'une autre personne restée sur cet appareil (sa session est finie) : quarantaine (D21).
   */
  async sync(
    auth: AuthContext,
    ctx: ClubContext,
    ops: { env: unknown; sig: string }[],
    cursor: string | null,
  ): Promise<SyncResponse> {
    const keys = new Map<string, string | null>();
    const keyOf = async (deviceId: string) => {
      if (!keys.has(deviceId)) {
        const r = await this.pool.query<{ public_key: string | null }>(
          'SELECT public_key FROM platform.device WHERE id = $1',
          [deviceId],
        );
        keys.set(deviceId, r.rows[0]?.public_key ?? null);
      }
      return keys.get(deviceId) ?? null;
    };
    const results: SyncResult[] = [];
    const refuse = (id: string, code: string, message: string) =>
      results.push({ id, status: 'rejected', errorCode: code, replay: false, message });
    for (const raw of ops) {
      const parsed = envelopeSchema.safeParse(raw.env);
      if (!parsed.success) {
        const id = (raw.env as { id?: unknown } | null)?.id;
        refuse(typeof id === 'string' ? id : '', 'VALIDATION', 'Opération illisible');
        continue;
      }
      const env = parsed.data;
      if (env.clubId !== ctx.clubId) throw notFound();
      const own = env.deviceId === undefined || env.deviceId === auth.deviceId;
      const pub = env.deviceId ? await keyOf(env.deviceId) : null;
      if (pub) {
        if (!(await verifyEnvelope(pub, env, raw.sig))) {
          refuse(env.id, 'SIGNATURE_INVALID', 'Signature de l’appareil invalide : contenu modifié');
          continue;
        }
      } else if (!own) {
        refuse(env.id, 'SIGNATURE_INVALID', 'Appareil d’origine inconnu : signature invérifiable');
        continue;
      }
      const opts: ApplyOptions = {};
      if (!own) opts.relayedBy = ctx.memberId;
      else if (env.memberId !== ctx.memberId) opts.carried = true;
      const r = await applyOperation(this.pool, own ? env : { ...env, source: 'qr' }, opts);
      const message = r.result['message'];
      results.push({
        id: r.id,
        status: r.status,
        errorCode: r.errorCode,
        replay: r.replay,
        ...(typeof message === 'string' ? { message } : {}),
      });
    }
    if (results.some((r) => r.status !== 'rejected' && !r.replay)) wakeClub(ctx.clubId);
    const after = /^[0-9]{1,18}$/.test(cursor ?? '') ? Number(cursor) : 0;
    const changes = await withClub(this.pool, ctx.clubId, (c) =>
      c.query<{
        id: string;
        received_seq: string;
        body: string;
        author_id: string;
        author_name: string;
        written_at: Date;
        source: string;
        relayed_name: string | null;
        priority: boolean;
        night_id: string | null;
      }>(
        `SELECT m.id, m.received_seq, m.body, m.author_id, a.display_name AS author_name, m.written_at, m.source,
                r.display_name AS relayed_name, m.priority, m.night_id
           FROM club.memo m
           JOIN club.member a ON a.club_id = m.club_id AND a.id = m.author_id
           LEFT JOIN club.member r ON r.club_id = m.club_id AND r.id = m.relayed_by
          WHERE m.club_id = $1 AND m.received_seq > $2
          ORDER BY m.received_seq LIMIT 200`,
        [ctx.clubId, after],
      ),
    );
    const items: MemoChange[] = changes.rows.map((m) => ({
      kind: 'memo',
      id: m.id,
      seq: Number(m.received_seq),
      body: m.body,
      authorId: m.author_id,
      authorName: m.author_name,
      writtenAt: m.written_at.toISOString(),
      source: m.source,
      relayedByName: m.relayed_name,
      priority: m.priority,
      nightId: m.night_id,
    }));
    const p = await securityPolicy(this.pool, new Date(this.now()));
    // D42 : fin de la soirée en cours + 8 h (réglables), sinon dernier contact + durée maximale.
    const night = await withClub(
      this.pool,
      ctx.clubId,
      async (c) =>
        (
          await c.query<{
            business_date: string;
            service_ended_at: Date | null;
            planned_end_at: Date | null;
          }>(
            `SELECT business_date::text, service_ended_at, planned_end_at FROM club.night
            WHERE club_id = $1 AND status IN ('operating', 'service_ended')
            ORDER BY opened_at DESC LIMIT 1`,
            [ctx.clubId],
          )
        ).rows[0],
    );
    const until = offlineDeadline(
      this.now(),
      night
        ? {
            businessDate: night.business_date,
            serviceEndedAt: night.service_ended_at,
            plannedEndAt: night.planned_end_at,
          }
        : null,
      p,
    );
    return {
      results,
      changes: items,
      cursor: String(items.at(-1)?.seq ?? after),
      serverTime: this.at(),
      offlineUntil: new Date(until).toISOString(),
      mode: auth.drainOnly || ctx.status === 'left' ? 'drain' : 'normal',
    };
  }

  /** Clés publiques des appareils liés aux membres de l'établissement (vérification des QR hors ligne). */
  async deviceKeys(ctx: ClubContext): Promise<Record<string, string>> {
    const r = await withClub(this.pool, ctx.clubId, (c) =>
      c.query<{ id: string; public_key: string }>(
        `SELECT DISTINCT d.id, d.public_key
           FROM club.member m
           JOIN platform.device_binding b ON b.account_id = m.account_id
           JOIN platform.device d ON d.id = b.device_id
          WHERE m.club_id = $1 AND d.public_key IS NOT NULL`,
        [ctx.clubId],
      ),
    );
    return Object.fromEntries(r.rows.map((x) => [x.id, x.public_key]));
  }

  /** Clé publique de l'appareil de la session : enregistrée une fois, jamais remplacée en silence. */
  async registerDeviceKey(auth: AuthContext, publicKey: string): Promise<{ registered: true }> {
    try {
      await importPublicKey(publicKey);
    } catch {
      throw new ApiError(400, 'VALIDATION', 'Clé publique illisible');
    }
    const r = await this.pool.query(
      `UPDATE platform.device SET public_key = $2, key_registered_at = $3
        WHERE id = $1 AND public_key IS NULL`,
      [auth.deviceId, publicKey, new Date(this.now())],
    );
    if (!r.rowCount) {
      const cur = await this.pool.query<{ public_key: string | null }>(
        'SELECT public_key FROM platform.device WHERE id = $1',
        [auth.deviceId],
      );
      if (cur.rows[0]?.public_key !== publicKey)
        throw new ApiError(
          409,
          'DEVICE_KEY_MISMATCH',
          'Une autre clé est déjà enregistrée pour cet appareil : faites-le oublier puis reconnectez-le',
        );
    }
    return { registered: true };
  }

  async roleOf(ctx: ClubContext): Promise<string | null> {
    return withClub(this.pool, ctx.clubId, (c) =>
      roleAt(c, { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() }),
    );
  }

  async assertCanInvite(ctx: ClubContext, role: string): Promise<void> {
    await this.require(ctx, 's04.affecter_un_employe_deja_inscrit');
    if (role === 'owner')
      throw forbidden('RIGHT_DENIED', 'Le patron est invité par la plateforme (S80)');
    if (role === 'partner' || role === 'head_manager') {
      const r = await withClub(this.pool, ctx.clubId, (c) =>
        roleAt(c, { clubId: ctx.clubId, memberId: ctx.memberId, at: this.at() }),
      );
      if (r !== 'owner')
        throw forbidden('RIGHT_DENIED', 'Seul le patron invite un associé ou un gérant principal');
    }
  }
}
