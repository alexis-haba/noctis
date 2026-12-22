// Outils communs aux démonstrations jouées dans l'application réelle (Chromium, API locale, base de
// développement) : appareils, connexion avec PIN, navigation, captures (refusées si un mot de passe de
// démonstration est visible), coupures réseau, lectures de contrôle en base.
import { adminUrl, createPool } from '@noctis/db';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(ROOT, '.local/playwright');
const { chromium, devices } = await import('playwright-core');
export const BASE = 'https://127.0.0.1:5180';
export const T = 25_000;
export const PIN = '582914';

export interface Account {
  accountId: string;
  phone: string;
  password: string;
}

export async function startKit(out: string, clubName: string) {
  mkdirSync(out, { recursive: true });
  const { accounts } = JSON.parse(readFileSync(join(ROOT, '.local/demo/comptes.json'), 'utf8')) as {
    accounts: Record<string, Account>;
  };
  const acc = (k: string): Account => {
    const a = accounts[k];
    if (!a) throw new Error(`compte ${k} absent : lancez pnpm demo:setup`);
    return a;
  };
  const secrets = Object.values(accounts).map((a) => a.password);
  const spki = createHash('sha256')
    .update(
      new X509Certificate(
        readFileSync(join(ROOT, '.local/certs/server.crt'), 'utf8'),
      ).publicKey.export({ type: 'spki', format: 'der' }),
    )
    .digest('base64');
  const browser = await chromium.launch({
    args: [`--ignore-certificate-errors-spki-list=${spki}`],
  });
  type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
  type Page = Awaited<ReturnType<Ctx['newPage']>>;
  const base = { locale: 'fr-FR', timezoneId: 'Africa/Conakry', reducedMotion: 'reduce' as const };
  const formats = {
    phone: { ...base, ...devices['Pixel 7'], deviceScaleFactor: 2 },
    tablet: {
      ...base,
      viewport: { width: 820, height: 1180 },
      deviceScaleFactor: 1,
      hasTouch: true,
    },
    desk: { ...base, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  };
  const shots: { file: string; title: string }[] = [];
  const steps: string[] = [];
  const jsErrors: string[] = [];
  const pages = new Map<string, { ctx: Ctx; page: Page }>();
  const db = createPool(adminUrl('dev'), 1);

  const log = (s: string) => {
    steps.push(s);
    console.info(`• ${s}`);
  };
  const kit = {
    acc,
    db,
    shots,
    steps,
    jsErrors,
    log,
    check: (ok: boolean, what: string) => {
      if (!ok) throw new Error(`Échec : ${what}`);
      log(`✔ ${what}`);
    },
    device: async (name: string, format: keyof typeof formats) => {
      const ctx = await browser.newContext(formats[format]);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => jsErrors.push(`${name} : ${e.message}`));
      pages.set(name, { ctx, page });
      return page;
    },
    one: async <R extends object>(text: string, params: unknown[] = []) => {
      return (await db.query<R & Record<string, unknown>>(text, params)).rows[0];
    },
    /** Attend qu'une lecture satisfasse la condition (les envois partent en arrière-plan). */
    until: async <R>(get: () => Promise<R>, ok: (r: R) => boolean, tries = 60): Promise<R> => {
      let r = await get();
      for (let i = 0; i < tries && !ok(r); i++) {
        await new Promise((res) => setTimeout(res, 500));
        r = await get();
      }
      return r;
    },
    shot: async (page: Page, file: string, title: string, fullPage = true) => {
      // Une notification peut naître juste après la saisie : on lui laisse le temps d'apparaître.
      await page.waitForTimeout(500);
      await page.waitForFunction(
        () => document.querySelectorAll('.nx-toast').length === 0,
        undefined,
        { timeout: 12_000 },
      );
      if (fullPage)
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
      await page.waitForTimeout(400);
      const visible = await page.evaluate(() => document.body.innerText);
      for (const s of secrets)
        if (visible.includes(s)) throw new Error(`Secret visible sur ${file} : capture refusée`);
      // Sécurité des galeries : aucun QR de configuration 2FA ni clé base32 réelle à l'écran
      // (seule la clé fictive NOCTISDEMOFICTIVE… est tolérée).
      const compact = visible.replace(/\s+/g, '');
      // QR de commande (relais D45) autorisé ; seul un QR d'écran 2FA doit porter la clé fictive.
      const hasQr = page.url().includes('2fa') ? await page.locator('.nx-qr').count() : 0;
      const groups = /(?:\b[A-Z2-7]{4}[ \u00a0]){5,}[A-Z2-7]{2,4}\b/.exec(visible);
      if (
        /otpauth:\/\//i.test(visible) ||
        (hasQr > 0 && !compact.includes('NOCTISDEMOFICTIVE')) ||
        (groups !== null && !groups[0].replace(/\s/g, '').startsWith('NOCTISDEMOFICTIVE'))
      )
        throw new Error(`Secret 2FA possible sur ${file} : capture refusée`);
      await page.screenshot({ path: join(out, `${file}.png`), fullPage });
      shots.push({ file: `${file}.png`, title });
      console.info(`  ✓ ${file} — ${title}`);
    },
    at: async (page: Page, hash: string) => {
      try {
        await page.waitForFunction((h) => location.hash.startsWith(`#${h}`), hash, {
          timeout: T,
        });
      } catch (e) {
        const text = (await page.evaluate(() => document.body.innerText)).slice(0, 600);
        throw new Error(`Attendu #${hash}, obtenu ${page.url()}\n${text}`, { cause: e });
      }
    },
    open: async (page: Page, hash: string) => {
      await page.goto(`${BASE}/#${hash}`);
      await kit.at(page, hash);
    },
    nav: async (page: Page, hash: string) => {
      await page.evaluate((h) => {
        location.hash = h;
      }, hash);
      await kit.at(page, hash);
    },
    network: async (page: Page, online: boolean) => {
      const entry = [...pages.values()].find((p) => p.page === page);
      if (!entry) throw new Error('Appareil inconnu');
      await entry.ctx.setOffline(!online);
      await page.evaluate(
        (on) => window.dispatchEvent(new Event(on ? 'online' : 'offline')),
        online,
      );
    },
    signIn: async (page: Page, a: Account) => {
      await kit.open(page, '/connexion');
      await page.getByLabel(/^(Numéro de t|T)éléphone$/).fill(a.phone.replace('+224', ''));
      await page.getByLabel('Mot de passe', { exact: true }).fill(a.password);
      await page.getByRole('button', { name: 'Se connecter' }).click();
      await page.waitForFunction(
        () => /#\/(remplacer-session|pin\/creer|accueil)/.test(location.hash),
        undefined,
        { timeout: T },
      );
      if (page.url().includes('remplacer-session'))
        await page.getByRole('button', { name: 'Remplacer la session' }).click();
      await kit.at(page, '/pin/creer');
      await page.keyboard.type(PIN);
      await page.getByText('Confirmez votre code PIN').waitFor();
      await page.keyboard.type(PIN);
      await page.waitForFunction(() => /#\/(club|accueil)/.test(location.hash), undefined, {
        timeout: T,
      });
      if (page.url().includes('#/club')) await page.getByText(clubName).first().click();
      await kit.at(page, '/accueil');
    },
    dialog: (p: Page) => p.locator('dialog[open]'),
    row: (p: Page, ...texts: string[]) => {
      let l = p.locator('.nx-orow');
      for (const t of texts) l = l.filter({ hasText: t });
      return l.first();
    },
    filter: (p: Page, label: string) =>
      p
        .getByRole('group', { name: 'Filtrer les commandes' })
        .getByRole('button')
        .filter({ hasText: new RegExp(`^${label}\\d*$`) }),
    chip: (p: Page, group: string, label: string) =>
      p.getByRole('group', { name: group }).getByRole('button', { name: label, exact: true }),
    addItems: async (p: Page, name: string, n: number) => {
      for (let i = 0; i < n; i++)
        await p
          .getByRole('button', { name: `Ajouter un · ${name}` })
          .first()
          .click();
    },
    paramOf: (p: Page, k: string) => new URLSearchParams(p.url().split('?')[1] ?? '').get(k) ?? '',
    /** Échec : chaque écran est capturé avec son texte, pour diagnostic. */
    failure: async () => {
      for (const [n, { page }] of pages) {
        await page
          .screenshot({ path: join(out, `_echec-${n}.png`), fullPage: true })
          .catch(() => undefined);
        const txt = await page
          .evaluate(() => `${location.hash}\n${document.body.innerText}`)
          .catch(() => '');
        writeFileSync(join(out, `_echec-${n}.txt`), txt);
      }
      console.error(jsErrors.join('\n'));
    },
    close: async (report: string, extra: Record<string, unknown> = {}) => {
      await db.end();
      await browser.close();
      writeFileSync(
        join(out, report),
        JSON.stringify({ when: new Date().toISOString(), ...extra, steps, shots }, null, 2),
      );
    },
  };
  return kit;
}
export type Kit = Awaited<ReturnType<typeof startKit>>;
