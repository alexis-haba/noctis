// Contexte d'exécution d'une opération : acteur, rôle à l'instant de la saisie, formule, droits (invariant 6).
import { createHash } from 'node:crypto';
import { hashedContent, type OperationEnvelope, type permissions } from '@noctis/domain';
import type { Client } from '../pool.ts';
import { fail } from './errors.ts';
import { Ledger } from './ledger.ts';
import { decideFor, type Facts } from './rights.ts';

export interface NightRow {
  id: string;
  status: 'operating' | 'service_ended' | 'closed_provisional' | 'closed_final';
  business_date: string;
  service_ended_at: Date | null;
  entitlements_snapshot: { plan: permissions.Plan };
}

export interface ShiftRow {
  id: string;
  night_id: string;
  counter_id: string;
  holder_member_id: string;
  closed_at: Date | null;
}

/**
 * Heure du téléphone non fiable (point C, consigne du fondateur). Au-delà de ce délai entre l'heure de saisie
 * déclarée et la réception, chaque droit est vérifié DEUX fois : à l'heure de saisie ET à la réception.
 * Un droit retiré entre-temps (rôle, mission, affectation, ajustement, accord) ne peut pas être prouvé par
 * l'heure du téléphone : l'opération part « À vérifier » (RIGHTS_CHANGED), jamais appliquée d'office.
 */
export const RIGHTS_RECHECK_AFTER_MS = 60_000;

/** S32 : gestes du comptoir permis au serveur désigné sur sa caisse provisoire. */
const TILL_KEYS = new Set([
  's36.accepter_une_commande_recue_par_qr',
  's65.confirmer_la_remise_physique',
  's14.vendre_directement_au_comptoir',
  's14.confirmer_un_depot_en_caisse',
  's41.cloturer_son_comptoir',
  's15.selectionner_les_commandes_a_regler',
  // D74 : le serveur désigné compte le stock qu'il transmet à la relève de sa caisse provisoire.
  's59.compter_le_magasin',
]);

export class OpContext {
  readonly ledger: Ledger;
  /** Heure de saisie déclarée par l'appareil (date métier, rapports). */
  readonly at: string;
  /** Heure de réception par le serveur (seule heure de confiance). */
  readonly receivedAt: string;
  /** Vrai si la saisie déclarée précède nettement la réception : les droits sont revérifiés à la réception. */
  /** Rejeu sur décision humaine nommée (quarantaine) : seule l’heure de saisie compte, voir after-close. */
  delayed: boolean;
  /** Empreinte du contenu (même calcul que contentHash du domaine) : lie un accord à l'opération exacte. */
  readonly contentHash: string;
  /** Opération arrivée après la fin de service de sa soirée (D28). */
  late = false;
  /** D76 : régularisation nommée d'une saisie reçue après la clôture définitive de cette soirée. */
  regularizing: string | null = null;
  /** Étape 0.12 : membre dont l'appareil a transmis l'opération lue par QR (null : envoyée par son auteur). */
  relayedBy: string | null = null;
  private roleCache: permissions.Role | null | undefined;

  readonly c: Client;
  readonly env: OperationEnvelope;
  constructor(c: Client, env: OperationEnvelope) {
    this.c = c;
    this.env = env;
    this.ledger = new Ledger(c, env.clubId);
    this.at = new Date(env.occurredAt).toISOString();
    const now = Date.now();
    this.receivedAt = new Date(now).toISOString();
    this.delayed = now - new Date(env.occurredAt).getTime() > RIGHTS_RECHECK_AFTER_MS;
    this.contentHash = createHash('sha256').update(hashedContent(env)).digest('hex');
  }

  /** Un droit acquis à l'heure de saisie mais perdu à la réception : à vérifier (jamais appliqué d'office). */
  rightsChanged(what: string, detail: Record<string, unknown> = {}): never {
    return fail(
      'RIGHTS_CHANGED',
      `${what} : retiré entre la saisie et la réception, à vérifier`,
      detail,
    );
  }

  get clubId(): string {
    return this.env.clubId;
  }
  get actor(): string {
    return this.env.memberId;
  }

  async q<T extends object>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.c.query<T & Record<string, unknown>>(sql, params)).rows;
  }
  async one<T extends object>(sql: string, params: unknown[], what: string): Promise<T> {
    const rows = await this.q<T>(sql, params);
    return rows[0] ?? fail('NOT_FOUND', `${what} introuvable`);
  }

  /** Rôle de l'acteur au moment de la saisie (l'historique des fonctions est conservé). */
  async role(): Promise<permissions.Role | null> {
    if (this.roleCache !== undefined) return this.roleCache;
    const m = await this.one<{ status: string; left_at: Date | null }>(
      'SELECT status, left_at FROM club.member WHERE club_id = $1 AND id = $2',
      [this.clubId, this.actor],
      'Membre',
    );
    if (m.left_at && m.left_at.getTime() <= new Date(this.at).getTime())
      fail('MEMBER_INACTIVE', 'Membre parti avant la saisie');
    const r = await this.q<{ role: permissions.Role | null }>(
      'SELECT club.role_at($1, $2, $3) AS role',
      [this.clubId, this.actor, this.at],
    );
    this.roleCache = r[0]?.role ?? null;
    return this.roleCache;
  }

  async roleOf(memberId: string): Promise<permissions.Role | null> {
    const r = await this.q<{ role: permissions.Role | null }>(
      'SELECT club.role_at($1, $2, $3) AS role',
      [this.clubId, memberId, this.at],
    );
    return r[0]?.role ?? null;
  }

  async plan(nightId?: string): Promise<permissions.Plan> {
    if (nightId) {
      const n = await this.q<{ entitlements_snapshot: { plan: permissions.Plan } }>(
        'SELECT entitlements_snapshot FROM club.night WHERE club_id = $1 AND id = $2',
        [this.clubId, nightId],
      );
      if (n[0]) return n[0].entitlements_snapshot.plan; // D22 : figé à l'ouverture
    }
    const s = await this.one<{ plan: permissions.Plan }>(
      'SELECT plan FROM platform.subscription WHERE club_id = $1',
      [this.clubId],
      'Abonnement',
    );
    return s.plan;
  }

  async missionCovers(
    kind: string,
    extra: { nightId?: string; counterId?: string } = {},
    member = this.actor,
  ): Promise<boolean> {
    const covered = async (at: string) =>
      (
        await this.q(
          `SELECT 1 FROM club.mission WHERE club_id = $1 AND member_id = $2 AND kind = $3 AND valid @> $4::timestamptz
             AND (ended_at IS NULL OR ended_at > $4::timestamptz)
             AND ($5::uuid IS NULL OR night_id IS NULL OR night_id = $5) AND ($6::uuid IS NULL OR counter_id IS NULL OR counter_id = $6)`,
          [this.clubId, member, kind, at, extra.nightId ?? null, extra.counterId ?? null],
        )
      ).length > 0;
    if (!(await covered(this.at))) return false;
    if (this.delayed && !(await covered(this.receivedAt)))
      this.rightsChanged('Mission', { mission: kind });
    return true;
  }

  /** S32 : l'auteur tient-il une caisse provisoire ouverte à l'heure de la saisie ? */
  async onTill(): Promise<boolean> {
    const r = await this.q(
      `SELECT 1 FROM club.shift WHERE club_id = $1 AND holder_member_id = $2 AND kind = 'provisional'
         AND opened_at <= $3::timestamptz AND (closed_at IS NULL OR closed_at >= $3::timestamptz)`,
      [this.clubId, this.actor, this.at],
    );
    return r.length > 0;
  }

  /** Vérifie un droit de la matrice pour un membre (l'acteur par défaut) ; refuse sinon. Point de décision unique. */
  async require(
    key: string,
    facts: Facts & { nightId?: string; counterId?: string },
    member = this.actor,
  ): Promise<void> {
    if (member === this.actor) await this.role(); // membre parti avant la saisie → MEMBER_INACTIVE
    const { nightId, counterId, ...rest } = facts;
    const scope = { clubId: this.clubId, memberId: member, nightId, counterId };
    // S32 : le serveur qui tient une caisse provisoire, sous mission de vente, exerce les gestes du comptoir
    // de cette caisse au titre de « vendre avant la relève » (mission vérifiée à la saisie et à la réception).
    if (
      member === this.actor &&
      TILL_KEYS.has(key) &&
      facts.assigned === true &&
      (await this.onTill())
    ) {
      // D78 : mission limitée au comptoir de la caisse ; jamais d'arbitrage ni d'autorisation exceptionnelle.
      const covers = await this.missionCovers('provisional_till', {
        ...(nightId ? { nightId } : {}),
        ...(counterId ? { counterId } : {}),
      });
      const d = await decideFor(this.c, { ...scope, at: this.at }, 's32.vendre_avant_la_releve', {
        missionCovers: covers,
      });
      if (!d.allowed) fail('RIGHT_DENIED', d.reason, { key });
      return;
    }
    const d = await decideFor(this.c, { ...scope, at: this.at }, key, rest);
    if (!d.allowed) fail('RIGHT_DENIED', d.reason, { key });
    if (this.delayed) {
      const now = await decideFor(this.c, { ...scope, at: this.receivedAt }, key, rest);
      if (!now.allowed) this.rightsChanged('Droit', { key, reason: now.reason });
    }
  }

  /** Droit de l'auteur, sans refus : pour choisir entre deux parcours (ex. photo mise en place ou proposée). */
  async decide(key: string, facts: Facts & { nightId?: string; counterId?: string }) {
    await this.role();
    const { nightId, counterId, ...rest } = facts;
    return decideFor(
      this.c,
      { clubId: this.clubId, memberId: this.actor, nightId, counterId, at: this.at },
      key,
      rest,
    );
  }

  /**
   * Soirée cible d'une opération. Règles D28 :
   * - « create » (nouvelle commande, vente) : en exploitation, ou saisie avant la fin de service (tardive) ;
   * - « followup » (décision, remise, annulation, paiement d'une ligne existante) : permis jusqu'à la clôture
   *   définitive ; marqué tardif après la fin de service ;
   * - « read » : aucun contrôle d'état.
   * Clôture définitive : quarantaine (PERIOD_CLOSED) pour « create » et « followup ».
   */
  async night(
    nightId: string,
    { mode = 'create' }: { mode?: 'create' | 'followup' | 'read' } = {},
  ): Promise<NightRow> {
    const n = await this.one<NightRow>(
      `SELECT id, status, business_date::text, service_ended_at, entitlements_snapshot
         FROM club.night WHERE club_id = $1 AND id = $2 FOR SHARE`,
      [this.clubId, nightId],
      'Soirée',
    );
    if (mode === 'read') return n;
    if (n.status === 'closed_final' && this.regularizing === n.id) {
      this.late = true;
      return n;
    }
    // La soirée visée accompagne le refus : la quarantaine reste rattachée à sa soirée (clôture, D76).
    if (n.status === 'closed_final')
      fail('PERIOD_CLOSED', 'Soirée clôturée définitivement', { nightId: n.id });
    if (n.status === 'operating') return n;
    if (mode === 'followup') {
      this.late = true;
      return n;
    }
    if (n.service_ended_at && new Date(this.at).getTime() <= n.service_ended_at.getTime())
      this.late = true;
    else fail('NIGHT_NOT_OPERATING', 'Saisie postérieure à la fin de service');
    return n;
  }

  /** Poste ouvert tenu par un membre sur un comptoir, à l'instant de la saisie. */
  async heldShift(
    nightId: string,
    counterId?: string,
    member = this.actor,
  ): Promise<ShiftRow | undefined> {
    const r = await this.q<ShiftRow>(
      `SELECT id, night_id, counter_id, holder_member_id, closed_at FROM club.shift
        WHERE club_id = $1 AND night_id = $2 AND holder_member_id = $3 AND ($4::uuid IS NULL OR counter_id = $4)
          AND opened_at <= $5::timestamptz AND (closed_at IS NULL OR closed_at >= $5::timestamptz)
        ORDER BY opened_at DESC LIMIT 1`,
      [this.clubId, nightId, member, counterId ?? null, this.at],
    );
    return r[0];
  }

  async nextNumber(scope: string): Promise<number> {
    const r = await this.one<{ last_value: number }>(
      `INSERT INTO club.number_sequence (club_id, scope, last_value) VALUES ($1, $2, 1)
       ON CONFLICT (club_id, scope) DO UPDATE SET last_value = club.number_sequence.last_value + 1
       RETURNING last_value`,
      [this.clubId, scope],
      'Séquence',
    );
    return r.last_value;
  }

  async audit(
    action: string,
    entity: string,
    entityId: string,
    after?: unknown,
    reason?: string,
  ): Promise<void> {
    await this.c.query(
      `INSERT INTO club.audit_event (club_id, actor_member_id, action, entity, entity_id, after, reason, device_id, operation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        this.clubId,
        this.actor,
        action,
        entity,
        entityId,
        after ?? null,
        reason ?? null,
        this.env.deviceId ?? null,
        this.env.id,
      ],
    );
  }
}
