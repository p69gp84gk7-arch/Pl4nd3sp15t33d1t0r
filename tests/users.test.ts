/** Comptes des autres utilisateurs : connexion, droits, espace de chacun, script prêt à coller. */
import { beforeEach, describe, expect, it } from 'vitest';
import { adminSession, logIn, logOut, stillValid } from '../src/auth/admin';
import { can, canAll, isAdmin, PART_IDS, PROFILE_IDS, profileName, profileOf, PROFILES, userKey } from '../src/auth/space';
import { listAccounts, newPassword, saveAccount, scriptToPaste, suggestId } from '../src/auth/users';
import { readerDecision } from '../src/ops/cloudSync';
import { loadSheetConfig, OldScript, sheetTracks } from '../src/ops/sheet';

const store = new Map<string, string>();
let calls: Record<string, unknown>[] = [];
const script = (reply: (d: Record<string, unknown>) => object): typeof fetch =>
  (async (_u: string, init?: RequestInit) => {
    const d = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push(d);
    return new Response(JSON.stringify(reply(d)));
  }) as typeof fetch;
const paul = (rights: string[]) => script(() => ({ ok: true, admin: false, id: 'paul', name: 'Paul', rights, version: 5 }));
const cfg = { url: 'https://script.google.com/macros/s/x/exec', key: "l'été\\" };

beforeEach(() => {
  store.clear();
  calls = [];
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

describe('utilisateurs', () => {
  it('un ami connecté n’a que ses parties, et son espace à lui', async () => {
    await logIn(' Paul ', 'neige-fraiche', paul(['tracker', 'jeu-inconnu']));
    expect(adminSession()).toEqual({ id: 'paul', name: 'Paul', rights: ['tracker'] });
    expect([isAdmin(), can('tracker'), can('game'), can('editor')]).toEqual([false, true, false, false]);
    expect(userKey('sorties')).toBe('sorties@paul');
    // Ses demandes au tableur portent son identifiant.
    await sheetTracks(loadSheetConfig()!, 'sb', script(() => ({ ok: true, tracks: [] })));
    expect(calls.at(-1)).toMatchObject({ login: 'paul', key: 'neige-fraiche', action: 'tracks' });
    logOut();
    expect(adminSession()).toBeUndefined();
    expect(loadSheetConfig()).not.toHaveProperty('login');
  });

  it('l’admin a tout et garde ses données d’avant', async () => {
    await logIn('admin', 'secret', script(() => ({ ok: true, admin: true, version: 5 })));
    expect([isAdmin(), can('tracker'), can('editor'), can('ops')]).toEqual([true, true, true, true]);
    expect(userKey('sorties')).toBe('sorties');
    expect(loadSheetConfig()).not.toHaveProperty('login');
  });

  it('des accès changés par l’admin arrivent à la prochaine ouverture', async () => {
    await logIn('paul', 'neige-fraiche', paul(['tracker']));
    expect(await stillValid(paul(['game']))).toBe(true);
    expect([can('tracker'), can('game')]).toEqual([false, true]);
    expect(await stillValid(script(() => ({ ok: false, error: 'Identifiant ou mot de passe incorrect.' })))).toBe(false);
  });

  it('un profil donne des accès, et se retrouve à partir d’eux', () => {
    for (const id of PROFILE_IDS) expect(profileOf([...PROFILES[id].rights].reverse())).toBe(id);
    expect(profileName(['game'])).toBe('Joueur');
    expect([profileOf(['editor', 'game']), profileName(['editor', 'game']), profileName([])]).toEqual([undefined, 'Sur mesure', 'Sur mesure']);
  });

  it('la carte du jeu : seulement avec toute l’application', async () => {
    expect(canAll()).toBe(false);
    for (const id of PROFILE_IDS) {
      await logIn('paul', 'neige-fraiche', paul([...PROFILES[id].rights]));
      expect(canAll(), id).toBe(id === 'admin');
      // Un profil Admin ouvre tout, mais ne gère pas les comptes.
      expect(isAdmin()).toBe(false);
    }
    await logIn('paul', 'neige-fraiche', paul(PART_IDS.slice(1)));
    expect(canAll()).toBe(false);
    await logIn('admin', 'secret', script(() => ({ ok: true, admin: true, version: 5 })));
    expect(canAll()).toBe(true);
  });

  it('un script pas à jour est reconnu', async () => {
    await expect(listAccounts(cfg, script(() => ({ ok: false, error: 'Station manquante.', version: 4 })))).rejects.toBeInstanceOf(OldScript);
    const list = await saveAccount(cfg, { id: 'lea', rights: ['game'] }, script(() => ({ ok: true, users: [{ id: 'lea', name: 'Léa', rights: ['game', 'x'], active: true }, {}] })));
    expect(list).toEqual([{ id: 'lea', name: 'Léa', rights: ['game'], active: true, created: '', last: '' }]);
  });

  it('propose un identifiant et un mot de passe', () => {
    expect(suggestId('Léa  Martin')).toBe('lea.martin');
    expect(suggestId('Paul', ['paul', 'paul2'])).toBe('paul3');
    expect(suggestId('é')).toBe('');
    const all = Array.from({ length: 50 }, newPassword);
    for (const p of all) expect(p).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(new Set(all).size).toBe(50);
  });

  it('le script à coller contient déjà le mot de passe de l’admin (jamais celui d’un ami)', async () => {
    const values = (src: string) => new Function(`${src}\nreturn [MOT_DE_PASSE, IDENTIFIANT_ADMIN];`)() as string[];
    expect(values(scriptToPaste(cfg))).toEqual(['changez-moi', 'admin']);
    await logIn('Chef', cfg.key, script(() => ({ ok: true, admin: true })));
    expect(values(scriptToPaste(cfg))).toEqual([cfg.key, 'Chef']);
    await logIn('paul', 'neige-fraiche', paul(['ops']));
    expect(values(scriptToPaste({ ...cfg, key: 'neige-fraiche' }))).toEqual(['changez-moi', 'admin']);
  });

  it('sans l’Éditeur, on reprend le plan du tableur et on n’envoie jamais rien', () => {
    const b = { id: 'b', date: '', who: '', size: 1, count: 1 };
    expect(readerDecision(undefined, undefined, undefined)).toBe('none');
    expect(readerDecision(b, undefined, { id: 'b', at: 0 })).toBe('download');
    expect(readerDecision(b, 5, { id: 'a', at: 0 })).toBe('download');
    expect(readerDecision(b, 9_999_999, { id: 'b', at: 0 })).toBe('none');
  });
});
