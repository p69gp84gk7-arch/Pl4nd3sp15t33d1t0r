/**
 * Sans réseau : le registre en CSV (aller et retour), la mise d'accord de l'état des pistes
 * entre deux appareils, et les fichiers de la version Windows.
 */
import { describe, expect, it } from 'vitest';
import { BackupFiles, inFolder, logFiles } from '../src/bureau/backupFiles';
import type { SaveResult } from '../src/bureau/bridge';
import { changedHere } from '../src/ops/cloudSync';
import { decodeCsv, parseCsv, toCsv } from '../src/ops/csv';
import { logToBackup, readLogBackup, replayLog } from '../src/ops/logBackup';
import { mergeOps, sameOps } from '../src/ops/mergeOps';
import { emptyOps, type LogEntry, logToCsv, newLogId, type OpsState, type TargetState } from '../src/ops/status';
import { chipText, PATIENCE } from '../src/ui/syncChip';

const T = Date.UTC(2026, 11, 28, 8, 30, 15, 250);
const line = (t: number, more: Partial<LogEntry> = {}): LogEntry => ({
  id: newLogId(t),
  t,
  station: 'superbagneres',
  key: 'piste:la laurade',
  name: 'La Laurade',
  type: 'Piste rouge',
  action: 'status',
  from: 'closed',
  to: 'open',
  who: 'Pisteur',
  ...more,
});

describe('CSV', () => {
  it('relit ce qu’il écrit, même avec des guillemets, des « ; » et des retours à la ligne', () => {
    const rows = [['a', 'b;c', 'd "e"'], ['1', 'deux\nlignes', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it('accepte les autres séparateurs et l’ancien codage de Windows', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(decodeCsv(new Uint8Array([0x46, 0x65, 0x72, 0x6d, 0xe9, 0x65]))).toBe('Fermée');
  });
});

describe('registre en CSV', () => {
  it('garde tout : statut, remarque, heure exacte, envoyé ou non', () => {
    const list = [line(T, { synced: true, note: 'Vent ; brouillard' }), line(T + 1000, { action: 'note', from: 'a', to: 'b "c"', who: undefined })];
    const back = readLogBackup(logToBackup(list));
    expect(back.skipped).toBe(0);
    expect(back.entries).toEqual(list.map((e) => JSON.parse(JSON.stringify(e))));
  });
  it('relit aussi le CSV téléchargé depuis le registre (sans repère : à retrouver par le nom)', () => {
    const { entries } = readLogBackup(logToCsv([line(T)]));
    expect(entries[0]).toMatchObject({ t: T, to: 'open', key: '' });
    expect(entries[0].synced).toBeUndefined();
  });
  it('laisse de côté les lignes illisibles, refuse un autre fichier', () => {
    const csv = logToBackup([line(T)]) + 'n’importe quoi;;;\r\n';
    expect(readLogBackup(csv)).toMatchObject({ entries: [{ t: T }], skipped: 1 });
    expect(() => readLogBackup('Nom;Âge\nX;3')).toThrow(/registre des pistes/);
  });
  it('rejoue les statuts plus récents que ceux de l’appareil, et eux seuls', () => {
    const state: OpsState = { ...emptyOps(), updated: T, targets: { a: { status: 'closed', since: T }, b: { status: 'open', since: T + 9000, note: 'x' } } };
    const next = replayLog(state, [line(T + 5000, { key: 'a' }), line(T + 5000, { key: 'b', to: 'closed' })])!;
    expect(next.targets.a).toEqual({ status: 'open', since: T + 5000 });
    expect(next.targets.b).toEqual(state.targets.b);
    expect(next.updated).toBe(T + 5000);
    expect(replayLog(next, [line(T + 5000, { key: 'a' })])).toBeUndefined();
  });
});

describe('état des pistes changé sur deux appareils', () => {
  const st = (updated: number, targets: Record<string, TargetState>, more: Partial<OpsState> = {}): OpsState => ({ ...emptyOps(), updated, targets, ...more });
  const closed = (since = 0): TargetState => ({ status: 'closed', since });
  const open = (since: number, more: Partial<TargetState> = {}): TargetState => ({ status: 'open', since, ...more });
  const base = st(10, { a: closed(), b: closed(), c: open(5, { note: 'dure' }) });

  it('garde les changements des deux côtés', () => {
    const here = st(20, { a: open(20), b: closed(), c: open(5, { note: 'dure' }) });
    const there = st(30, { a: closed(), b: open(30), c: open(5) }, { labels: true });
    const m = mergeOps(base, here, there);
    expect(m.targets).toEqual({ a: open(20), b: open(30), c: open(5) });
    expect(m.labels).toBe(true);
    expect(m.updated).toBe(31);
    // Et dans l'autre sens : le résultat est le même.
    expect(sameOps(m, mergeOps(base, there, here))).toBe(true);
  });
  it('la même piste changée des deux côtés : le plus récent', () => {
    const m = mergeOps(base, st(40, { ...base.targets, a: { status: 'partial', since: 40 } }), st(30, { ...base.targets, a: open(30) }));
    expect(m.targets.a).toEqual({ status: 'partial', since: 40 });
  });
  it('rien changé ici : l’état du tableur, tel quel', () => {
    const there = st(30, { a: open(30), b: closed() });
    const m = mergeOps(base, base, there);
    expect(sameOps(m, there)).toBe(true);
    expect(m.updated).toBe(30);
  });
  it('première fois (pas d’état commun) : le statut le plus récent de chaque piste', () => {
    const m = mergeOps(undefined, st(20, { a: open(20), b: closed(1) }), st(30, { a: closed(3), b: open(30, { bubble: false }) }));
    expect(m.targets).toEqual({ a: open(20), b: open(30, { bubble: false }) });
  });
});

describe('ce qui attend', () => {
  it('le plan a-t-il changé depuis le dernier envoi ?', () => {
    expect(changedHere(undefined, undefined)).toBe(false);
    expect(changedHere(T, undefined)).toBe(true);
    expect(changedHere(T, { id: 'x', at: T })).toBe(false);
    expect(changedHere(T + 60_000, { id: 'x', at: T })).toBe(true);
  });
  it('la pastille ne se montre que s’il y a quelque chose à savoir', () => {
    const none = { lines: 0, plan: false, tracks: 0 };
    const some = { lines: 2, plan: true, tracks: 0 };
    expect(chipText(none, true, 0)).toBeUndefined();
    expect(chipText(some, true, 1000)).toBeUndefined();
    expect(chipText(some, true, PATIENCE + 1)).toBe('3 à envoyer');
    expect(chipText(none, false, 0)).toBe('Hors réseau');
    expect(chipText(some, false, 0)).toBe('Hors réseau · 3 à envoyer');
  });
});

describe('fichiers de la version Windows', () => {
  function setup(entries: LogEntry[] = []) {
    const disk = new Map<string, string>();
    const locked = new Set<string>();
    const bureau = {
      save: async (n: string, c: string): Promise<SaveResult> => (locked.has(n) ? { ok: false, busy: true } : (disk.set(n, c), { ok: true })),
      read: async (n: string) => (disk.has(n) ? new TextEncoder().encode(disk.get(n)!) : undefined),
      list: async () => [...disk.keys()],
    };
    const files = new BackupFiles(bureau, {
      station: () => 'superbagneres',
      entries: async () => entries,
      importLog: async (csv) => {
        const known = new Set(entries.map((e) => e.id));
        const fresh = readLogBackup(csv).entries.filter((e) => !known.has(e.id));
        entries.push(...fresh);
        return { added: fresh.length };
      },
      state: () => [{ name: 'La Laurade', type: 'Piste rouge', sector: '', status: 'Ouverte', since: '', note: '' }],
      tracks: async () => [],
      plan: () => '{"plan":1}',
    });
    return { disk, locked, files, entries, bureau };
  }
  const FILE = 'registre-superbagneres-2026-12.csv';

  it('un registre par mois', () => {
    expect([...logFiles('s', [line(T), line(T + 40 * 86_400_000)]).keys()]).toEqual(['registre-s-2026-12.csv', 'registre-s-2027-02.csv']);
  });
  it('écrit le registre, l’état et le plan', async () => {
    const { files, disk } = setup([line(T)]);
    files.touch('log', 'state', 'plan', 'tracks');
    await files.flush();
    expect([...disk.keys()].sort()).toEqual(['etat-des-pistes-superbagneres.csv', 'plan-superbagneres.json', expect.stringMatching(/^plans\/plan-superbagneres-\d{4}-\d\d-\d\d\.json$/), FILE]);
    expect(disk.get(FILE)).toContain(';non;');
  });
  it('fichier ouvert dans Excel : signalé, puis écrit dès qu’il est libre', async () => {
    const { files, disk, locked } = setup([line(T)]);
    locked.add(FILE);
    files.touch('log');
    await files.flush();
    expect(files.busy.has(FILE)).toBe(true);
    locked.clear();
    await files.flush();
    expect(files.busy.size).toBe(0);
    expect(disk.has(FILE)).toBe(true);
  });
  it('ne perd pas les lignes que seul le fichier contient', async () => {
    const { files, disk, entries } = setup([line(T + 1000)]);
    disk.set(FILE, logToBackup([line(T, { name: 'Venue d’un autre PC' })]));
    files.touch('log');
    await files.flush();
    expect(entries).toHaveLength(2);
    expect(disk.get(FILE)).toContain('Venue d’un autre PC');
  });
  it('mémoire effacée : reprend les registres du dossier', async () => {
    const { files, disk, entries } = setup();
    disk.set(FILE, logToBackup([line(T)]));
    disk.set('registre-autre-2026-12.csv', logToBackup([line(T + 5, { station: 'autre' })]));
    expect(await files.restore()).toBe(1);
    expect(entries).toHaveLength(1);
  });
  it('un dossier par utilisateur', async () => {
    const { bureau, disk } = setup();
    const mine = inFolder(bureau, 'lea');
    await mine.save('sorties.csv', 'x');
    disk.set('sorties.csv', 'admin');
    expect([...disk.keys()]).toContain('lea/sorties.csv');
    expect(await mine.list()).toEqual(['sorties.csv']);
  });
});

describe('fichiers.cjs : la page n’écrit que ses sauvegardes', async () => {
  // @ts-expect-error : module du programme Windows, sans types.
  const { safeName } = (await import('../bureau/files.cjs')) as { safeName(n: unknown): string[] | undefined };
  it('accepte les noms prévus', () => {
    for (const n of ['registre-superbagneres-2026-12.csv', 'plans/plan-superbagneres-2026-12-28.json', 'léa/plans/plan-x-2026-12-28.json']) expect(safeName(n)).toBeTruthy();
  });
  it('refuse tout le reste', () => {
    for (const n of ['../a.csv', 'a/../../b.csv', '/etc/a.csv', 'C:\\a.csv', 'C:a.csv', 'a.exe', 'a.csv.exe', '.cache.csv', 'con.csv', 'a /b.csv', 'a./b.csv', 'a/b/c/d.csv', '', 3, 'a\u0000.csv'])
      expect(safeName(n), String(n)).toBeUndefined();
  });
});
