// Routes HTTP de l'étape 0.9–0.10. Corps validés par zod ; secrets uniquement dans le corps, jamais dans l'URL.
import {
  listCategories,
  listMarkets,
  listSubcategories,
  publishMarketVersion,
  saveCategory,
  saveSubcategory,
} from './markets.ts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { securityPolicy, withClub } from '@noctis/db';
import { securityBounds, securityPolicySchema } from '@noctis/domain';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { AllowDrain, AllowMfaSetup, Auth, Public } from './auth.guard.ts';
import { ClubService } from './club.service.ts';
import { ApiError, forbidden, notFound, parse } from './errors.ts';
import { IdentityService, type AuthContext } from './identity.ts';
import {
  barcodeLookup,
  clubLibrary,
  clubPhoto,
  clubProposals,
  decideProposal,
  externalImage,
  importLibrary,
  libraryImage,
  listLibrary,
  listProposals,
  listSources,
  photoSuggestions,
  proposalImage,
  requireRight,
  rightsOf,
  saveLibraryItem,
  saveSource,
  uploadLibraryImage,
} from './library.ts';
import { MaintenanceGuard, MaintenanceService } from './maintenance.ts';
import { KNOWN_PROVIDERS, Messaging } from './messaging.ts';
import { RecoveryService } from './recovery.ts';
import { serviceSnapshot, serviceStamp } from './service.reads.ts';
import { closingView } from './closing.reads.ts';
import { contributionsView } from './contributions.reads.ts';
import { interventionsView } from './interventions.reads.ts';
import { receivingView } from './stock.reads.ts';
import { bottlesView, rulesView, takeoverView } from './takeover.reads.ts';
import { readAttachment, storeAttachment, supplierDetail, suppliersView } from './supply.reads.ts';
import { nextWake } from './wake.ts';
import {
  auditClub,
  leftMember,
  listTeam,
  pendingInvitation,
  phoneInClub,
  revokeInvitation,
  revokeReactivations,
  teamCard,
} from './team.ts';

export const PG_POOL = Symbol('PG_POOL');

/** Image WebP immuable : cache privé longue durée (l'identifiant change avec le contenu). */
function image(reply: FastifyReply, bytes: Buffer): Buffer {
  void reply.header('Content-Type', 'image/webp');
  void reply.header('Cache-Control', 'private, max-age=31536000, immutable');
  void reply.header('X-Content-Type-Options', 'nosniff');
  return bytes;
}

const phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/);
const uuid = z.uuid();
const ip = (req: FastifyRequest) => req.ip;

@Controller()
export class HealthController {
  readonly pool: pg.Pool;
  readonly maintenance: MaintenanceService;
  constructor(
    @Inject(PG_POOL) pool: pg.Pool,
    @Inject(MaintenanceService) maintenance: MaintenanceService,
  ) {
    this.pool = pool;
    this.maintenance = maintenance;
  }
  @Public()
  @Get('health')
  async health() {
    await this.pool.query('SELECT 1');
    return { status: 'ok', database: 'ok' };
  }

  /** D64 : état de la plateforme lu par tous les appareils, même sans session (aucune donnée de club). */
  @Public()
  @Get('status')
  async status() {
    return { maintenance: await this.maintenance.status() };
  }
}

@Controller()
export class AuthController {
  readonly identity: IdentityService;
  readonly recovery: RecoveryService;
  readonly clubs: ClubService;
  constructor(
    @Inject(IdentityService) identity: IdentityService,
    @Inject(RecoveryService) recovery: RecoveryService,
    @Inject(ClubService) clubs: ClubService,
  ) {
    this.identity = identity;
    this.recovery = recovery;
    this.clubs = clubs;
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
   * D38 : mot de passe oublié par SMS ou par l'adresse e-mail vérifiée du compte. Même réponse, que le numéro
   * ait un compte ou non ; « simulated » signale le fournisseur de développement (aucun envoi réel).
   */
  @Public()
  @Post('auth/recovery')
  @HttpCode(202)
  recoveryStart(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(z.object({ phone, channel: z.enum(['sms', 'email']) }), body);
    return this.recovery.start(b, ip(req));
  }

  @Public()
  @Post('auth/recovery/resend')
  @HttpCode(202)
  recoveryResend(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(z.object({ requestId: uuid }), body);
    return this.recovery.resend(b.requestId, ip(req));
  }

  @Public()
  @Post('auth/recovery/verify')
  @HttpCode(200)
  recoveryVerify(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(z.object({ requestId: uuid, code: z.string().regex(/^[0-9]{6}$/) }), body);
    return this.recovery.verify(b.requestId, b.code, ip(req));
  }

  /** Nouveau mot de passe : après un code juste, ou avec le lien remis par un responsable (procédure assistée). */
  @Public()
  @Post('auth/recovery/complete')
  @HttpCode(200)
  recoveryComplete(@Body() body: unknown, @Req() req: FastifyRequest) {
    const b = parse(
      z.object({ resetToken: z.string().min(10).max(200), password: z.string().max(128) }),
      body,
    );
    return this.recovery.complete(b, ip(req));
  }

  /** D39 : confirmation « Remplacer la session » (ticket reçu à la connexion). */
  @Public()
  @Post('auth/login/confirm')
  @HttpCode(200)
  loginConfirm(@Body() body: unknown) {
    const b = parse(z.object({ ticket: z.string().min(10).max(200), deviceId: uuid }), body);
    return this.identity.confirmReplace(b);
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
      ...(await this.identity.recoveryContacts(auth.accountId)),
      clubs: auth.scope === 'full' ? await this.identity.memberships(auth.accountId) : [],
    };
  }

  /** D38 : adresse e-mail de récupération, vérifiée par un code envoyé à cette adresse. */
  @Post('me/email')
  @HttpCode(202)
  emailStart(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ email: z.email().max(254) }), body);
    return this.recovery.emailStart(auth.accountId, b.email.trim().toLowerCase());
  }

  @Post('me/email/verify')
  @HttpCode(200)
  emailVerify(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ challengeId: uuid, code: z.string().regex(/^[0-9]{6}$/) }), body);
    return this.recovery.emailVerify(auth.accountId, b.challengeId, b.code);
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

  /** Étape 0.12 : clé publique de signature de cet appareil (QR signés). */
  @AllowDrain()
  @Post('device/key')
  @HttpCode(200)
  deviceKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ publicKey: z.string().min(40).max(400) }), body);
    return this.clubs.registerDeviceKey(auth, b.publicKey);
  }

  @Post('device/pin')
  @HttpCode(200)
  setPin(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ pin: z.string() }), body);
    return this.identity.setPin(auth, b.pin);
  }
}

@Controller('club')
@UseGuards(MaintenanceGuard)
export class ClubController {
  readonly clubs: ClubService;
  readonly identity: IdentityService;
  readonly recovery: RecoveryService;
  constructor(
    @Inject(ClubService) clubs: ClubService,
    @Inject(IdentityService) identity: IdentityService,
    @Inject(RecoveryService) recovery: RecoveryService,
  ) {
    this.clubs = clubs;
    this.identity = identity;
    this.recovery = recovery;
  }

  /**
   * D38 : procédure assistée. Le responsable vérifie l'identité de la personne en face de lui, puis lui remet
   * un lien à usage unique ; son nom et son motif sont journalisés. Mêmes droits que pour inviter ce rôle.
   */
  @Post('members/:memberId/recovery')
  @HttpCode(201)
  async assistedRecovery(
    @Auth() auth: AuthContext,
    @Param('memberId') memberId: string,
    @Body() body: unknown,
  ) {
    if (!uuid.safeParse(memberId).success) throw notFound();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }), body);
    const ctx = await this.clubs.context(auth);
    const target = await this.clubs.memberAccount(ctx, memberId);
    if (target.role === 'owner' || target.role === 'partner')
      throw forbidden(
        'RIGHT_DENIED',
        "Le compte du patron ou d'un associé se récupère par SMS, par e-mail ou auprès du support NOCTIS",
      );
    await this.clubs.assertCanInvite(ctx, target.role);
    return this.recovery.assisted({
      clubId: ctx.clubId,
      actorAccountId: auth.accountId,
      actorMemberId: ctx.memberId,
      targetAccountId: target.accountId,
      targetMemberId: memberId,
      reason: b.reason,
    });
  }

  @Get()
  async info(@Auth() auth: AuthContext) {
    return this.clubs.info(await this.clubs.context(auth));
  }

  /** Équipe : liste paginée côté serveur (recherche, filtres, tri). */
  @Get('team')
  async team(@Auth() auth: AuthContext, @Query() query: Record<string, string>) {
    const ctx = await this.clubs.context(auth);
    return listTeam(this.clubs.pool, ctx.clubId, ctx.memberId, this.now(), query);
  }

  @Get('team/:memberId')
  async teamMember(@Auth() auth: AuthContext, @Param('memberId') memberId: string) {
    if (!uuid.safeParse(memberId).success) throw notFound();
    const ctx = await this.clubs.context(auth);
    return teamCard(this.clubs.pool, ctx.clubId, ctx.memberId, this.now(), memberId);
  }

  /** Renvoyer une invitation : l'ancienne est révoquée, une nouvelle part avec le même rôle et le même numéro. */
  @Post('invitations/:invitationId/resend')
  @HttpCode(201)
  async resend(@Auth() auth: AuthContext, @Param('invitationId') invitationId: string) {
    if (!uuid.safeParse(invitationId).success) throw notFound();
    const ctx = await this.clubs.context(auth);
    const inv = await pendingInvitation(this.clubs.pool, ctx.clubId, invitationId, this.now());
    await this.clubs.assertCanInvite(ctx, inv.role);
    await revokeInvitation(this.clubs.pool, ctx.clubId, invitationId, this.now());
    return this.identity.createInvitation(ctx.clubId, auth.accountId, {
      role: inv.role,
      displayName: inv.display_name ?? 'Employé',
      phone: inv.invitee_phone ?? undefined,
      ...(inv.reactivate_member_id
        ? { reactivateMemberId: inv.reactivate_member_id, reason: inv.reason ?? 'Renvoi' }
        : {}),
    });
  }

  /**
   * D53 : réactiver une fiche désactivée, par une nouvelle invitation personnelle qui devra être acceptée.
   * Rôle choisi explicitement, motif obligatoire, une seule invitation vivante par fiche ; un nouveau numéro
   * (téléphone changé) n'est accepté que du patron ou d'un associé. Tracé dans le journal du club.
   */
  @Post('members/:memberId/reinvite')
  @HttpCode(201)
  async reinvite(
    @Auth() auth: AuthContext,
    @Param('memberId') memberId: string,
    @Body() body: unknown,
  ) {
    if (!uuid.safeParse(memberId).success) throw notFound();
    const b = parse(
      z.object({
        role: z.enum(['partner', 'head_manager', 'manager', 'waiter']),
        reason: z.string().trim().min(3).max(500),
        phone: phone.optional(),
      }),
      body,
    );
    const ctx = await this.clubs.context(auth);
    const m = await leftMember(this.clubs.pool, ctx.clubId, memberId);
    if (m.status !== 'left') throw new ApiError(409, 'ALREADY_DONE', 'Ce membre est déjà actif');
    await this.clubs.assertCanInvite(ctx, b.role);
    const newPhone = b.phone && b.phone !== m.phone ? b.phone : undefined;
    if (newPhone) {
      const role = await this.clubs.roleOf(ctx);
      if (role !== 'owner' && role !== 'partner')
        throw forbidden('RIGHT_DENIED', 'Seul le patron rattache une fiche à un nouveau numéro');
      const taken = await phoneInClub(this.clubs.pool, ctx.clubId, newPhone, this.now());
      if (taken.member)
        throw new ApiError(409, 'ALREADY_MEMBER', 'Ce numéro appartient déjà à une autre fiche');
    }
    await revokeReactivations(this.clubs.pool, ctx.clubId, memberId, this.now());
    const inv = await this.identity.createInvitation(ctx.clubId, auth.accountId, {
      role: b.role,
      displayName: m.display_name,
      phone: newPhone ?? m.phone,
      reactivateMemberId: memberId,
      reason: b.reason,
    });
    await auditClub(
      this.clubs.pool,
      ctx.clubId,
      ctx.memberId,
      'member.reactivation_invited',
      memberId,
      { role: b.role, phoneChanged: Boolean(newPhone), invitation: inv.invitationId },
      b.reason,
    );
    return inv;
  }

  private now(): string {
    return new Date(this.clubs.now()).toISOString();
  }

  @Get('config')
  async config(@Auth() auth: AuthContext) {
    return this.clubs.config(await this.clubs.context(auth));
  }

  /** D66 : bibliothèque centrale proposée à l'établissement (réservée à qui configure le catalogue). */
  @Get('library')
  async library(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    await requireRight(this.clubs.pool, ctx.clubId, ctx.memberId, 'd68.gerer_le_catalogue');
    return clubLibrary(this.clubs.pool, ctx.clubId);
  }

  /** D68 : droits de l'utilisateur sur le catalogue (l'interface masque ; le serveur refait le contrôle). */
  @Get('catalog/rights')
  async catalogRights(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return rightsOf(this.clubs.pool, ctx.clubId, ctx.memberId);
  }

  /** D68 (Pro) : recherche par code-barres ; préremplit seulement, la saisie reste confirmée par un humain. */
  @Get('catalog/barcode/:code')
  async barcode(@Auth() auth: AuthContext, @Param('code') code: string) {
    const ctx = await this.clubs.context(auth);
    await requireRight(this.clubs.pool, ctx.clubId, ctx.memberId, 'd68.rechercher_par_code_barres');
    return barcodeLookup(this.clubs.pool, ctx.clubId, code);
  }

  /** D68 : suggestions de photos (bibliothèque ; sources externes autorisées en Pro). */
  @Get('catalog/photo-suggestions')
  async photoSuggestions(@Auth() auth: AuthContext, @Query('q') q?: string) {
    const ctx = await this.clubs.context(auth);
    const rights = await rightsOf(this.clubs.pool, ctx.clubId, ctx.memberId);
    if (!rights.catalog && !rights.proposePhoto)
      throw forbidden('RIGHT_DENIED', 'Gestion du catalogue requise');
    return photoSuggestions(this.clubs.pool, typeof q === 'string' ? q : '', rights.externalPhotos);
  }

  /** D68 (Pro) : image d'une source autorisée, relayée (liste blanche), à recompresser sur l'appareil. */
  @Get('catalog/external-image')
  async externalImage(
    @Auth() auth: AuthContext,
    @Query('u') u: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = await this.clubs.context(auth);
    await requireRight(
      this.clubs.pool,
      ctx.clubId,
      ctx.memberId,
      'd68.suggestions_de_photos_externes',
    );
    const img = await externalImage(this.clubs.pool, typeof u === 'string' ? u : '');
    void reply.header('Content-Type', img.type);
    return img.bytes;
  }

  /** D68 : propositions de l'établissement au catalogue central, et leur sort. */
  @Get('catalog/proposals')
  async proposals(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    await requireRight(
      this.clubs.pool,
      ctx.clubId,
      ctx.memberId,
      'd68.proposer_au_catalogue_central',
    );
    return clubProposals(this.clubs.pool, ctx.clubId);
  }

  /** D66 : illustration par défaut (bibliothèque) ; immuable, mise en cache hors ligne par l'appareil. */
  @Get('library/images/:id')
  async libraryImage(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.clubs.context(auth);
    return image(reply, await libraryImage(this.clubs.pool, id));
  }

  /** D66 : photo propre à l'établissement, lue sous son isolation ; immuable (nouvel identifiant à chaque photo). */
  @Get('photos/:id')
  async photo(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ctx = await this.clubs.context(auth);
    return image(reply, await clubPhoto(this.clubs.pool, ctx.clubId, id));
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

  /** Lot 1 : vue de service de la soirée en cours (téléphone, comptoir, supervision). */
  @Get('service')
  async service(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return serviceSnapshot(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString());
  }

  /**
   * Lot 1 : réveil des appareils. Attente longue (25 s au plus) jusqu'à ce que le tampon de version du club
   * change ; l'appareil relit alors la vue de service. Sans réponse, la synchronisation régulière prend le relais.
   */
  /** Planche 10 : clôture provisoire (dernière soirée non verrouillée, même après la fin du service). */
  @Get('closing')
  async closing(@Auth() auth: AuthContext, @Query('nightId') nightId?: string) {
    const id = nightId === undefined ? undefined : uuid.safeParse(nightId);
    if (id && !id.success) throw notFound();
    const ctx = await this.clubs.context(auth);
    return closingView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString(), id?.data);
  }

  /** Lot 3 · 3.2 : livraisons (bons de réception) et registre des dommages. */
  @Get('stock/receiving')
  async receiving(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return receivingView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString());
  }

  /** D101 : répertoire des fournisseurs (recherche, filtre, pagination), factures ouvertes et dette. */
  @Get('suppliers')
  async suppliers(
    @Auth() auth: AuthContext,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    const f = parse(
      z.object({
        q: z.string().trim().max(80).optional(),
        status: z.enum(['active', 'inactive', 'all']).optional(),
        page: z.coerce.number().int().min(1).max(10_000).optional(),
        size: z.coerce.number().int().min(5).max(100).optional(),
      }),
      { q, status, page, size },
    );
    const ctx = await this.clubs.context(auth);
    return suppliersView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString(), f);
  }

  /** D101 : fiche fournisseur et historique (livraisons, factures, paiements). */
  @Get('suppliers/:id')
  async supplier(@Auth() auth: AuthContext, @Param('id') id: string) {
    const sid = uuid.safeParse(id);
    if (!sid.success) throw notFound();
    const ctx = await this.clubs.context(auth);
    return supplierDetail(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString(), sid.data);
  }

  /** D101 : contenu d'un justificatif déclaré (base64), synchronisé indépendamment des mouvements. */
  @Post('attachments/:id')
  async attachmentStore(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const aid = uuid.safeParse(id);
    if (!aid.success) throw notFound();
    const b = parse(z.object({ data: z.base64().max(1_013_400) }), body);
    const ctx = await this.clubs.context(auth);
    return storeAttachment(this.clubs.pool, ctx, aid.data, Buffer.from(b.data, 'base64'));
  }

  @Get('attachments/:id')
  async attachment(@Auth() auth: AuthContext, @Param('id') id: string) {
    const aid = uuid.safeParse(id);
    if (!aid.success) throw notFound();
    const ctx = await this.clubs.context(auth);
    const a = await readAttachment(
      this.clubs.pool,
      ctx,
      new Date(this.clubs.now()).toISOString(),
      aid.data,
    );
    return { mime: a.mime, data: a.data.toString('base64') };
  }

  /** D99 : reprise du stock des emplacements dont je suis responsable (plan de contrôle calculé par le serveur). */
  @Get('stock/takeover')
  async takeover(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return takeoverView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString());
  }

  /** 3.4 (S21) : bouteilles entamées de mes emplacements (contenu théorique, dernière mesure). */
  @Get('stock/bottles')
  async bottles(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return bottlesView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString());
  }

  /** D100 : règles de gestion (définitions, valeurs par portée, historique). */
  @Get('rules')
  async rules(@Auth() auth: AuthContext) {
    const ctx = await this.clubs.context(auth);
    return rulesView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString());
  }

  /** D82 : soirées nécessitant une intervention (paginées). */
  @Get('interventions')
  async interventions(
    @Auth() auth: AuthContext,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    const p = Math.max(1, Math.min(10_000, Number.parseInt(page ?? '1', 10) || 1));
    const s = Math.max(1, Math.min(100, Number.parseInt(size ?? '20', 10) || 20));
    const ctx = await this.clubs.context(auth);
    return interventionsView(this.clubs.pool, ctx, new Date(this.clubs.now()).toISOString(), p, s);
  }

  /** S67 (Lot 2) : contributions individuelles de la soirée (dernière, ou ?nightId=). */
  @Get('contributions')
  async contributions(@Auth() auth: AuthContext, @Query('nightId') nightId?: string) {
    const id = nightId === undefined ? undefined : uuid.safeParse(nightId);
    if (id && !id.success) throw notFound();
    const ctx = await this.clubs.context(auth);
    return contributionsView(
      this.clubs.pool,
      ctx,
      new Date(this.clubs.now()).toISOString(),
      id?.data,
    );
  }

  @Get('service/wait')
  async serviceWait(@Auth() auth: AuthContext, @Query('stamp') stamp?: string) {
    const ctx = await this.clubs.context(auth);
    const known =
      typeof stamp === 'string' && /^[0-9]{1,18}\.[0-9]{1,18}$/.test(stamp) ? stamp : '';
    const deadline = Date.now() + 25_000;
    for (;;) {
      const cur = await serviceStamp(this.clubs.pool, ctx.clubId);
      if (cur !== known || Date.now() > deadline) return { stamp: cur, changed: cur !== known };
      await nextWake(ctx.clubId, 700);
    }
  }

  @Get('position')
  async position(@Auth() auth: AuthContext, @Query('nightId') nightId?: string) {
    const ctx = await this.clubs.context(auth);
    if (nightId !== undefined && !uuid.safeParse(nightId).success) throw notFound();
    return this.clubs.position(ctx, nightId);
  }

  /**
   * Étape 0.12 : envoi des saisies signées et flux de changements. Ouverte aussi en mode « envoi seulement »
   * (appareil révoqué, membre retiré) : les saisies en attente sont reçues puis examinées, jamais perdues.
   */
  @AllowDrain()
  @Post('sync')
  @HttpCode(200)
  async sync(@Auth() auth: AuthContext, @Body() body: unknown) {
    const b = parse(
      z.object({
        operations: z.array(z.object({ env: z.unknown(), sig: z.string().max(200) })).max(100),
        cursor: z.string().max(20).nullable().default(null),
      }),
      body,
    );
    const ctx = await this.clubs.context(auth, { allowLeft: true });
    return this.clubs.sync(
      auth,
      ctx,
      b.operations.map((o) => ({ env: o.env, sig: o.sig })),
      b.cursor,
    );
  }

  @Get('device-keys')
  async deviceKeys(@Auth() auth: AuthContext) {
    return { keys: await this.clubs.deviceKeys(await this.clubs.context(auth)) };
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
    if (b.phone) {
      const found = await phoneInClub(this.clubs.pool, ctx.clubId, b.phone, this.now());
      if (found.member?.status === 'left')
        throw new ApiError(
          409,
          'FORMER_MEMBER',
          'Cette personne a déjà une fiche désactivée dans l’établissement : réactivez-la plutôt',
          { memberId: found.member.id, name: found.member.display_name, role: found.member.role },
        );
      if (found.member)
        throw new ApiError(409, 'ALREADY_MEMBER', 'Ce numéro appartient déjà à un membre actif', {
          memberId: found.member.id,
        });
      if (found.invitationId)
        throw new ApiError(
          409,
          'INVITATION_PENDING',
          'Une invitation est déjà en attente pour ce numéro : renvoyez-la plutôt',
          { invitationId: found.invitationId },
        );
    }
    return this.identity.createInvitation(ctx.clubId, auth.accountId, b);
  }
}

/** Équipe NOCTIS (D19) : comptes nominatifs, 2FA obligatoire, aucun accès aux données métier des clubs. */
@Controller('platform')
export class PlatformController {
  readonly pool: pg.Pool;
  readonly messaging: Messaging;
  readonly identity: IdentityService;
  readonly maintenance: MaintenanceService;
  constructor(
    @Inject(PG_POOL) pool: pg.Pool,
    @Inject(Messaging) messaging: Messaging,
    @Inject(IdentityService) identity: IdentityService,
    @Inject(MaintenanceService) maintenance: MaintenanceService,
  ) {
    this.pool = pool;
    this.messaging = messaging;
    this.identity = identity;
    this.maintenance = maintenance;
  }

  /** D66 : bibliothèque centrale de produits (lecture : équipe ; écriture : Super Admin). */
  @Get('catalog')
  async catalogList(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    return { items: await listLibrary(this.pool, false) };
  }

  /** D70 : catégories officielles du catalogue central (ordre, ajout, mise en sommeil). */
  @Get('catalog/categories')
  async categories(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    return {
      categories: await listCategories(this.pool),
      subcategories: await listSubcategories(this.pool),
    };
  }

  @Post('catalog/categories')
  @HttpCode(200)
  async categorySave(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return saveCategory(this.pool, auth.accountId, body);
  }

  /** D73 : sous-catégories facultatives (création, renommage, ordre, mise en sommeil). */
  @Post('catalog/subcategories')
  @HttpCode(200)
  async subcategorySave(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return saveSubcategory(this.pool, auth.accountId, body);
  }

  /** D71 : configuration par pays, versionnée ; la Guinée reste le seul pays ouvert. */
  @Get('markets')
  async markets(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    return { markets: await listMarkets(this.pool, auth.accountId) };
  }

  @Post('markets/:country/versions')
  @HttpCode(200)
  async marketVersion(
    @Auth() auth: AuthContext,
    @Param('country') country: string,
    @Body() body: unknown,
  ) {
    await this.staff(auth, ['owner']);
    if (!/^[A-Z]{2}$/.test(country)) throw new ApiError(404, 'NOT_FOUND', 'Pays inconnu');
    return publishMarketVersion(this.pool, auth.accountId, country, body);
  }

  /** D68 : import en masse (CSV ou Excel converti sur l'appareil) ; prévisualisation puis application. */
  @Post('catalog/import')
  @HttpCode(200)
  async catalogImport(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return importLibrary(this.pool, auth.accountId, body);
  }

  @Post('catalog')
  @HttpCode(200)
  async catalogSave(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return saveLibraryItem(this.pool, auth.accountId, body);
  }

  @Post('catalog/images')
  @HttpCode(201)
  async catalogImage(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return uploadLibraryImage(this.pool, auth.accountId, body);
  }

  /** D68 : sources externes autorisées (désactivées par défaut ; licence et hôtes d'images déclarés). */
  @Get('catalog/sources')
  async sources(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    return { sources: await listSources(this.pool) };
  }

  @Post('catalog/sources')
  @HttpCode(200)
  async sourceSave(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return saveSource(this.pool, auth.accountId, body);
  }

  /** D68 : modération des propositions des établissements. */
  @Get('catalog/proposals')
  async proposalList(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    return listProposals(this.pool);
  }

  @Get('catalog/proposals/:id/image')
  async proposalImage(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.staff(auth, ['owner', 'support']);
    return image(reply, await proposalImage(this.pool, id));
  }

  @Post('catalog/proposals/:id/decide')
  @HttpCode(200)
  async proposalDecide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    return decideProposal(this.pool, auth.accountId, id, body);
  }

  @Get('catalog/images/:id')
  async catalogImageRead(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.staff(auth, ['owner', 'support']);
    return image(reply, await libraryImage(this.pool, id));
  }

  /** D64 : fenêtres de maintenance (en cours, à venir, puis les 20 dernières), avec leur clôture. */
  @Get('maintenance')
  async maintenanceList(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner', 'support']);
    const r = await this.pool.query<{
      id: string;
      reason: string;
      message: string;
      starts_at: Date;
      ends_at: Date;
      created_at: Date;
      ended_at: Date | null;
      end_reason: string | null;
    }>(
      `SELECT m.id, m.reason, m.message, m.starts_at, m.ends_at, m.created_at, e.ended_at, e.reason AS end_reason
         FROM platform.maintenance m LEFT JOIN platform.maintenance_end e ON e.maintenance_id = m.id
        ORDER BY m.starts_at DESC LIMIT 20`,
    );
    return {
      rows: r.rows.map((x) => ({
        id: x.id,
        reason: x.reason,
        message: x.message,
        startsAt: x.starts_at.toISOString(),
        endsAt: x.ends_at.toISOString(),
        createdAt: x.created_at.toISOString(),
        endedAt: x.ended_at?.toISOString() ?? null,
        endReason: x.end_reason,
      })),
    };
  }

  /** D64 : programmer une maintenance (motif interne, message affiché, début, fin prévue), journalisée. */
  @Post('maintenance')
  @HttpCode(201)
  async maintenanceCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    const b = parse(
      z.object({
        reason: z.string().trim().min(3).max(500),
        message: z.string().trim().min(3).max(280),
        startsAt: z.iso.datetime({ offset: true }),
        endsAt: z.iso.datetime({ offset: true }),
      }),
      body,
    );
    const start = Date.parse(b.startsAt);
    const end = Date.parse(b.endsAt);
    if (end <= start || end <= Date.now())
      throw new ApiError(400, 'VALIDATION', 'La fin prévue doit suivre le début et être future');
    if (end - start > 48 * 3_600_000)
      throw new ApiError(400, 'VALIDATION', 'Une maintenance dure au plus 48 h');
    const overlap = await this.pool.query(
      `SELECT 1 FROM platform.maintenance m
        WHERE m.starts_at < $2 AND m.ends_at > $1
          AND NOT EXISTS (SELECT 1 FROM platform.maintenance_end e WHERE e.maintenance_id = m.id)`,
      [b.startsAt, b.endsAt],
    );
    if (overlap.rowCount)
      throw new ApiError(409, 'MAINTENANCE_OVERLAP', 'Une maintenance couvre déjà cette période');
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO platform.maintenance (reason, message, starts_at, ends_at, author_account_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [b.reason, b.message, b.startsAt, b.endsAt, auth.accountId],
    );
    const id = r.rows[0]?.id ?? '';
    await this.pool.query(
      `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, after, reason)
       VALUES ($1, 'maintenance.schedule', 'maintenance', $2, $3, $4)`,
      [
        auth.accountId,
        id,
        { message: b.message, startsAt: b.startsAt, endsAt: b.endsAt },
        b.reason,
      ],
    );
    this.maintenance.invalidate();
    return { id, startsAt: b.startsAt, endsAt: b.endsAt };
  }

  /** D64 : clore une maintenance (annulée ou terminée plus tôt), avec motif ; la fenêtre reste dans l'historique. */
  @Post('maintenance/:id/end')
  @HttpCode(200)
  async maintenanceEnd(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    if (!uuid.safeParse(id).success) throw notFound();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }), body);
    const r = await this.pool.query(
      `INSERT INTO platform.maintenance_end (maintenance_id, author_account_id, reason)
       SELECT id, $2, $3 FROM platform.maintenance WHERE id = $1 AND ends_at > now()
       ON CONFLICT (maintenance_id) DO NOTHING`,
      [id, auth.accountId, b.reason],
    );
    if (!r.rowCount) throw new ApiError(409, 'MAINTENANCE_CLOSED', 'Maintenance déjà terminée');
    await this.pool.query(
      `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, reason)
       VALUES ($1, 'maintenance.end', 'maintenance', $2, $3)`,
      [auth.accountId, id, b.reason],
    );
    this.maintenance.invalidate();
    return { id, ended: true };
  }

  /**
   * Étape 1.7 (S80) : le Super Admin crée l'établissement (régime d'entrée, formule) et invite son patron.
   * Aucune donnée métier n'est lue : le club naît vide, « en préparation ».
   */
  @Post('clubs')
  @HttpCode(201)
  async createClub(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    const b = parse(
      z.object({
        name: z.string().trim().min(1).max(120),
        entryRegime: z.enum(['free', 'paid']),
        plan: z.enum(['standard', 'pro']),
        ownerName: z.string().trim().min(1).max(120),
        ownerPhone: phone.optional(),
        reason: z.string().trim().min(3).max(500),
      }),
      body,
    );
    const r = await this.pool.query<{ id: string }>(
      'SELECT platform.create_club($1, $2, $3, $4, $5) AS id',
      [auth.accountId, b.name, b.entryRegime, b.plan, b.reason],
    );
    const clubId = r.rows[0]?.id ?? '';
    const invitation = await this.identity.createInvitation(clubId, auth.accountId, {
      role: 'owner',
      displayName: b.ownerName,
      phone: b.ownerPhone,
    });
    return { clubId, name: b.name, plan: b.plan, invitation };
  }

  /** D38 : fournisseur en vigueur par canal, et fournisseurs utilisables sur ce serveur. */
  @Get('messaging')
  async getMessaging(@Auth() auth: AuthContext) {
    await this.staff(auth, ['owner']);
    return {
      sms: {
        current: await this.messaging.current('sms'),
        available: this.messaging.available('sms'),
      },
      email: {
        current: await this.messaging.current('email'),
        available: this.messaging.available('email'),
      },
    };
  }

  /** D38 : changer de fournisseur (nouvelle version, jamais modifiée ; motif obligatoire). */
  @Post('messaging')
  @HttpCode(200)
  async setMessaging(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.staff(auth, ['owner']);
    const b = parse(
      z.object({
        channel: z.enum(['sms', 'email']),
        provider: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
        settings: z
          .record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()]))
          .default({}),
        reason: z.string().trim().min(3).max(500),
      }),
      body,
    );
    if (!KNOWN_PROVIDERS[b.channel].includes(b.provider))
      throw new ApiError(400, 'VALIDATION', 'Fournisseur inconnu pour ce canal');
    if (!this.messaging.available(b.channel).includes(b.provider))
      throw new ApiError(
        409,
        'PROVIDER_NOT_CONFIGURED',
        "Ce fournisseur n'est pas configuré sur le serveur (identifiants absents)",
      );
    const r = await this.pool.query<{ version: number }>(
      `INSERT INTO platform.messaging_setting (channel, provider, settings, author_account_id, reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING version`,
      [b.channel, b.provider, b.settings, auth.accountId, b.reason],
    );
    const version = r.rows[0]?.version ?? 0;
    await this.pool.query(
      `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, after, reason)
       VALUES ($1, 'messaging.publish', 'messaging_setting', $2, $3, $4)`,
      [auth.accountId, String(version), { channel: b.channel, provider: b.provider }, b.reason],
    );
    return { version, channel: b.channel, provider: b.provider };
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

  /** Établissements (Super Admin, facturation) : liste paginée côté serveur, sans donnée métier (D19). */
  @Get('clubs')
  async clubs(@Auth() auth: AuthContext, @Query() query: Record<string, string>) {
    await this.staff(auth, ['owner', 'billing']);
    const q = parse(
      z.object({
        q: z.string().trim().max(80).optional(),
        status: z.enum(['setup', 'active', 'dormant', 'suspended', 'archived']).optional(),
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        size: z.coerce
          .number()
          .int()
          .refine((n) => n === 10 || n === 20 || n === 50)
          .default(20),
      }),
      query,
    );
    const r = await this.pool.query<{
      id: string;
      name: string;
      status: string;
      entry_regime: string;
      plan: string;
      phase: string;
      phase_ends_at: Date | null;
      created_at: Date;
      is_demo: boolean;
      total: string;
    }>('SELECT * FROM platform.list_clubs($1, $2, $3, $4, $5)', [
      auth.accountId,
      q.q ? q.q.replace(/[\\%_]/g, (x) => `\\${x}`) : null,
      q.status ?? null,
      q.size,
      (q.page - 1) * q.size,
    ]);
    return {
      total: Number(r.rows[0]?.total ?? 0),
      page: q.page,
      size: q.size,
      rows: r.rows.map((x) => ({
        id: x.id,
        name: x.name,
        status: x.status,
        entryRegime: x.entry_regime,
        plan: x.plan,
        phase: x.phase,
        phaseEndsAt: x.phase_ends_at?.toISOString() ?? null,
        createdAt: x.created_at.toISOString(),
        demo: x.is_demo,
      })),
    };
  }

  /**
   * D52 : phase et échéance de l'abonnement propres à chaque établissement, réglées par le Super Admin.
   * Une soirée déjà ouverte n'est jamais interrompue (D22) ; l'historique est tenu par la base.
   */
  @Post('clubs/:clubId/subscription/phase')
  @HttpCode(200)
  async subscriptionPhase(
    @Auth() auth: AuthContext,
    @Param('clubId') clubId: string,
    @Body() body: unknown,
  ) {
    await this.staff(auth, ['owner', 'billing']);
    if (!uuid.safeParse(clubId).success) throw notFound();
    const b = parse(
      z.object({
        phase: z.enum(['trial', 'active', 'grace', 'read_only', 'archived']),
        endsAt: z.iso.datetime({ offset: true }).nullable(),
        reason: z.string().trim().min(3).max(500),
      }),
      body,
    );
    if (b.endsAt && new Date(b.endsAt).getTime() <= Date.now())
      throw new ApiError(400, 'VALIDATION', 'L’échéance doit être future');
    return withClub(this.pool, clubId, async (c) => {
      await c.query("SELECT set_config('app.account_id', $1, true)", [auth.accountId]);
      const before = await c.query<{ phase: string; phase_ends_at: Date | null }>(
        'SELECT phase, phase_ends_at FROM platform.subscription WHERE club_id = $1 FOR UPDATE',
        [clubId],
      );
      const from = before.rows[0];
      if (!from) throw notFound();
      await c.query(
        'UPDATE platform.subscription SET phase = $2, phase_ends_at = $3, phase_started_at = CASE WHEN phase = $2 THEN phase_started_at ELSE now() END WHERE club_id = $1',
        [clubId, b.phase, b.endsAt],
      );
      await c.query(
        `INSERT INTO platform.platform_audit (actor_account_id, action, target_type, target_id, club_id, before, after, reason)
         VALUES ($1, 'subscription.phase', 'club', $2, $3, $4, $5, $6)`,
        [
          auth.accountId,
          clubId,
          clubId,
          { phase: from.phase, endsAt: from.phase_ends_at?.toISOString() ?? null },
          { phase: b.phase, endsAt: b.endsAt },
          b.reason,
        ],
      );
      return { clubId, phase: b.phase, endsAt: b.endsAt, previous: from.phase };
    });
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
