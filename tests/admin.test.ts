import { beforeEach, describe, expect, it } from 'vitest';
import { adminSession, logIn, logOut, stillValid } from '../src/auth/admin';
import { adminLogin, canWrite, loadSheetConfig, LoginRefused } from '../src/ops/sheet';
import { DEFAULT_SHEET_URL } from '../src/stations';

const store = new Map<string, string>();

/** Faux script du tableur : version 3 (identifiant + mot de passe) ou ancienne version 2. */
function fakeScript(version: 2 | 3, id = 'admin', key = 'secret') {
  const calls: Record<string, unknown>[] = [];
  const fn = (async (_url: string, init?: RequestInit) => {
    const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push(data);
    let reply: Record<string, unknown>;
    if (version === 3 && data.action === 'login') {
      const good = String(data.id).trim().toLowerCase() === id && data.key === key;
      reply = good ? { ok: true } : { ok: false, error: 'Identifiant ou mot de passe incorrect.' };
    } else if (data.key !== key) reply = { ok: false, error: 'Mot de passe incorrect.' };
    else reply = { ok: false, error: 'Station manquante.' };
    return new Response(JSON.stringify({ ...reply, version }));
  }) as typeof fetch;
  return { fn, calls };
}

beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

describe('connexion admin', () => {
  it('le script vérifie identifiant et mot de passe', async () => {
    const { fn, calls } = fakeScript(3);
    const cfg = { url: DEFAULT_SHEET_URL!, key: 'secret' };
    await expect(adminLogin(cfg, ' Admin ', fn)).resolves.toEqual({ legacy: false });
    expect(calls[0]).toMatchObject({ action: 'login', id: 'Admin', key: 'secret' });
    await expect(adminLogin(cfg, 'autre', fn)).rejects.toBeInstanceOf(LoginRefused);
    await expect(adminLogin({ ...cfg, key: 'faux' }, 'admin', fn)).rejects.toBeInstanceOf(LoginRefused);
  });

  it('ancien script : seul le mot de passe est vérifié', async () => {
    const { fn } = fakeScript(2);
    const cfg = { url: DEFAULT_SHEET_URL!, key: 'secret' };
    await expect(adminLogin(cfg, 'nimporte', fn)).resolves.toEqual({ legacy: true });
    await expect(adminLogin({ ...cfg, key: 'faux' }, 'admin', fn)).rejects.toBeInstanceOf(LoginRefused);
  });

  it('une panne du tableur n’est pas un refus', async () => {
    const down = (async () => new Response(JSON.stringify({ ok: false, error: 'Erreur interne', version: 3 }))) as typeof fetch;
    const err = await adminLogin({ url: DEFAULT_SHEET_URL!, key: 'secret' }, 'admin', down).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(LoginRefused);
  });

  it('se connecter relie l’appareil au tableur ; se déconnecter oublie le mot de passe', async () => {
    const { fn } = fakeScript(3);
    expect(adminSession()).toBeUndefined();
    await expect(logIn('admin', 'faux', fn)).rejects.toBeInstanceOf(LoginRefused);
    expect(adminSession()).toBeUndefined();
    expect(canWrite(loadSheetConfig())).toBe(false);

    await logIn('admin', 'secret', fn);
    expect(adminSession()).toEqual({ id: 'admin' });
    expect(loadSheetConfig()).toEqual({ url: DEFAULT_SHEET_URL, key: 'secret' });
    expect(store.get('plan-des-pistes:operateur')).toBe('admin');

    logOut();
    expect(adminSession()).toBeUndefined();
    expect(loadSheetConfig()).toEqual({ url: DEFAULT_SHEET_URL, key: '' });
  });

  it('revérification : déconnecté seulement si le tableur refuse', async () => {
    await logIn('admin', 'secret', fakeScript(3).fn);
    expect(await stillValid(fakeScript(3).fn)).toBe(true);
    // Sans réseau : on reste connecté.
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await stillValid(offline)).toBe(true);
    // Mot de passe changé dans le script : refusé.
    expect(await stillValid(fakeScript(3, 'admin', 'nouveau').fn)).toBe(false);
  });

  it('le signal « ancien script » disparaît une fois le script mis à jour', async () => {
    await logIn('admin', 'secret', fakeScript(2).fn);
    expect(adminSession()).toEqual({ id: 'admin', legacy: true });
    expect(await stillValid(fakeScript(3).fn)).toBe(true);
    expect(adminSession()).toEqual({ id: 'admin' });
  });
});
