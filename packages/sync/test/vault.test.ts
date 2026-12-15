import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { DeviceVault } from '../src/vault.ts';

let n = 0;
const vaults: DeviceVault[] = [];
const fresh = () => {
  const v = new DeviceVault({ dbName: `vault-test-${String(++n)}`, iterations: 1000 });
  vaults.push(v);
  return v;
};
afterEach(() => {
  for (const v of vaults.splice(0)) v.close();
});
const profile = { accountId: '0190f0f0-0000-7000-8000-000000000001', displayName: 'Awa Camara' };

describe('coffre local (PIN hors ligne)', () => {
  it('le bon PIN rend la clé et le jeton chiffré', async () => {
    const v = fresh();
    const k = await v.enrol(profile, '482915');
    await v.storeRefresh(profile.accountId, k, 'nrt_secret-de-test');
    const rec = await v.get(profile.accountId);
    expect(new TextDecoder().decode(rec?.refreshCipher)).not.toContain('nrt_');
    const r = await v.unlock(profile.accountId, '482915', 5);
    expect(r.ok).toBe(true);
    if (r.ok) expect(await v.readRefresh(profile.accountId, r.key)).toBe('nrt_secret-de-test');
  });

  it('5 erreurs bloquent le PIN, même le bon ensuite ; rien n’est effacé', async () => {
    const v = fresh();
    await v.enrol(profile, '482915');
    const remaining: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await v.unlock(profile.accountId, '000000', 5);
      if (!r.ok && r.reason === 'invalid') remaining.push(r.remaining);
    }
    expect(remaining).toEqual([4, 3, 2, 1]);
    expect(await v.unlock(profile.accountId, '111111', 5)).toEqual({ ok: false, reason: 'locked' });
    expect(await v.unlock(profile.accountId, '482915', 5)).toEqual({ ok: false, reason: 'locked' });
    expect(await v.get(profile.accountId)).toBeDefined();
  });

  it('une réussite remet le compteur à zéro', async () => {
    const v = fresh();
    await v.enrol(profile, '482915');
    await v.unlock(profile.accountId, '000000', 5);
    await v.unlock(profile.accountId, '000000', 5);
    expect((await v.unlock(profile.accountId, '482915', 5)).ok).toBe(true);
    expect((await v.get(profile.accountId))?.failures).toBe(0);
  });

  it('oublier le compte est refusé tant que des saisies attendent (D21)', async () => {
    const v = fresh();
    await v.enrol(profile, '482915');
    await expect(v.forget(profile.accountId, 2)).rejects.toThrow(/attendent/);
    await v.forget(profile.accountId, 0);
    expect(await v.get(profile.accountId)).toBeUndefined();
  });

  it('un PIN qui n’a pas 6 chiffres est refusé à l’enrôlement', async () => {
    await expect(fresh().enrol(profile, '1234')).rejects.toThrow();
  });
});
