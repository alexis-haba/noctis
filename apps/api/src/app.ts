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
import {
  AuthController,
  ClubController,
  HealthController,
  PG_POOL,
  PlatformController,
} from './controllers.ts';
import { ErrorFilter } from './errors.ts';
import { IdentityService } from './identity.ts';
import { MaintenanceGuard, MaintenanceService } from './maintenance.ts';
import { Logger, NestLogBridge } from './logger.ts';
import {
  Messaging,
  OrangeSmsProvider,
  SimulatedProvider,
  type OrangeSmsConfig,
  type OutgoingMessage,
  type ProviderFactory,
} from './messaging.ts';
import { RecoveryService } from './recovery.ts';

export interface AppOptions {
  pool: pg.Pool;
  logger?: Logger;
  /** Horloge injectable (tests d'expiration). */
  now?: () => number;
  /** Certificat local (HTTPS de développement, D30). */
  https?: { key: Buffer; cert: Buffer };
  /** D38 : destination des messages du fournisseur simulé (fichier local en développement, mémoire en test). */
  messageSink?: (m: OutgoingMessage & { at: string; id: string }) => void;
  /** D38 : fournisseur simulé autorisé (jamais en production). Par défaut : hors production. */
  allowSimulatedMessaging?: boolean;
  /** D38 : identifiants Orange SMS (environnement du serveur) ; absent → fournisseur indisponible. */
  orangeSms?: OrangeSmsConfig;
  /** D40 : adresses des relais de confiance (en-tête X-Forwarded-For) ; aucun par défaut. */
  trustProxy?: string[];
}

export async function createApp(o: AppOptions): Promise<NestFastifyApplication> {
  const logger = o.logger ?? new Logger();
  const now = o.now ?? Date.now;
  const identity = new IdentityService(o.pool, logger, now);
  const clubs = new ClubService(o.pool, now);
  const sink = o.messageSink ?? (() => undefined);
  const simulated: ProviderFactory = (channel) => new SimulatedProvider(channel, sink);
  const orange = o.orangeSms;
  const factories: Partial<Record<string, ProviderFactory>> = {
    simulated,
    ...(orange ? { orange_sms: () => new OrangeSmsProvider(orange) } : {}),
  };
  const messaging = new Messaging(
    o.pool,
    {
      factories,
      allowSimulated: o.allowSimulatedMessaging ?? process.env['NODE_ENV'] !== 'production',
    },
    now,
  );
  const recovery = new RecoveryService(o.pool, messaging, logger, now);
  const maintenance = new MaintenanceService(o.pool, now);

  @Module({
    controllers: [HealthController, AuthController, ClubController, PlatformController],
    providers: [
      { provide: PG_POOL, useValue: o.pool },
      { provide: IdentityService, useValue: identity },
      { provide: ClubService, useValue: clubs },
      { provide: Messaging, useValue: messaging },
      { provide: RecoveryService, useValue: recovery },
      { provide: MaintenanceService, useValue: maintenance },
      MaintenanceGuard,
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_FILTER, useValue: new ErrorFilter(logger) },
    ],
  })
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- module NestJS : la classe ne porte que son décorateur
  class AppModule {}

  const adapter = new FastifyAdapter({
    ...(o.https ? { https: o.https } : {}),
    logger: false,
    // D40 : sans relais déclaré, l'adresse est celle de la connexion ; un client ne peut pas la falsifier.
    trustProxy: o.trustProxy && o.trustProxy.length > 0 ? o.trustProxy : false,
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
    // D66 : seules les images immuables (photos, illustrations) gardent leur cache privé longue durée.
    if (!String(reply.getHeader('Cache-Control') ?? '').includes('immutable'))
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
