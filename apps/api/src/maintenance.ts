// D64 : maintenance programmée par le Super Admin. Lue par tous les appareils (route publique /status)
// et appliquée aux routes métier : réponse 503 « MAINTENANCE », distincte d'une perte de réseau.
import { type CanActivate, Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { ApiError } from './errors.ts';

export interface MaintenanceWindow {
  id: string;
  message: string;
  startsAt: string;
  endsAt: string;
}

export interface MaintenanceStatus {
  /** Fenêtre en cours, ou null. */
  active: MaintenanceWindow | null;
  /** Prochaine fenêtre annoncée (24 h), ou null. */
  upcoming: MaintenanceWindow | null;
}

const CACHE_MS = 5_000;
const ANNOUNCE_MS = 24 * 3_600_000;

export class MaintenanceService {
  private cache: { at: number; value: MaintenanceStatus } | null = null;
  readonly pool: pg.Pool;
  readonly now: () => number;
  constructor(pool: pg.Pool, now: () => number) {
    this.pool = pool;
    this.now = now;
  }

  /** À appeler après toute programmation ou clôture : l'effet est immédiat sur cette instance. */
  invalidate(): void {
    this.cache = null;
  }

  async status(): Promise<MaintenanceStatus> {
    const t = this.now();
    if (this.cache && t - this.cache.at < CACHE_MS) return this.cache.value;
    const r = await this.pool.query<{
      id: string;
      message: string;
      starts_at: Date;
      ends_at: Date;
    }>(
      `SELECT m.id, m.message, m.starts_at, m.ends_at
         FROM platform.maintenance m
        WHERE m.ends_at > $1 AND m.starts_at <= $2
          AND NOT EXISTS (SELECT 1 FROM platform.maintenance_end e WHERE e.maintenance_id = m.id)
        ORDER BY m.starts_at`,
      [new Date(t), new Date(t + ANNOUNCE_MS)],
    );
    const view = (x: (typeof r.rows)[number]): MaintenanceWindow => ({
      id: x.id,
      message: x.message,
      startsAt: x.starts_at.toISOString(),
      endsAt: x.ends_at.toISOString(),
    });
    const active = r.rows.find((x) => x.starts_at.getTime() <= t);
    const upcoming = r.rows.find((x) => x.starts_at.getTime() > t);
    const value = {
      active: active ? view(active) : null,
      upcoming: upcoming ? view(upcoming) : null,
    };
    this.cache = { at: t, value };
    return value;
  }
}

/** Garde des routes métier : pendant une fenêtre active, 503 avec le message et la fin prévue. */
@Injectable()
export class MaintenanceGuard implements CanActivate {
  readonly maintenance: MaintenanceService;
  constructor(@Inject(MaintenanceService) maintenance: MaintenanceService) {
    this.maintenance = maintenance;
  }
  async canActivate(): Promise<boolean> {
    const { active } = await this.maintenance.status();
    if (active)
      throw new ApiError(503, 'MAINTENANCE', active.message, {
        startsAt: active.startsAt,
        endsAt: active.endsAt,
      });
    return true;
  }
}
