// Garde global : toute route exige une session, sauf @Public(). Contexte posé sur la requête.
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { forbidden, unauthorized } from './errors.ts';
import { IdentityService, type AuthContext } from './identity.ts';

export const PUBLIC = 'noctis:public';
export const ALLOW_MFA_SETUP = 'noctis:mfa-setup';
export const ALLOW_DRAIN = 'noctis:drain';
/** Route sans session (connexion, activation, santé). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route accessible à un compte de plateforme dont la 2FA n'est pas encore configurée (D19). */
export const AllowMfaSetup = () => SetMetadata(ALLOW_MFA_SETUP, true);
/** Route accessible à une session révoquée avec son appareil : envoi des opérations en attente (D21). */
export const AllowDrain = () => SetMetadata(ALLOW_DRAIN, true);

type Req = FastifyRequest & { auth?: AuthContext };

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<Req>();
  if (!req.auth) throw unauthorized();
  return req.auth;
});

@Injectable()
export class AuthGuard implements CanActivate {
  readonly reflector: Reflector;
  readonly identity: IdentityService;
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(IdentityService) identity: IdentityService,
  ) {
    this.reflector = reflector;
    this.identity = identity;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<Req>();
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer\s+(\S+)$/i.exec(h) : null;
    if (!m?.[1]) throw unauthorized();
    const auth = await this.identity.authenticate(m[1]);
    if (auth.drainOnly && !this.reflector.getAllAndOverride<boolean>(ALLOW_DRAIN, targets))
      throw unauthorized(
        'SESSION_REVOKED',
        'Appareil révoqué : envoi des saisies en attente seulement',
      );
    if (
      auth.scope === 'mfa_setup' &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_MFA_SETUP, targets)
    )
      throw forbidden('MFA_SETUP_REQUIRED', 'Configurez la double authentification');
    req.auth = auth;
    return true;
  }
}
