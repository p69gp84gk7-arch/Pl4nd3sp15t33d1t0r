/**
 * Le script Apps Script du tableur, exécuté avec un faux Google Sheet.
 */
import src from '../docs/registre-google-sheet.gs?raw';
// @ts-expect-error : le projet n'a pas les types de Node (l'application tourne dans un navigateur).
import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

class FakeSheet {
  rows: unknown[][] = [];
  backgrounds: unknown[][] = [];
  constructor(readonly name: string) {}
  getLastRow() {
    let n = this.rows.length;
    while (n > 0 && (this.rows[n - 1] ?? []).every((v) => v === '' || v === undefined)) n--;
    return n;
  }
  appendRow(r: unknown[]) {
    this.rows[this.getLastRow()] = [...r];
  }
  setFrozenRows() {}
  clearContents() {
    this.rows = [];
  }
  getRange(r: number, c: number, nr: number, nc: number) {
    const sh = this;
    const range = {
      getValues: () =>
        Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.rows[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues(v: unknown[][]) {
        v.forEach((row, i) => {
          sh.rows[r - 1 + i] ??= [];
          row.forEach((x, j) => (sh.rows[r - 1 + i][c - 1 + j] = x));
        });
        return range;
      },
      clearContent() {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (sh.rows[r - 1 + i]) sh.rows[r - 1 + i][c - 1 + j] = '';
        return range;
      },
      setFontWeight: () => range,
      setNumberFormat: () => range,
      setBackgrounds(b: unknown[][]) {
        sh.backgrounds = b;
        return range;
      },
    };
    return range;
  }
}

function load() {
  const sheets = new Map<string, FakeSheet>();
  const ss = {
    getSheetByName: (n: string) => sheets.get(n) ?? null,
    insertSheet: (n: string) => {
      const s = new FakeSheet(n);
      sheets.set(n, s);
      return s;
    },
  };
  const api = new Function(
    'SpreadsheetApp',
    'LockService',
    'ContentService',
    'Utilities',
    'Session',
    `${src}\nreturn { doPost, doGet };`,
  )(
    { getActiveSpreadsheet: () => ss },
    { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    { createTextOutput: (t: string) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    {
      formatDate: (d: Date) => d.toISOString(),
      getUuid: () => randomUUID(),
      base64Encode: (b: number[]) => btoa(String.fromCharCode(...b.map((x) => x & 255))),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (a: string, s: string) => ([...createHash(a).update(s, 'utf8').digest()] as number[]).map((x) => (x > 127 ? x - 256 : x)),
    },
    { getScriptTimeZone: () => 'Europe/Paris' },
  ) as { doPost(e: unknown): { text: string }; doGet(e: unknown): { text: string } };
  const post = (body: unknown) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const get = (parameter: Record<string, string>) => JSON.parse(api.doGet({ parameter }).text);
  return { sheets, post, get };
}

const columns = ['Date', 'Heure', 'Piste', 'Identifiant'];
const row = (id: string) => ['2026-12-18', '08:30:00', 'Les Crêtes', id];

describe('script du tableur', () => {
  it('refuse un mauvais mot de passe', () => {
    const { post, sheets } = load();
    expect(post({ key: 'faux', action: 'log', station: 'sb', columns, rows: [row('a')] })).toMatchObject({ ok: false });
    expect(sheets.size).toBe(0);
  });

  it('ajoute les lignes du registre sans doublon', () => {
    const { post, sheets } = load();
    const base = { key: 'changez-moi', action: 'log', station: 'sb', columns };
    expect(post({ ...base, rows: [row('a'), row('b')] })).toEqual({ ok: true, added: 2, version: 5 });
    // Renvoi (réponse perdue) : les lignes déjà notées ne sont pas répétées.
    expect(post({ ...base, rows: [row('b'), row('c')] })).toEqual({ ok: true, added: 1, version: 5 });
    const reg = sheets.get('Registre')!;
    expect(reg.getLastRow()).toBe(4);
    expect(reg.rows.map((r) => r[3])).toEqual(['Identifiant', 'a', 'b', 'c']);
  });

  it('garde l’état et le plan, même très longs, et les rend en lecture', () => {
    const { post, get, sheets } = load();
    const state = JSON.stringify({ updated: 5, targets: { x: { status: 'open' } } });
    post({ key: 'changez-moi', action: 'log', station: 'sb', columns, rows: [], state, table: [{ name: 'A', type: 'Piste bleue', sector: 'Céciré', status: 'Ouverte', since: '08:00', note: '' }] });
    const plan = `=+${'H4sI'.repeat(30000)}`; // 120 002 caractères : 3 morceaux
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true, version: 5 });
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true, version: 5 });
    expect(get({ station: 'sb', what: 'state' })).toEqual({ ok: true, state, version: 5 });
    expect(get({ station: 'sb', what: 'plan' })).toEqual({ ok: true, plan, version: 5 });
    expect(get({ station: 'autre', what: 'plan' })).toEqual({ ok: true, plan: '', version: 5 });
    // Republier ne fait pas grossir le tableur.
    expect(sheets.get('Données')!.getLastRow()).toBe(1 + 1 + 3);
    expect(sheets.get('État sb')!.rows[1]).toEqual(['A', 'Piste bleue', 'Céciré', 'Ouverte', '08:00', '']);
    expect(sheets.get('État sb')!.backgrounds[1]).toEqual(['#c8e6c9']);
  });

  it('répond au test de liaison avec sa version, sans station', () => {
    const { post, get } = load();
    expect(get({})).toMatchObject({ ok: true, version: 5 });
    expect(post({ key: 'changez-moi', action: 'ping' })).toMatchObject({ ok: true, version: 5 });
    expect(post({ key: 'faux', action: 'ping' })).toMatchObject({ ok: false, error: 'Mot de passe incorrect.' });
  });

  it('vérifie la connexion admin (identifiant et mot de passe)', () => {
    const { post, sheets } = load();
    expect(post({ action: 'login', id: 'admin', key: 'changez-moi' })).toMatchObject({ ok: true, version: 5 });
    // Majuscules et espaces autour de l'identifiant (clavier de téléphone) : acceptés.
    expect(post({ action: 'login', id: ' Admin ', key: 'changez-moi' })).toMatchObject({ ok: true });
    expect(post({ action: 'login', id: 'autre', key: 'changez-moi' })).toEqual({ ok: false, error: 'Identifiant ou mot de passe incorrect.', version: 5 });
    expect(post({ action: 'login', id: 'admin', key: 'faux' })).toEqual({ ok: false, error: 'Identifiant ou mot de passe incorrect.', version: 5 });
    expect(post({ action: 'login', key: 'changez-moi' })).toMatchObject({ ok: false });
    expect(sheets.size).toBe(0);
  });

  it('garde les sauvegardes du projet, les liste et les rend, 20 au plus par station', () => {
    const { post, sheets } = load();
    const k = { key: 'changez-moi', station: 'sb' };
    const big = 'A'.repeat(100_000); // plusieurs morceaux
    const first = post({ ...k, action: 'backup', data: big, who: 'Jo', count: 12 });
    expect(first).toMatchObject({ ok: true });
    for (let i = 0; i < 22; i++) post({ ...k, action: 'backup', data: `s${i}`, count: i });
    post({ key: 'changez-moi', station: 'autre', action: 'backup', data: 'x' });
    const list = post({ ...k, action: 'backups' }).backups as { id: string; count: number }[];
    expect(list).toHaveLength(20);
    // La plus récente d'abord ; les plus anciennes (dont la grosse) ont été effacées.
    expect(list[0].count).toBe(21);
    expect(list.some((b) => b.id === first.id)).toBe(false);
    expect(post({ ...k, action: 'restore', id: list[0].id })).toMatchObject({ ok: true, data: 's21' });
    expect(post({ ...k, action: 'restore', id: first.id })).toMatchObject({ ok: false });
    expect(post({ key: 'changez-moi', station: 'autre', action: 'backups' }).backups).toHaveLength(1);
    // Les données effacées ne restent pas dans le tableur.
    expect(sheets.get('Sauvegardes (données)')!.getLastRow()).toBe(1 + 21);
    // Sans le mot de passe, pas de sauvegarde lisible.
    expect(post({ key: 'faux', station: 'sb', action: 'backups' })).toMatchObject({ ok: false });
  });
  it('enregistre le projet actuel à chaque modification, sans rien perdre', () => {
    const { post, sheets } = load();
    const k = { key: 'changez-moi', station: 'sb' };
    expect(post({ ...k, action: 'current' })).toMatchObject({ ok: true, current: null });
    // Premier enregistrement : il devient aussi la première sauvegarde.
    const a = post({ ...k, action: 'save', data: 'v1', who: 'Jo', count: 3 });
    expect(a).toMatchObject({ ok: true });
    expect(post({ ...k, action: 'current' }).current).toMatchObject({ id: a.id, who: 'Jo', count: 3 });
    expect(post({ ...k, action: 'restore', id: a.id })).toMatchObject({ ok: true, data: 'v1' });
    expect(post({ ...k, action: 'backups' }).backups).toHaveLength(1);
    // Modifications suivantes du même appareil : le projet actuel est remplacé, pas de sauvegarde de plus.
    let last = a.id as string;
    for (let i = 2; i <= 6; i++) last = post({ ...k, action: 'save', data: `v${i}`, base: last, who: 'Jo' }).id;
    expect(post({ ...k, action: 'restore', id: last })).toMatchObject({ ok: true, data: 'v6' });
    expect(post({ ...k, action: 'backups' }).backups).toHaveLength(1);
    expect(sheets.get('Projet actuel')!.getLastRow()).toBe(2);
    expect(sheets.get('Projet (données)')!.getLastRow()).toBe(2);
    // Un autre appareil enregistre sans être parti de cette version : l'ancienne est rangée dans les sauvegardes.
    const b = post({ ...k, action: 'save', data: 'autre', base: 'vieux', who: 'Tablette' });
    const list = post({ ...k, action: 'backups' }).backups as { id: string }[];
    expect(list).toHaveLength(2);
    expect(post({ ...k, action: 'restore', id: list[0].id })).toMatchObject({ ok: true, data: 'v6' });
    expect(post({ ...k, action: 'restore', id: b.id })).toMatchObject({ ok: true, data: 'autre' });
    // Chaque station a le sien.
    post({ key: 'changez-moi', station: 'autre', action: 'save', data: 'x' });
    expect(sheets.get('Projet actuel')!.getLastRow()).toBe(3);
    expect(post({ ...k, action: 'current' }).current).toMatchObject({ id: b.id, who: 'Tablette' });
    expect(post({ key: 'faux', station: 'sb', action: 'save', data: 'pirate' })).toMatchObject({ ok: false });
  });
  it('garde les sorties du Traqueur, une seule fois chacune, et les efface', () => {
    const { post, sheets } = load();
    const k = { key: 'changez-moi', station: 'sb' };
    const row = (id: string) => ({ id, start: '2026-12-19 09:00', end: '2026-12-19 12:30', duration: '3 h 30', km: '21,4', down: '4200', runs: '12', pistes: '7', maxSpeed: '68', points: '9000' });
    expect(post({ ...k, action: 'tracks' })).toMatchObject({ ok: true, tracks: [] });
    const big = 'T'.repeat(120_000); // plusieurs morceaux
    expect(post({ ...k, action: 'trackPut', track: row('sortie-1'), data: big })).toMatchObject({ ok: true, id: 'sortie-1' });
    // Renvoyée (réponse perdue) : pas de doublon.
    post({ ...k, action: 'trackPut', track: row('sortie-1'), data: big });
    post({ ...k, action: 'trackPut', track: row('sortie-2'), data: 'petite' });
    expect(post({ ...k, action: 'tracks' }).tracks).toEqual(['sortie-1', 'sortie-2']);
    expect(sheets.get('Sorties')!.rows[1]).toEqual(['2026-12-19 09:00', '2026-12-19 12:30', 'sb', '3 h 30', '21,4', '4200', '12', '7', '68', '9000', 'sortie-1', '']);
    expect(post({ ...k, action: 'track', id: 'sortie-1' })).toMatchObject({ ok: true, data: big });
    expect(post({ ...k, action: 'trackDelete', id: 'sortie-1' })).toMatchObject({ ok: true });
    expect(post({ ...k, action: 'tracks' }).tracks).toEqual(['sortie-2']);
    expect(post({ ...k, action: 'track', id: 'sortie-1' })).toMatchObject({ ok: false });
    expect(post({ ...k, action: 'track', id: 'sortie-2' })).toMatchObject({ ok: true, data: 'petite' });
    expect(sheets.get('Sorties (données)')!.getLastRow()).toBe(2);
    expect(post({ key: 'faux', station: 'sb', action: 'tracks' })).toMatchObject({ ok: false });
  });

  describe('utilisateurs', () => {
    const admin = { key: 'changez-moi', login: 'admin' };
    const paul = { key: 'neige-fraiche', login: 'Paul ', station: 'sb' };
    const withPaul = (rights: string[]) => {
      const s = load();
      expect(s.post({ ...admin, action: 'userSave', account: { create: true, id: 'Paul', name: 'Paul D.', password: 'neige-fraiche', rights } })).toMatchObject({ ok: true });
      return s;
    };

    it('l’admin crée un compte ; le mot de passe n’est pas lisible dans le tableur', () => {
      const { post, sheets } = withPaul(['tracker', 'game', 'inconnu']);
      expect(post({ action: 'login', id: 'paul', key: 'neige-fraiche' })).toMatchObject({ ok: true, admin: false, id: 'paul', name: 'Paul D.', rights: ['tracker', 'game'] });
      expect(post({ action: 'login', id: 'paul', key: 'changez-moi' })).toMatchObject({ ok: false });
      expect(post({ action: 'login', id: 'admin', key: 'neige-fraiche' })).toMatchObject({ ok: false });
      expect(JSON.stringify(sheets.get('Utilisateurs')!.rows)).not.toContain('neige-fraiche');
      const list = post({ ...admin, action: 'users' }).users;
      expect(list).toHaveLength(1);
      expect(Object.keys(list[0]).sort()).toEqual(['active', 'created', 'id', 'last', 'name', 'rights']);
      expect(list[0].last).not.toBe('');
    });

    it('refuse les comptes mal remplis', () => {
      const { post } = withPaul(['game']);
      const save = (account: object) => post({ ...admin, action: 'userSave', account });
      expect(save({ create: true, id: 'paul', password: 'autre-passe', rights: [] })).toMatchObject({ ok: false, error: 'Cet identifiant existe déjà.' });
      expect(save({ create: true, id: 'ADMIN', password: 'autre-passe', rights: [] })).toMatchObject({ ok: false });
      expect(save({ create: true, id: 'a b', password: 'autre-passe', rights: [] })).toMatchObject({ ok: false });
      expect(save({ create: true, id: 'lea', password: 'court', rights: [] })).toMatchObject({ ok: false });
      expect(save({ id: 'lea', rights: ['game'] })).toMatchObject({ ok: false, error: 'Utilisateur introuvable.' });
    });

    it('chacun n’a que ses parties, et jamais la gestion des comptes', () => {
      const { post } = withPaul(['tracker']);
      const saved = post({ ...admin, station: 'sb', action: 'save', data: 'plan' });
      post({ ...admin, station: 'sb', action: 'backup', data: 'vieux' });
      const old = post({ ...admin, station: 'sb', action: 'backups' }).backups[0].id;
      // Lire le plan du moment : oui (il faut les pistes). Les anciennes sauvegardes : non.
      expect(post({ ...paul, action: 'current' }).current).toMatchObject({ id: saved.id });
      expect(post({ ...paul, action: 'restore', id: saved.id })).toMatchObject({ ok: true, data: 'plan' });
      expect(post({ ...paul, action: 'restore', id: old })).toMatchObject({ ok: false });
      for (const action of ['save', 'backup', 'backups', 'plan', 'log', 'users', 'userSave', 'userDelete', 'toString', 'constructor'])
        expect(post({ ...paul, action, data: 'x', plan: 'x', id: 'paul', account: { id: 'paul', rights: ['editor'] } }), action).toMatchObject({ ok: false, error: 'Votre compte n’a pas accès à cette partie.' });
      expect(post({ ...admin, action: 'users' }).users[0].rights).toEqual(['tracker']);
    });

    it('chaque skieur a ses sorties à lui', () => {
      const { post, sheets } = withPaul(['tracker']);
      const put = (who: object, data: string) => post({ ...who, station: 'sb', action: 'trackPut', track: { id: 'sortie-1' }, data });
      put(admin, 'admin');
      put(paul, 'paul');
      expect(sheets.get('Sorties')!.rows.slice(1).map((r) => r[11])).toEqual(['', 'paul']);
      expect(post({ ...paul, action: 'track', id: 'sortie-1' }).data).toBe('paul');
      expect(post({ ...admin, station: 'sb', action: 'track', id: 'sortie-1' }).data).toBe('admin');
      post({ ...admin, station: 'sb', action: 'trackPut', track: { id: 'sortie-2' }, data: 'admin 2' });
      expect(post({ ...paul, action: 'tracks' }).tracks).toEqual(['sortie-1']);
      expect(post({ ...paul, action: 'track', id: 'sortie-2' })).toMatchObject({ ok: false });
      post({ ...paul, action: 'trackDelete', id: 'sortie-2' });
      post({ ...paul, action: 'trackDelete', id: 'sortie-1' });
      expect(post({ ...admin, station: 'sb', action: 'tracks' }).tracks).toEqual(['sortie-1', 'sortie-2']);
      expect(post({ ...admin, station: 'sb', action: 'track', id: 'sortie-1' }).data).toBe('admin');
    });

    it('changer les accès, mettre en pause, nouveau mot de passe, supprimer', () => {
      const { post } = withPaul(['tracker']);
      const save = (account: object) => post({ ...admin, action: 'userSave', account: { id: 'paul', ...account } });
      const login = (key = 'neige-fraiche') => post({ action: 'login', id: 'paul', key });
      save({ rights: ['game'] });
      expect(login()).toMatchObject({ ok: true, name: 'Paul D.', rights: ['game'] });
      expect(post({ ...paul, action: 'tracks' })).toMatchObject({ ok: false });
      save({ active: false });
      expect(login()).toMatchObject({ ok: false });
      expect(post({ ...paul, action: 'current' })).toMatchObject({ ok: false });
      save({ active: true, password: 'poudreuse-2027' });
      expect(login()).toMatchObject({ ok: false });
      expect(login('poudreuse-2027')).toMatchObject({ ok: true, rights: ['game'] });
      expect(post({ ...admin, action: 'userDelete', id: 'paul' })).toMatchObject({ ok: true, users: [] });
      expect(login('poudreuse-2027')).toMatchObject({ ok: false });
    });
  });
});
