// Routes HTTP de l'étape 0.9–0.10. Corps validés par zod ; secrets uniquement dans le corps, jamais dans l'URL.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { securityPolicy, withClub } from '@noctis/db';
import { securityBounds, securityPolicySchema } from '@noctis/domain';
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { AllowDrain, AllowMfaSetup, Auth, Public } from './auth.guard.ts';
import { ClubService } from './club.service.ts';
import { ApiError, forbidden, notFound, parse } from './errors.ts';
import { IdentityService, type AuthContext } from './identity.ts';

export const PG_POOL = Symbol('PG_POOL');

const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
const uuid = z.uuid();
const ip = (req: FastifyRequest) => req.ip;

@Controller()
export class HealthController {
  readonly pool: pg.Pool;
  constructor(@Inject(PG_POOL) pool: pg.Pool) {
    this.pool = pool;
  }
  @Public()
  @Get('health')
  async health() {
    await this.pool.query('SELECT 1');
    return { status: 'ok', database: 'ok' };
  }
}

@Controller()
export class AuthController {
  readonly identity: IdentityService;
  constructor(@Inject(IdentityService) identity: IdentityService) {
    this.identity = identity;
  }

  @Public()
  @Post('auth/activate')
  @HttpCode(200)
  activate(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(
      z.object({
        invitationToken: z.string().min(10).max(200),
        password: z.string().max(128),
        deviceId: uuid,
        platform: z.enum(['android', 'ios', 'desktop', 'other']).optional(),
        phone: phone.optional(),
        displayName: z.string().trim().min(1).max(120).optional(),
      }),
      body,
    );
    return this.identity.activate(
      {
        token: b.invitationToken,
        password: b.password,
        deviceId: b.deviceId,
        ...(b.platform ? { platform: b.platform } : {}),
        ...(b.phone ? { phone: b.phone } : {}),
        ...(b.displayName ? { displayName: b.displayName } : {}),
      },
      ip(req),
    );
  }

  @Public()
  @Post('auth/invitation')
  @HttpCode(200)
  invitation(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(z.object({ invitationToken: z.string().min(10).max(200) }), body);
    return this.identity.invitationPreview(b.invitationToken, ip(req));
  }

  /**
   * Mot de passe oublié (D11 : les SMS servent à la récupération). Aucun fournisseur SMS n'est encore
   * choisi (D38) : la route répond honnêtement, sans révéler si le numéro a un compte.
   */
  @Public()
  @Post('auth/recovery')
  @HttpCode(503)
  recovery(@Body() body: unknown) {
    parse(z.object({ phone }), body);
    throw new ApiError(
      503,
      'SMS_UNAVAILABLE',
      "L'envoi de SMS n'est pas encore disponible. Demandez à votre gérant une nouvelle invitation.",
    );
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  login(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(
      z.object({
        phone,
        password: z.string().max(128),
        deviceId: uuid,
        platform: z.enum(['android', 'ios', 'desktop', 'other']).optional(),
        totp: z
          .string()
          .regex(/^[0-9]{6}$/)
          .optional(),
        /** D35 : « Ce téléphone n'est pas le mien » (session limitée à la soirée, sans PIN). */
        borrowed: z.boolean().optional(),
      }),
      body,
    );
    return this.identity.login(
      {
        phone: b.phone,
        password: b.password,
        deviceId: b.deviceId,
        ...(b.platform ? { platform: b.platform } : {}),
        ...(b.totp ? { totp: b.totp } : {}),
        ...(b.borrowed ? { borrowed: true } : {}),
      },
      ip(req),
    );
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(@Body() body: unknown) {
    const b = parse(z.object({ refreshToken: z.string().min(10).max(200) }), body);
    return this.identity.refresh(b.refreshToken);
  }

  @Public()
  @Post('auth/pin/unlock')
  @HttpCode(200)
  unlock(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(
      z.object({ accountId: uuid, deviceId: uuid, pin: z.string().regex(/^[0-9]{6}$/) }),
      body,
    );
    return this.identity.unlockWithPin(b, ip(req));
  }

  @AllowMfaSetup()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Auth() auth: AuthContext) {
    await this.identity.logout(auth);
  }

  @AllowMfaSetup()
  @Post('auth/mfa/setup')
  @HttpCode(200)
  mfaSetup(@Auth() auth: AuthContext) {
    return this.identity.mfaSetup(auth);
  }

  @AllowMfaSetup()
  @Post('auth/mfa/enable')
  @HttpCode(200)
  mfaEnable(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ code: z.string().regex(/^[0-9]{6}$/) }), body);
    return this.identity.mfaEnable(auth, b.code);
  }

  @AllowMfaSetup()
  @Get('me')
  async me(@Auth() auth: AuthContext) {
    return {
      accountId: auth.accountId,
      displayName: await this.identity.displayName(auth.accountId),
      deviceId: auth.deviceId,
      scope: auth.scope,
      sessionKind: auth.kind,
      activeClubId: auth.activeClubId,
      clubs: auth.scope === 'full' ? await this.identity.memberships(auth.accountId) : [],
    };
  }

  /** Gestion des sessions : session en cours, historique récent, téléphones liés. */
  @Get('auth/sessions')
  sessions(@Auth() auth: AuthContext) {
    return this.identity.sessions(auth);
  }

  @Post('auth/devices/:deviceId/forget')
  @HttpCode(200)
  forget(@Auth() auth: AuthContext, @Param('deviceId') deviceId: string) {
    if (!uuid.safeParse(deviceId).success) throw notFound();
    return this.identity.forgetDevice(auth, deviceId);
  }

  @Post('session/club')
  @HttpCode(200)
  selectClub(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ clubId: uuid }), body);
    return this.identity.selectClub(auth, b.clubId);
  }

  @Post('device/pin')
  @HttpCode(200)
  setPin(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ pin: z.string() }), body);
    return this.identity.setPin(auth, b.pin);
  }
}

@Controller('club')
export class ClubController {
  readonly clubs: ClubService;
  readonly identity: IdentityService;
  constructor(
    @Inject(ClubService) clubs: ClubService,
    @Inject(IdentityService) identity: IdentityService,
  ) {
    this.clubs = clubs;
    this.identity = identity;
  }

  @Get()
  async info(@Auth() auth: AuthContext) {
    return this.clubs.info(await this.clubs.context(auth));
  }

  @Get('members/:memberId')
  async member(@Auth() auth: AuthContext, @Param('memberId') memberId: string) {
    const id = uuid.safeParse(memberId);
    if (!id.success) throw notFound();
    return this.clubs.member(await this.clubs.context(auth), id.data);
  }

  @Get('nights/:nightId')
  async night(@Auth() auth: AuthContext, @Param('nightId') nightId: string) {
    const id = uuid.safeParse(nightId);
    if (!id.success) throw notFound();
    return this.clubs.night(await this.clubs.context(auth), id.data);
  }

  @Get('rights/:memberId')
  async rights(@Auth() auth: AuthContext, @Param('memberId') memberId: string) {
    const id = uuid.safeParse(memberId);
    if (!id.success) throw notFound();
    return this.clubs.rights(await this.clubs.context(auth), id.data);
  }

  @Get('position')
  async position(@Auth() auth: AuthContext, @Query('nightId') nightId?: string) {
    const ctx = await this.clubs.context(auth);
    if (nightId !== undefined && !uuid.safeParse(nightId).success) throw notFound();
    return this.clubs.position(ctx, nightId);
  }

  @AllowDrain()
  @Post('operations')
  @HttpCode(200)
  async operations(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ operations: z.array(z.unknown()).min(1).max(100) }), body);
    // Membre retiré ou appareil révoqué : les saisies en attente sont reçues (puis examinées), jamais perdues.
    const ctx = await this.clubs.context(auth, { allowLeft: true });
    return { results: await this.clubs.submit(auth, ctx, b.operations) };
  }

  @Post('invitations')
  @HttpCode(201)
  async invite(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({
        role: z.enum(['partner', 'head_manager', 'manager', 'waiter', 'owner']),
        displayName: z.string().trim().min(1).max(120),
        phone: phone.optional(),
      }),
      body,
    );
    const ctx = await this.clubs.context(auth);
    await this.clubs.assertCanInvite(ctx, b.role);
    return this.identity.createInvitation(ctx.clubId, auth.accountId, b);
  }
}

/** Équipe NOCTIS (D19) : comptes nominatifs, 2FA obligatoire, aucun accès aux données métier des clubs. */
@Controller('platform')
export class PlatformController {
  readonly pool: pg.Pool;
  constructor(@Inject(PG_POOL) pool: pg.Pool) {
    this.pool = pool;
  }

  private async staff(auth: AuthContext, profiles: string[]) {
    const r = await this.pool.query<{ profile: string }>(
      'SELECT profile FROM platform.platform_staff WHERE account_id = $1 AND active AND totp_enabled_at IS NOT NULL',
      [auth.accountId],
    );
    const p = r.rows[0]?.profile;
    if (!p) throw notFound();
    if (!profiles.includes(p)) throw forbidden('RIGHT_DENIED', 'Profil de plateforme insuffisant');
    return p;
  }

  @Get('me')
  async me(@Auth() auth: AuthContext) {
    return { profile: await this.staff(auth, ['owner', 'support', 'billing']) };
  }

  /** D35 : paramètres de sécurité en vigueur, avec leurs bornes. */
  @Get('security-policy')
  async getPolicy(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner']);
    return { current: await securityPolicy(this.pool), bounds: securityBounds() };
  }

  /**
   * D35 : nouvelle version des paramètres de sécurité (Super Admin seulement). Une valeur hors bornes est
   * refusée ; une version publiée n'est jamais modifiée (on en publie une nouvelle).
   */
  @Post('security-policy')
  @HttpCode(200)
  async setPolicy(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    const b = parse(
      z.object({ policy: securityPolicySchema, reason: z.string().trim().min(3).max(500) }),
      body,
    );
    const r = await this.pool.query<{ version: number }>(
      `INSERT INTO platform.security_policy (policy, author_account_id, reason) VALUES ($1, $2, $3)
       RETURNING version`,
      [b.policy, auth.accountId, b.reason],
    );
    const version = r.rows[0]?.version ?? 0;
    await this.pool.query(
      `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, after, reason)
       VALUES ($1, 'security_policy.publish', 'security_policy', $2, $3, $4)`,
      [auth.accountId, String(version), b.policy, b.reason],
    );
    return { version, policy: b.policy };
  }

  /** Changement de formule : la soirée déjà ouverte garde la formule figée à son ouverture (D22). */
  @Post('clubs/:clubId/subscription')
  @HttpCode(200)
  async subscription(
    @Auth() auth: AuthContext,
    @Param('clubId') clubId: string,
    @Body() body: unknown,
  ) {
    await this.staff(auth, ['owner', 'billing']);
    if (!uuid.safeParse(clubId).success) throw notFound();
    const b = parse(
      z.object({ plan: z.enum(['standard', 'pro']), reason: z.string().trim().min(3).max(500) }),
      body,
    );
    return withClub(this.pool, clubId, async (c) => {
      await c.query("SELECT set_config('app.account_id', $1, true)", [auth.accountId]);
      const before = await c.query<{ plan: string }>(
        'SELECT plan FROM platform.subscription WHERE club_id = $1 FOR UPDATE',
        [clubId],
      );
      const from = before.rows[0]?.plan;
      if (!from) throw notFound();
      if (from === b.plan) throw new ApiError(409, 'ALREADY_DONE', 'Formule inchangée');
      await c.query('UPDATE platform.subscription SET plan = $2 WHERE club_id = $1', [
        clubId,
        b.plan,
      ]);
      await c.query(
        `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, club_id, before, after, reason)
         VALUES ($1, 'subscription.plan', 'club', $2, $3, $4, $5, $6)`,
        [auth.accountId, clubId, clubId, { plan: from }, { plan: b.plan }, b.reason],
      );
      return { clubId, plan: b.plan, previous: from };
    });
  }
}
