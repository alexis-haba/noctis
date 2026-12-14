// Assemblage de l'application NestJS (Fastify). Utilisé par main.ts et par les tests (inject, sans réseau).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type pg from 'pg';
import { AuthGuard } from './auth.guard.ts';
import { ClubService } from './club.service.ts';
import { DEFAULTS, type ApiConfig } from './config.ts';
import {
  AuthController,
  ClubController,
  HealthController,
  PG_POOL,
  PlatformController,
} from './controllers.ts';
import { ErrorFilter } from './errors.ts';
import { IdentityService } from './identity.ts';
import { Logger, NestLogBridge } from './logger.ts';

export interface AppOptions {
  pool: pg.Pool;
  logger?: Logger;
  config?: Partial<Omit<ApiConfig, 'databaseUrl'>>;
  /** Horloge injectable (tests d'expiration). */
  now?: () => number;
  /** Certificat local (HTTPS de développement, D30). */
  https?: { key: Buffer; cert: Buffer };
}

export async function createApp(o: AppOptions): Promise<NestFastifyApplication> {
  const logger = o.logger ?? new Logger();
  const cfg: ApiConfig = { databaseUrl: '', ...DEFAULTS, ...(o.config ?? {}) };
  const now = o.now ?? Date.now;
  const identity = new IdentityService(o.pool, cfg, logger, now);
  const clubs = new ClubService(o.pool, now);

  @Module({
    controllers: [HealthController, AuthController, ClubController, PlatformController],
    providers: [
      { provide: PG_POOL, useValue: o.pool },
      { provide: IdentityService, useValue: identity },
      { provide: ClubService, useValue: clubs },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_FILTER, useValue: new ErrorFilter(logger) },
    ],
  })
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- module NestJS : la classe ne porte que son décorateur
  class AppModule {}

  const adapter = new FastifyAdapter({
    ...(o.https ? { https: o.https } : {}),
    logger: false,
    trustProxy: false,
    bodyLimit: 1_048_576,
    genReqId: () => randomUUID(),
  });
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- options documentées par NestJS sous forme d'objet
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: new NestLogBridge(logger),
  });
  const fastify = app.getHttpAdapter().getInstance();
  // Journal d'accès : route (modèle, sans identifiants ni secrets), statut, durée. Jamais de corps.
  fastify.addHook('onResponse', (req, reply, done) => {
    logger.info('requête', {
      requestId: req.id,
      method: req.method,
      route: req.routeOptions.url ?? 'inconnue',
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
    done();
  });
  fastify.addHook('onSend', (_req, reply, payload, done) => {
    void reply.header('Cache-Control', 'no-store');
    void reply.header('X-Content-Type-Options', 'nosniff');
    done(null, payload);
  });

  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('NOCTIS API')
      .setDescription('Étapes 0.9–0.10 : identité, sessions, appareils, droits effectifs')
      .setVersion('0.10.0')
      .addBearerAuth()
      .build(),
  );
  fastify.get('/openapi.json', (_req, reply) => {
    void reply.send(doc);
  });
  await app.init();
  await fastify.ready();
  return app;
}
