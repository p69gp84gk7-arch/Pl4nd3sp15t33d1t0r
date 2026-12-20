/**
 * Le script Apps Script du tableur, exécuté avec un faux Google Sheet.
 */
import src from '../docs/registre-google-sheet.gs?raw';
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
    { formatDate: (d: Date) => d.toISOString() },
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
    expect(post({ ...base, rows: [row('a'), row('b')] })).toEqual({ ok: true, added: 2, version: 4 });
    // Renvoi (réponse perdue) : les lignes déjà notées ne sont pas répétées.
    expect(post({ ...base, rows: [row('b'), row('c')] })).toEqual({ ok: true, added: 1, version: 4 });
    const reg = sheets.get('Registre')!;
    expect(reg.getLastRow()).toBe(4);
    expect(reg.rows.map((r) => r[3])).toEqual(['Identifiant', 'a', 'b', 'c']);
  });

  it('garde l’état et le plan, même très longs, et les rend en lecture', () => {
    const { post, get, sheets } = load();
    const state = JSON.stringify({ updated: 5, targets: { x: { status: 'open' } } });
    post({ key: 'changez-moi', action: 'log', station: 'sb', columns, rows: [], state, table: [{ name: 'A', type: 'Piste bleue', sector: 'Céciré', status: 'Ouverte', since: '08:00', note: '' }] });
    const plan = `=+${'H4sI'.repeat(30000)}`; // 120 002 caractères : 3 morceaux
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true, version: 4 });
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true, version: 4 });
    expect(get({ station: 'sb', what: 'state' })).toEqual({ ok: true, state, version: 4 });
    expect(get({ station: 'sb', what: 'plan' })).toEqual({ ok: true, plan, version: 4 });
    expect(get({ station: 'autre', what: 'plan' })).toEqual({ ok: true, plan: '', version: 4 });
    // Republier ne fait pas grossir le tableur.
    expect(sheets.get('Données')!.getLastRow()).toBe(1 + 1 + 3);
    expect(sheets.get('État sb')!.rows[1]).toEqual(['A', 'Piste bleue', 'Céciré', 'Ouverte', '08:00', '']);
    expect(sheets.get('État sb')!.backgrounds[1]).toEqual(['#c8e6c9']);
  });

  it('répond au test de liaison avec sa version, sans station', () => {
    const { post, get } = load();
    expect(get({})).toMatchObject({ ok: true, version: 4 });
    expect(post({ key: 'changez-moi', action: 'ping' })).toMatchObject({ ok: true, version: 4 });
    expect(post({ key: 'faux', action: 'ping' })).toMatchObject({ ok: false, error: 'Mot de passe incorrect.' });
  });

  it('vérifie la connexion admin (identifiant et mot de passe)', () => {
    const { post, sheets } = load();
    expect(post({ action: 'login', id: 'admin', key: 'changez-moi' })).toMatchObject({ ok: true, version: 4 });
    // Majuscules et espaces autour de l'identifiant (clavier de téléphone) : acceptés.
    expect(post({ action: 'login', id: ' Admin ', key: 'changez-moi' })).toMatchObject({ ok: true });
    expect(post({ action: 'login', id: 'autre', key: 'changez-moi' })).toEqual({ ok: false, error: 'Identifiant ou mot de passe incorrect.', version: 4 });
    expect(post({ action: 'login', id: 'admin', key: 'faux' })).toEqual({ ok: false, error: 'Identifiant ou mot de passe incorrect.', version: 4 });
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
    expect(sheets.get('Sorties')!.rows[1]).toEqual(['2026-12-19 09:00', '2026-12-19 12:30', 'sb', '3 h 30', '21,4', '4200', '12', '7', '68', '9000', 'sortie-1']);
    expect(post({ ...k, action: 'track', id: 'sortie-1' })).toMatchObject({ ok: true, data: big });
    expect(post({ ...k, action: 'trackDelete', id: 'sortie-1' })).toMatchObject({ ok: true });
    expect(post({ ...k, action: 'tracks' }).tracks).toEqual(['sortie-2']);
    expect(post({ ...k, action: 'track', id: 'sortie-1' })).toMatchObject({ ok: false });
    expect(post({ ...k, action: 'track', id: 'sortie-2' })).toMatchObject({ ok: true, data: 'petite' });
    expect(sheets.get('Sorties (données)')!.getLastRow()).toBe(2);
    expect(post({ key: 'faux', station: 'sb', action: 'tracks' })).toMatchObject({ ok: false });
  });
});
