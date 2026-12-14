// Contexte d'exécution d'une opération : acteur, rôle à l'instant de la saisie, formule, droits (invariant 6).
import { permissions, type OperationEnvelope } from '@noctis/domain';
import type { Client } from '../pool.ts';
import { fail } from './errors.ts';
import { Ledger } from './ledger.ts';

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

export class OpContext {
  readonly ledger: Ledger;
  readonly at: string;
  /** Opération arrivée après la fin de service de sa soirée (D28). */
  late = false;
  private roleCache: permissions.Role | null | undefined;

  readonly c: Client;
  readonly env: OperationEnvelope;
  constructor(c: Client, env: OperationEnvelope) {
    this.c = c;
    this.env = env;
    this.ledger = new Ledger(c, env.clubId);
    this.at = new Date(env.occurredAt).toISOString();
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
    const r = await this.q(
      `SELECT 1 FROM club.mission WHERE club_id = $1 AND member_id = $2 AND kind = $3 AND valid @> $4::timestamptz
         AND (ended_at IS NULL OR ended_at > $4::timestamptz)
         AND ($5::uuid IS NULL OR night_id IS NULL OR night_id = $5) AND ($6::uuid IS NULL OR counter_id IS NULL OR counter_id = $6)`,
      [this.clubId, member, kind, this.at, extra.nightId ?? null, extra.counterId ?? null],
    );
    return r.length > 0;
  }

  /** Vérifie un droit de la matrice pour un membre (l'acteur par défaut) ; refuse sinon. */
  async require(
    key: string,
    facts: Omit<permissions.PermissionContext, 'plan' | 'adjustment'> & { nightId?: string },
    member = this.actor,
  ): Promise<void> {
    const role = member === this.actor ? await this.role() : await this.roleOf(member);
    if (!role) return fail('RIGHT_DENIED', 'Aucune fonction active au moment de la saisie');
    const adj = await this.q<{ effect: 'grant' | 'restrict' }>(
      `SELECT effect FROM club.permission_adjustment WHERE club_id = $1 AND member_id = $2 AND permission_key = $3
         AND valid @> $4::timestamptz ORDER BY (effect = 'restrict') DESC LIMIT 1`,
      [this.clubId, member, key, this.at],
    );
    const { nightId, ...rest } = facts;
    const d = permissions.decide(role, key, {
      ...rest,
      plan: await this.plan(nightId),
      ...(adj[0] ? { adjustment: adj[0].effect } : {}),
    });
    if (!d.allowed) fail('RIGHT_DENIED', d.reason, { key });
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
    if (n.status === 'closed_final') fail('PERIOD_CLOSED', 'Soirée clôturée définitivement');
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
