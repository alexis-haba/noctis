import { adminUrl, appUrl, buildFixtures, createPool, Device, newId } from '@noctis/db';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { createApp } from '../src/app.ts';
import { hashSecret } from '../src/crypto.ts';
import { Logger } from '../src/logger.ts';

export const fx = buildFixtures();

/** Mots de passe de test générés à l'exécution (jamais écrits dans le dépôt) ; même libellé → même valeur. */
const generated = new Map<string, string>();
export function pw(label: string): string {
  let v = generated.get(label);
  if (!v) {
    v = `${label}-${randomBytes(9).toString('hex')}`;
    generated.set(label, v);
  }
  return v;
}
export { Device, newId };
const DB = 'noctis_api_test';

export interface TestApp {
  app: NestFastifyApplication;
  pool: pg.Pool;
  admin: pg.Pool;
  logs: string[];
  clock: { offsetMs: number };
  close: () => Promise<void>;
}

export async function startApp(): Promise<TestApp> {
  const pool = createPool(appUrl('test', DB), 10);
  const admin = createPool(adminUrl('test', DB), 2);
  const logs: string[] = [];
  const clock = { offsetMs: 0 };
  const app = await createApp({
    pool,
    logger: new Logger((l) => logs.push(l)),
    now: () => Date.now() + clock.offsetMs,
  });
  return {
    app,
    pool,
    admin,
    logs,
    clock,
    close: async () => {
      await app.close();
      await Promise.all([pool.end(), admin.end()]);
    },
  };
}

export interface Res {
  status: number;
  body: Record<string, unknown> & { error?: { code: string; message: string } };
}

export async function call(
  t: TestApp,
  method: 'GET' | 'POST',
  url: string,
  opts: { token?: string; body?: unknown; ip?: string } = {},
): Promise<Res> {
  const r = await t.app.inject({
    method,
    url,
    remoteAddress: opts.ip ?? '127.0.0.1',
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    ...(opts.body !== undefined ? { payload: opts.body as Record<string, unknown> } : {}),
  });
  return { status: r.statusCode, body: r.body ? (JSON.parse(r.body) as Res['body']) : {} };
}

/** Donne un mot de passe à un compte du seed (les comptes fictifs n'en ont pas). */
export async function setPassword(t: TestApp, accountId: string, password: string): Promise<void> {
  await t.admin.query('UPDATE platform.account SET password_hash = $2 WHERE id = $1', [
    accountId,
    await hashSecret(password),
  ]);
}

export const person = (clubKey: keyof typeof fx.clubs, memberId: string) => {
  const m = fx.clubs[clubKey].members.find((x) => x.id === memberId);
  if (!m) throw new Error('membre');
  return m.person;
};

export interface Session {
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  accountId: string;
  replacedOtherDevice?: boolean;
}

export async function login(
  t: TestApp,
  p: { phone: string; accountId: string },
  password: string,
  deviceId = newId(),
  ip?: string,
): Promise<Session> {
  const r = await call(t, 'POST', '/auth/login', {
    body: { phone: p.phone, password, deviceId },
    ...(ip ? { ip } : {}),
  });
  if (r.status !== 200) throw new Error(`login ${String(r.status)} ${JSON.stringify(r.body)}`);
  return {
    accessToken: String(r.body['accessToken']),
    refreshToken: String(r.body['refreshToken']),
    deviceId,
    accountId: p.accountId,
    replacedOtherDevice: r.body['replacedOtherDevice'] === true,
  };
}

/** Connexion + choix du club, prêt pour les routes /club. */
export async function loginToClub(
  t: TestApp,
  clubKey: keyof typeof fx.clubs,
  memberId: string,
  password = pw('mot-de-passe-de-test'),
  deviceId = newId(),
): Promise<Session & { memberId: string; clubId: string }> {
  const p = person(clubKey, memberId);
  await setPassword(t, p.accountId, password);
  const s = await login(t, p, password, deviceId);
  const r = await call(t, 'POST', '/session/club', {
    token: s.accessToken,
    body: { clubId: fx.clubs[clubKey].id },
  });
  if (r.status !== 200) throw new Error(`club ${String(r.status)} ${JSON.stringify(r.body)}`);
  return { ...s, memberId, clubId: fx.clubs[clubKey].id };
}
