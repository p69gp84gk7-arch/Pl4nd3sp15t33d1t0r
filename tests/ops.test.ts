import { describe, expect, it, vi } from 'vitest';
import {
  bubbleVisible,
  countStatuses,
  editEntries,
  emptyOps,
  isTracked,
  logToCsv,
  midpoint,
  normalizeOps,
  opsTargets,
  type OpsFeatureLike,
  snapToLines,
  statusOf,
  targetKey,
  trackedTargets,
} from '../src/ops/status';
import { parseScreen, screenUrl } from '../src/ops/screenUrl';
import { isSheetUrl, packPlan, sheetGet, sheetPost, unpackPlan } from '../src/ops/sheet';

const line = (id: string, layer: string, kind: string, coords: number[][], name?: string): OpsFeatureLike => ({
  geometry: { type: 'LineString', coordinates: coords },
  properties: { id, layer, kind, ...(name ? { name } : {}) },
});

describe('pistes suivies', () => {
  const features: OpsFeatureLike[] = [
    line('a1', 'pistes', 'rouge', [[0, 0], [0, 0.001]], 'Les Crêtes'),
    line('a2', 'pistes', 'rouge', [[0, 0.001], [0, 0.004]], 'les cretes'),
    line('b', 'pistes', 'verte', [[1, 0], [1, 0.002]], 'Écureuil'),
    line('c', 'pistes', 'bleue', [[2, 0], [2, 0.002]]),
    line('d', 'activities', 'sled', [[3, 0], [3, 0.002]], 'Luge du Lac'),
    line('e', 'activities', 'nordic', [[4, 0], [4, 0.002]], 'Fond'),
    line('f', 'roads', 'primary', [[5, 0], [5, 0.002]], 'Route'),
    {
      geometry: { type: 'Polygon', coordinates: [[[6, 0], [6.002, 0], [6.002, 0.002], [6, 0.002], [6, 0]]] },
      properties: { id: 'g', layer: 'fun', kind: 'snowpark', name: 'Park' },
    },
    { geometry: { type: 'Point', coordinates: [7, 0] }, properties: { id: 'h', layer: 'fun', kind: 'panorama', name: 'Vue' } },
  ];

  it('regroupe les tronçons homonymes et ne garde que pistes, activités et espaces ludiques', () => {
    const t = opsTargets(features);
    expect(t.map((x) => x.name)).toEqual(['Écureuil', 'Les Crêtes', 'Fond', 'Luge du Lac', 'Park', 'Piste bleue sans nom']);
    const cretes = t.find((x) => x.name === 'Les Crêtes')!;
    expect(cretes.featureIds).toEqual(['a1', 'a2']);
    // La bulle se pose au milieu du plus long tronçon (a2).
    expect(cretes.anchor[1]).toBeCloseTo(0.0025, 6);
    expect(t.find((x) => x.name === 'Park')!.anchor).toEqual([expect.closeTo(6.001, 6), expect.closeTo(0.001, 6)]);
    expect(targetKey(features[0].properties)).toBe(targetKey(features[1].properties));
    expect(targetKey(features[6].properties)).toBeUndefined();
  });

  it('milieu d’une ligne', () => {
    expect(midpoint([[0, 0], [0, 1], [0, 3]])).toEqual([0, 1.5]);
  });

  it('suivies d’office : pistes, luge et espaces qui ont un nom ; les autres s’ajoutent', () => {
    const all = opsTargets(features);
    const s = emptyOps();
    expect(trackedTargets(s, all).map((x) => x.name)).toEqual(['Écureuil', 'Les Crêtes', 'Luge du Lac', 'Park']);
    const fond = all.find((x) => x.name === 'Fond')!;
    const unnamed = all.find((x) => !x.named)!;
    expect(bubbleVisible(s, unnamed)).toBe(false);
    s.targets[fond.key] = { status: 'closed', since: 0, included: true };
    s.targets[unnamed.key] = { status: 'closed', since: 0, included: true };
    s.targets[all[0].key] = { status: 'closed', since: 0, included: false };
    expect(isTracked(s, fond)).toBe(true);
    expect(bubbleVisible(s, unnamed)).toBe(true);
    expect(trackedTargets(s, all).map((x) => x.name)).toEqual(['Les Crêtes', 'Fond', 'Luge du Lac', 'Park', 'Piste bleue sans nom']);
    // Le choix est gardé à la relecture.
    expect(normalizeOps(JSON.parse(JSON.stringify(s))).targets[all[0].key].included).toBe(false);
  });

  it('domaine : les pistes d’une autre station sont écartées', () => {
    const t = opsTargets(features, [0.5, -1, 2.5, 1]);
    expect(t.map((x) => x.name)).toEqual(['Écureuil', 'Piste bleue sans nom']);
  });

  it('la bulle glisse le long du tracé', () => {
    const geoms = [features[0].geometry, features[1].geometry];
    const p = snapToLines(geoms, [0.001, 0.002]);
    expect(p[0]).toBeCloseTo(0, 9);
    expect(p[1]).toBeCloseTo(0.002, 9);
    // Au-delà du bout : le dernier point.
    expect(snapToLines(geoms, [0, 0.01])).toEqual([0, 0.004]);
    // Une zone : pas de ligne, la bulle reste où on la lâche.
    expect(snapToLines([features[7].geometry], [6.5, 0.5])).toEqual([6.5, 0.5]);
  });

  it('statuts : fermée par défaut, comptes, bulles des tronçons sans nom masquées', () => {
    const t = trackedTargets(emptyOps(), opsTargets(features)).concat(opsTargets(features).filter((x) => !x.named));
    const s = emptyOps();
    s.targets[t[0].key] = { status: 'open', since: 1 };
    s.targets[t[1].key] = { status: 'partial', since: 1 };
    expect(statusOf(s, t[2].key)).toBe('closed');
    expect(countStatuses(s, t)).toEqual({ open: 1, partial: 1, opening: 0, closed: 3 });
    expect(bubbleVisible(s, t[4])).toBe(false);
    expect(bubbleVisible(s, t[0])).toBe(true);
  });

  it('relit un état en écartant le reste', () => {
    const s = normalizeOps({
      size: 99,
      labels: true,
      targets: { a: { status: 'opening', since: 5, at: [1, 2], note: ' x ' }, b: { status: 'bizarre' }, c: null },
    });
    expect(s.size).toBe(3);
    expect(s.labels).toBe(true);
    expect(s.show).toBe(true);
    expect(Object.keys(s.targets)).toEqual(['a']);
    expect(s.targets.a).toMatchObject({ status: 'opening', since: 5, at: [1, 2] });
  });
});

describe('registre', () => {
  const base = { station: 'sb', t: Date.UTC(2026, 11, 18, 8, 30), who: 'Léa' };
  const a = line('a', 'pistes', 'bleue', [[0, 0], [0, 1]], 'Ancien');

  it('note les modifications de pistes faites dans l’éditeur', () => {
    const b = { ...a, properties: { ...a.properties, name: 'Nouveau', kind: 'rouge' }, geometry: { type: 'LineString' as const, coordinates: [[0, 0], [0, 2]] } };
    const e = editEntries(
      [
        { before: a, after: b },
        { before: null, after: a },
        { before: a, after: null },
        { before: null, after: line('r', 'roads', 'primary', [[0, 0], [1, 1]], 'Route') },
      ],
      base,
    );
    expect(e.map((x) => [x.action, x.from, x.to])).toEqual([
      ['rename', 'Ancien', 'Nouveau'],
      ['kind', 'Piste bleue', 'Piste rouge'],
      ['trace', undefined, undefined],
      ['create', undefined, undefined],
      ['delete', undefined, undefined],
    ]);
    expect(e[0]).toMatchObject({ station: 'sb', who: 'Léa', name: 'Nouveau' });
  });

  it('fichier CSV lisible par Excel', () => {
    const csv = logToCsv([
      { id: 'z', t: base.t + 1000, station: 'sb', key: 'k', name: 'Les "Crêtes"', type: 'Piste rouge', action: 'note', to: 'bosses; verglas' },
      { id: 'y', t: base.t, station: 'sb', key: 'k', name: 'Écureuil', type: 'Piste verte', action: 'status', from: 'closed', to: 'open', who: 'Léa' },
    ]);
    expect(csv.startsWith('\uFEFFDate;Heure;Station;Piste')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(';Écureuil;Piste verte;Statut;Fermée;Ouverte;;Léa;y');
    expect(lines[2]).toContain(';"Les ""Crêtes""";Piste rouge;Remarque;;"bosses; verglas";');
  });
});

describe('écrans de diffusion', () => {
  it('adresse aller-retour', () => {
    const url = screenUrl('https://exemple.fr/app/?x=1#16/1/2', {
      name: 'Front de neige',
      station: 'superbagneres',
      camera: { center: [0.591234567, 42.7612345], zoom: 14.567, bearing: 20.04, pitch: 55, view3d: true },
      bubbles: true,
      labels: false,
      list: true,
      back: 60,
      sheet: 'https://script.google.com/macros/s/abc/exec',
    });
    expect(url.startsWith('https://exemple.fr/app/?ecran=Front+de+neige&station=superbagneres&c=0.59123%2C42.76123%2C14.57%2C20%2C55%2C1')).toBe(true);
    const o = parseScreen(new URL(url).search)!;
    expect(o).toMatchObject({ name: 'Front de neige', station: 'superbagneres', bubbles: true, labels: false, list: true, back: 60 });
    expect(o.camera).toEqual({ center: [0.59123, 42.76123], zoom: 14.57, bearing: 20, pitch: 55, view3d: true });
    expect(o.sheet).toBe('https://script.google.com/macros/s/abc/exec');
    expect(parseScreen('?station=x')).toBeUndefined();
    expect(parseScreen('?ecran=&bulles=0&retour=0')).toMatchObject({ name: 'Écran', bubbles: false, back: 0 });
  });
});

describe('tableur', () => {
  it('n’accepte que les adresses de scripts Google', () => {
    expect(isSheetUrl('https://script.google.com/macros/s/abc/exec')).toBe(true);
    expect(isSheetUrl('http://script.google.com/macros/s/abc/exec')).toBe(false);
    expect(isSheetUrl('https://exemple.fr/exec')).toBe(false);
    expect(isSheetUrl('n’importe quoi')).toBe(false);
  });

  it('plan compressé aller-retour', () => {
    const project = { features: Array.from({ length: 500 }, (_, i) => ({ id: i, name: 'Piste é' })) };
    const packed = packPlan(project);
    expect(packed.length).toBeLessThan(JSON.stringify(project).length / 5);
    expect(unpackPlan(packed)).toEqual(project);
  });

  it('envoi en text/plain avec le mot de passe, erreurs claires', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ ok: true, added: 1 })));
    const r = await sheetPost({ url: 'https://script.google.com/x/exec', key: 'secret' }, { action: 'log' }, fetchFn as unknown as typeof fetch);
    expect(r.added).toBe(1);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({ 'Content-Type': 'text/plain;charset=utf-8' });
    expect(JSON.parse(init.body as string)).toEqual({ action: 'log', key: 'secret' });

    const refused = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'Mot de passe incorrect.' })));
    await expect(sheetPost({ url: 'u', key: '' }, {}, refused as unknown as typeof fetch)).rejects.toThrow('Mot de passe incorrect.');
    const html = vi.fn(async () => new Response('<html>Connexion</html>'));
    await expect(sheetGet('https://script.google.com/x/exec', { station: 'sb' }, html as unknown as typeof fetch)).rejects.toThrow('Tout le monde');
  });
});

describe('page du registre', () => {
  it('filtre par dates, piste, type d’événement et opérateur', async () => {
    const { filterEntries } = await import('../src/ops/registerPage');
    const t = (d: string) => new Date(`${d}T10:00`).getTime();
    const base = { station: 'sb', key: 'k', type: 'Piste rouge' };
    const entries = [
      { ...base, id: '1', t: t('2026-12-17'), name: 'Écureuil', action: 'status' as const, from: 'closed', to: 'open', who: 'Léa' },
      { ...base, id: '2', t: t('2026-12-18'), name: 'Faucon', action: 'note' as const, to: 'verglas', who: 'Paul' },
      { ...base, id: '3', t: t('2026-12-18') + 60_000, name: 'Faucon', action: 'trace' as const },
      { ...base, id: '4', t: t('2026-12-19'), name: 'Lac', action: 'status' as const, from: 'open', to: 'closed', who: 'Léa' },
    ];
    const f = { from: '', to: '', text: '', action: '', who: '' };
    expect(filterEntries(entries, f).map((e) => e.id)).toEqual(['4', '3', '2', '1']);
    expect(filterEntries(entries, { ...f, from: '2026-12-18', to: '2026-12-18' }).map((e) => e.id)).toEqual(['3', '2']);
    expect(filterEntries(entries, { ...f, text: 'ecureuil' }).map((e) => e.id)).toEqual(['1']);
    expect(filterEntries(entries, { ...f, text: 'VERGLAS' }).map((e) => e.id)).toEqual(['2']);
    expect(filterEntries(entries, { ...f, action: 'status' }).map((e) => e.id)).toEqual(['4', '1']);
    expect(filterEntries(entries, { ...f, action: 'edit' }).map((e) => e.id)).toEqual(['3']);
    expect(filterEntries(entries, { ...f, who: 'Léa', action: 'status', from: '2026-12-19' }).map((e) => e.id)).toEqual(['4']);
  });
});

describe('registre : une seule ligne par piste', () => {
  it('plusieurs tronçons renommés d’un coup ne donnent qu’une ligne', () => {
    const a = line('a', 'pistes', 'bleue', [[0, 0], [0, 1]], 'Ancien');
    const b = line('b', 'pistes', 'bleue', [[0, 1], [0, 2]], 'Ancien');
    const rn = (f: OpsFeatureLike) => ({ ...f, properties: { ...f.properties, name: 'Nouveau' } });
    const e = editEntries([{ before: a, after: rn(a) }, { before: b, after: rn(b) }], { station: 'sb', t: 1 });
    expect(e.map((x) => [x.action, x.from, x.to])).toEqual([['rename', 'Ancien', 'Nouveau']]);
  });

  it('seules les pistes suivies sont notées (un nouveau tracé l’est toujours)', () => {
    const a = line('a', 'pistes', 'bleue', [[0, 0], [0, 1]], 'Suivie');
    const b = line('b', 'activities', 'nordic', [[0, 1], [0, 2]], 'Pas suivie');
    const c = line('c', 'pistes', 'rouge', [[0, 1], [0, 2]], 'Nouvelle');
    const moved = (f: OpsFeatureLike) => ({ ...f, geometry: { type: 'LineString' as const, coordinates: [[0, 0], [1, 1]] } });
    const followed = (key: string) => key === targetKey(a.properties);
    const e = editEntries([{ before: a, after: moved(a) }, { before: b, after: moved(b) }, { before: null, after: c }], { station: 'sb', t: 1, followed });
    expect(e.map((x) => [x.name, x.action])).toEqual([
      ['Suivie', 'trace'],
      ['Nouvelle', 'create'],
    ]);
  });
});
