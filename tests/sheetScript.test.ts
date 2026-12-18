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
    `${src}\nreturn { doPost, doGet };`,
  )(
    { getActiveSpreadsheet: () => ss },
    { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    { createTextOutput: (t: string) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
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
    expect(post({ ...base, rows: [row('a'), row('b')] })).toEqual({ ok: true, added: 2 });
    // Renvoi (réponse perdue) : les lignes déjà notées ne sont pas répétées.
    expect(post({ ...base, rows: [row('b'), row('c')] })).toEqual({ ok: true, added: 1 });
    const reg = sheets.get('Registre')!;
    expect(reg.getLastRow()).toBe(4);
    expect(reg.rows.map((r) => r[3])).toEqual(['Identifiant', 'a', 'b', 'c']);
  });

  it('garde l’état et le plan, même très longs, et les rend en lecture', () => {
    const { post, get, sheets } = load();
    const state = JSON.stringify({ updated: 5, targets: { x: { status: 'open' } } });
    post({ key: 'changez-moi', action: 'log', station: 'sb', columns, rows: [], state, table: [{ name: 'A', type: 'Piste bleue', status: 'Ouverte', since: '08:00', note: '' }] });
    const plan = `=+${'H4sI'.repeat(30000)}`; // 120 002 caractères : 3 morceaux
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true });
    expect(post({ key: 'changez-moi', action: 'plan', station: 'sb', plan })).toEqual({ ok: true });
    expect(get({ station: 'sb', what: 'state' })).toEqual({ ok: true, state });
    expect(get({ station: 'sb', what: 'plan' })).toEqual({ ok: true, plan });
    expect(get({ station: 'autre', what: 'plan' })).toEqual({ ok: true, plan: '' });
    // Republier ne fait pas grossir le tableur.
    expect(sheets.get('Données')!.getLastRow()).toBe(1 + 1 + 3);
    expect(sheets.get('État sb')!.rows[1]).toEqual(['A', 'Piste bleue', 'Ouverte', '08:00', '']);
    expect(sheets.get('État sb')!.backgrounds[1]).toEqual(['#c8e6c9']);
  });
});
