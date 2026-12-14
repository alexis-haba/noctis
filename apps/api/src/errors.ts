// Format d'erreur unique : { error: { code, message, requestId } }. Jamais de détail interne ni de donnée personnelle.
import { Catch, type ArgumentsHost, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Logger } from './logger.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown> | undefined;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** 404 identique pour « n'existe pas » et « appartient à un autre établissement » (pas de fuite d'existence). */
export const notFound = () => new ApiError(404, 'NOT_FOUND', 'Introuvable');
export const unauthorized = (code = 'UNAUTHENTICATED', message = 'Authentification requise') =>
  new ApiError(401, code, message);
export const forbidden = (code: string, message: string) => new ApiError(403, code, message);

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    const path = r.error.issues[0]?.path.join('.') ?? '';
    throw new ApiError(400, 'VALIDATION', `Requête invalide${path ? ` (${path})` : ''}`);
  }
  return r.data;
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  readonly logger: Logger;
  constructor(logger: Logger) {
    this.logger = logger;
  }
  catch(e: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    let status = 500;
    let code = 'INTERNAL';
    let message = 'Erreur interne';
    let extra: Record<string, unknown> | undefined;
    if (e instanceof ApiError) {
      ({ status, code, message, extra } = e);
    } else if (e instanceof HttpException) {
      status = e.getStatus();
      code =
        status === 404 ? 'NOT_FOUND' : status === 400 ? 'VALIDATION' : 'HTTP_' + String(status);
      message = status === 404 ? 'Introuvable' : 'Requête refusée';
    } else {
      const err = e as { name?: string; code?: string };
      // Pas de message brut : une erreur PostgreSQL peut citer des valeurs.
      this.logger.error('erreur non gérée', {
        requestId: req.id,
        name: err.name ?? 'Error',
        pgCode: err.code ?? null,
      });
    }
    void reply
      .status(status)
      .send({ error: { code, message, requestId: req.id, ...(extra ?? {}) } });
  }
}
