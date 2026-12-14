// Connexions applicatives : chaque transaction pose l'établissement courant (app.club_id) — RLS (P1).
import pg from 'pg';

// int8 → number (entier sûr obligatoire : au-delà, erreur plutôt qu'arrondi silencieux).
pg.types.setTypeParser(pg.types.builtins.INT8, (v: string) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error('Entier hors plage sûre');
  return n;
});

export type Client = pg.PoolClient;

export function createPool(url: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 10_000 });
}

const RETRYABLE = new Set(['40001', '40P01']); // sérialisation, interblocage

/**
 * Exécute fn dans une transaction limitée à un établissement. Rejoue automatiquement en cas de conflit
 * de sérialisation ou d'interblocage (l'opération entière est idempotente).
 */
export async function withClub<T>(
  pool: pg.Pool,
  clubId: string,
  fn: (c: Client) => Promise<T>,
  { retries = 5 }: { retries?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.club_id', $1, true)", [clubId]);
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      const code = (e as { code?: string }).code;
      if (code !== undefined && RETRYABLE.has(code) && attempt < retries) {
        await new Promise((res) => setTimeout(res, 5 + Math.random() * 20 * (attempt + 1)));
        continue;
      }
      throw e;
    } finally {
      c.release();
    }
  }
}
