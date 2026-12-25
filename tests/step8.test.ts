/**
 * Remontées suivies, secteurs, pastilles supplémentaires, mise en page des écrans,
 * test de la liaison au tableur, plan des secteurs.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  bySector,
  emptyOps,
  extraSpot,
  listSections,
  normalizeOps,
  openPercent,
  opsTargets,
  type OpsFeatureLike,
  pointAt,
  sectorNames,
  sectorsOf,
  statusLabel,
  trackedTargets,
} from '../src/ops/status';
import { decodeLayout, defaultLayout, encodeLayout, normalizeLayout } from '../src/ops/screenLayout';
import { parseScreen, screenUrl } from '../src/ops/screenUrl';
import { diagnoseSheet, OldScript, sheetCurrent, sheetSave, sheetUrlProblem, unpackPlan } from '../src/ops/sheet';
import { orderAcross, panoramaLayout, splitDomain, viewBox } from '../src/flatten/sectorsPreset';
import { newPiece } from '../src/flatten/page';
import { liftGroupOf } from '../src/osm/categories';
import { classify } from '../src/osm/convert';
import { normalizeLegend } from '../src/map/legend';

const line = (id: string, layer: string, kind: string, coords: number[][], name?: string, extra = {}): OpsFeatureLike => ({
  geometry: { type: 'LineString', coordinates: coords },
  properties: { id, layer, kind, ...(name ? { name } : {}), ...extra },
});
const square = (id: string, x: number, name: string): OpsFeatureLike => ({
  geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] },
  properties: { id, layer: 'skiArea', kind: 'sector', name },
});

describe('remontées et secteurs', () => {
  const features: OpsFeatureLike[] = [
    square('s1', 0, 'Céciré'),
    square('s2', 1, 'Lac'),
    line('p1', 'pistes', 'rouge', [[0.5, 0.2], [0.5, 0.4]], 'Les Crêtes'),
    line('p2', 'pistes', 'debutant', [[0.6, 0.2], [0.6, 0.3]], 'Jardin des neiges'),
    line('l1', 'lifts', 'chair_lift', [[1.5, 0.2], [1.5, 0.6]], 'TS du Lac', { seats: 4 }),
    line('l2', 'lifts', 'platter', [[0.2, 0.2], [0.2, 0.6]], 'TK Céciré'),
    line('l3', 'lifts', 'gondola', [[3, 0.2], [3, 0.6]], 'Télécabine'),
    { geometry: { type: 'Point', coordinates: [1.5, 0.2] }, properties: { id: 'st', layer: 'lifts', kind: 'station', name: 'Gare' } },
  ];

  it('les remontées sont suivies (pas les gares), rangées par type, avec leurs places', () => {
    const t = opsTargets(features);
    const lifts = t.filter((x) => x.family === 'remontee');
    expect(lifts.map((x) => x.name)).toEqual(['Télécabine', 'TS du Lac', 'TK Céciré']);
    expect(lifts.map((x) => x.liftGroup)).toEqual(['telecabine', 'telesiege', 'teleski']);
    expect(lifts[1].seats).toBe(4);
    expect(t.some((x) => x.name === 'Gare')).toBe(false);
    expect(trackedTargets(emptyOps(), t)).toHaveLength(5);
    expect(liftGroupOf('magic_carpet')).toBe('tapis');
    expect(statusLabel('open', 'remontee')).toBe('Ouvert');
    expect(statusLabel('closed', 'piste')).toBe('Fermée');
  });

  it('l’espace débutant compte comme une piste (verte)', () => {
    const t = opsTargets(features).find((x) => x.name === 'Jardin des neiges')!;
    expect(t.family).toBe('piste');
    expect(t.kindLabel).toBe('Espace débutant');
  });

  it('chaque piste et remontée connaît son secteur ; pourcentage par secteur', () => {
    const t = opsTargets(features);
    expect(sectorsOf(features).map((s) => s.name)).toEqual(['Céciré', 'Lac']);
    expect(t.find((x) => x.name === 'Les Crêtes')!.sector).toBe('Céciré');
    expect(t.find((x) => x.name === 'TS du Lac')!.sector).toBe('Lac');
    expect(t.find((x) => x.name === 'Télécabine')!.sector).toBeUndefined();
    const s = emptyOps();
    s.targets[t.find((x) => x.name === 'Les Crêtes')!.key] = { status: 'open', since: 1 };
    s.targets[t.find((x) => x.name === 'TK Céciré')!.key] = { status: 'partial', since: 1 };
    const groups = bySector(t);
    expect(groups.map((g) => g.sector)).toEqual(['Céciré', 'Lac', 'Hors secteur']);
    expect(openPercent(s, groups[0].targets)).toBe(67);
    expect(openPercent(s, [])).toBe(0);
  });

  it('liste rangée par type ou par secteur', () => {
    const t = opsTargets(features);
    expect(listSections(t, 'type').map((x) => x.title)).toEqual([
      'Pistes de ski',
      'Télécabines et téléphériques',
      'Télésièges',
      'Téléskis',
    ]);
    const bySec = listSections(t, 'secteur');
    expect(bySec.map((x) => x.title)).toEqual(['Céciré', 'Lac', 'Hors secteur']);
    expect(bySec[0].sector).toBe(true);
  });

  it('places par siège lues dans OpenStreetMap', () => {
    const out = classify(
      { aerialway: 'chair_lift', name: 'TS', 'aerialway:occupancy': '6' },
      { type: 'LineString', coordinates: [[0, 0], [0, 1]] },
    );
    expect(out[0].properties).toMatchObject({ layer: 'lifts', kind: 'chair_lift', seats: 6 });
  });
});

describe('plusieurs pastilles sur une piste', () => {
  it('positions le long du plus long tronçon, gardées à la relecture', () => {
    expect(pointAt([[0, 0], [0, 1], [0, 3]], 0.5)).toEqual([0, 1.5]);
    const g = { type: 'LineString' as const, coordinates: [[0, 0], [0, 1]] };
    expect(extraSpot([g], 0, [9, 9])[1]).toBeCloseTo(0.2, 6);
    expect(extraSpot([g], 1, [9, 9])[1]).toBeCloseTo(0.8, 6);
    // Zone : à côté de la bulle.
    const p = extraSpot([], 0, [5, 5]);
    expect(Math.hypot(p[0] - 5, p[1] - 5)).toBeGreaterThan(0);
    const s = normalizeOps({ targets: { a: { status: 'open', since: 1, extra: [[1, 2], 'x', [3, 4]] } } });
    expect(s.targets.a.extra).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});

describe('mise en page des écrans', () => {
  it('aller-retour dans l’adresse, valeurs abîmées corrigées', () => {
    const l = defaultLayout();
    l.blocks.list.x = 50;
    l.list.order = 'secteur';
    const code = encodeLayout(l);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const back = decodeLayout(code)!;
    expect(back.blocks.list.x).toBe(50);
    expect(back.list.order).toBe('secteur');
    expect(decodeLayout('n’importe quoi')).toBeUndefined();
    const n = normalizeLayout({ blocks: { list: { x: 95, w: 30, h: 200, scale: 9 } }, list: { columns: 7 } });
    expect(n.blocks.list).toMatchObject({ x: 70, w: 30, h: 100, scale: 3 });
    expect(n.list.columns).toBe(6);
    expect(defaultLayout(false).blocks.list.show).toBe(false);
    // Colonnes automatiques par défaut, rangement par secteur, choix des pistes listées gardé.
    expect(defaultLayout().list).toMatchObject({ columns: 0, order: 'secteur', hidden: [] });
    const h = decodeLayout(encodeLayout({ ...l, list: { ...l.list, hidden: ['pistes:Lac', 3 as never] } }))!;
    expect(h.list.hidden).toEqual(['pistes:Lac']);
  });

  it('l’adresse de l’écran porte la mise en page et le mode « aménager »', () => {
    const base = {
      name: 'Front de neige',
      station: 'superbagneres',
      camera: { center: [0.59, 42.76] as [number, number], zoom: 14, bearing: 0, pitch: 0, view3d: false },
      bubbles: true,
      labels: false,
      list: true,
      back: 60,
    };
    const u = screenUrl('https://x.org/app/', { ...base, layout: 'abc', edit: true });
    const o = parseScreen(new URL(u).search)!;
    expect(o.layout).toBe('abc');
    expect(o.edit).toBe(true);
    expect(parseScreen(new URL(screenUrl('https://x.org/', base)).search)!.edit).toBeUndefined();
  });
});

describe('liaison au tableur : diagnostic en clair', () => {
  it('reconnaît les mauvaises adresses', () => {
    expect(sheetUrlProblem('https://docs.google.com/spreadsheets/d/abc/edit')).toMatch(/adresse du tableur/);
    expect(sheetUrlProblem('https://script.google.com/macros/s/abc/dev')).toMatch(/\/dev/);
    expect(sheetUrlProblem('https://script.google.com/home/projects/abc/edit')).toMatch(/éditeur/);
    expect(sheetUrlProblem('pas une adresse')).toBeDefined();
    expect(sheetUrlProblem('https://script.google.com/macros/s/abc/exec')).toBeUndefined();
  });

  const cfg = { url: 'https://script.google.com/macros/s/abc/exec', key: 'k' };
  const json = (o: unknown) => new Response(JSON.stringify(o));

  it('accès non ouvert à tout le monde (page de connexion Google)', async () => {
    const f = vi.fn().mockResolvedValue(new Response('<html>Connexion</html>'));
    const steps = await diagnoseSheet(cfg, 'sb', f as unknown as typeof fetch);
    expect(steps.at(-1)).toMatchObject({ ok: false, text: expect.stringMatching(/Tout le monde/) });
  });

  it('Google refuse (réseau / accès)', async () => {
    const f = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const steps = await diagnoseSheet(cfg, 'sb', f as unknown as typeof fetch);
    expect(steps.at(-1)!.ok).toBe(false);
  });

  it('ancien script, mauvais mot de passe, tout bon', async () => {
    const old = vi.fn().mockResolvedValueOnce(json({ ok: true })).mockResolvedValueOnce(json({ ok: false, error: 'Action inconnue.' }));
    expect((await diagnoseSheet(cfg, 'sb', old as unknown as typeof fetch)).at(-1)!.text).toMatch(/ancienne version/);
    const bad = vi
      .fn()
      .mockResolvedValueOnce(json({ ok: true, version: 2 }))
      .mockResolvedValueOnce(json({ ok: false, error: 'Mot de passe incorrect.', version: 2 }));
    expect((await diagnoseSheet(cfg, 'sb', bad as unknown as typeof fetch)).at(-1)!.text).toMatch(/Mot de passe refusé/);
    const v2 = vi.fn().mockResolvedValueOnce(json({ ok: true, version: 2 })).mockResolvedValueOnce(json({ ok: true, version: 2 }));
    expect((await diagnoseSheet(cfg, 'sb', v2 as unknown as typeof fetch)).at(-1)!.text).toMatch(/identifiant admin/);
    const v3 = vi.fn().mockResolvedValueOnce(json({ ok: true, version: 3 })).mockResolvedValueOnce(json({ ok: true, version: 3 }));
    expect((await diagnoseSheet(cfg, 'sb', v3 as unknown as typeof fetch)).at(-1)!.text).toMatch(/toutes les 5 minutes/);
    const v4 = vi.fn().mockResolvedValueOnce(json({ ok: true, version: 4 })).mockResolvedValueOnce(json({ ok: true, version: 4 }));
    expect((await diagnoseSheet(cfg, 'sb', v4 as unknown as typeof fetch)).at(-1)!.text).toMatch(/créer d’utilisateurs/);
    const good = vi.fn().mockResolvedValueOnce(json({ ok: true, version: 5 })).mockResolvedValueOnce(json({ ok: true, version: 5 }));
    const steps = await diagnoseSheet(cfg, 'sb', good as unknown as typeof fetch);
    expect(steps.every((s) => s.ok)).toBe(true);
    // Le mot de passe part dans le corps du message, pas dans l'adresse.
    expect(String(good.mock.calls[1][0])).not.toContain('k');
    expect(JSON.parse(good.mock.calls[1][1].body)).toMatchObject({ action: 'ping', key: 'k' });
  });
});

describe('réglages mémorisés', () => {
  it('calques cochés et intensités gardés avec la légende', () => {
    const l = normalizeLegend({ calques: { forest: false, pistes: true, bad: 'x' }, intensities: { shading: 0.4, x: 7 } });
    expect(l.calques).toEqual({ forest: false, pistes: true });
    expect(l.intensities).toEqual({ shading: 0.4, x: 1 });
    expect(normalizeLegend({}).calques).toBeUndefined();
  });
});

describe('plan des secteurs (impression)', () => {
  const secs = [
    { name: 'Est', bbox: [2, 0, 3, 1] as [number, number, number, number] },
    { name: 'Ouest', bbox: [0, 0, 1, 1] as [number, number, number, number] },
    { name: 'Centre', bbox: [1, 0, 2, 1] as [number, number, number, number] },
  ];
  it('ordre de gauche à droite selon la direction du regard', () => {
    expect(orderAcross(secs, 0).map((s) => s.name)).toEqual(['Ouest', 'Centre', 'Est']);
    // En regardant vers le sud, l'ouest est à droite.
    expect(orderAcross(secs, 180).map((s) => s.name)).toEqual(['Est', 'Centre', 'Ouest']);
    const parts = splitDomain([0, 0, 3, 1], 3, 0);
    expect(parts.map((p) => p.bbox[0])).toEqual([0, 1, 2]);
    expect(parts.map((p) => p.name)).toEqual(['Secteur 1', 'Secteur 2', 'Secteur 3']);
    // Regard vers le sud : la profondeur (nord-sud) est réduite de moitié, la largeur gardée.
    const v = viewBox([0, 0, 2, 2], 180);
    expect(v[0]).toBeCloseTo(0);
    expect(v[2]).toBeCloseTo(2);
    expect(v[1]).toBeCloseTo(0.5);
    expect(v[3]).toBeCloseTo(1.5);
  });

  it('vues côte à côte, en éventail, sans sortir de la page', () => {
    const pieces = [0, 1, 2].map((i) => newPiece(`V${i}`, 0.6, 0.7, i));
    panoramaLayout(pieces, 0.7);
    expect(pieces.map((p) => p.x)).toEqual([1 / 6, 0.5, 5 / 6]);
    expect(pieces[0].rotation).toBeLessThan(0);
    expect(pieces[1].rotation).toBe(0);
    expect(pieces[2].rotation).toBeGreaterThan(0);
    for (const p of pieces) expect(p.width * p.aspect).toBeLessThan(0.7);
  });
});

describe('secteurs préréglés (Téchous, Lac, Céciré)', () => {
  const seeds = [
    { name: 'Téchous', lifts: ['Téchous'] },
    { name: 'Lac', lifts: ['Lac'] },
    { name: 'Céciré', lifts: ['Céciré Express'] },
  ];
  const features: OpsFeatureLike[] = [
    line('l1', 'lifts', 'platter', [[10, 0], [10, 1]], 'Techous'),
    line('l2', 'lifts', 'chair_lift', [[5, 0], [5, 1]], 'Lac'),
    line('l3', 'lifts', 'chair_lift', [[0, 0], [0, 1]], 'Céciré express'),
    line('p1', 'pistes', 'blue', [[9, 0], [9, 1]], 'Coumes'),
    line('p2', 'pistes', 'red', [[4.5, 0], [4.5, 1]], 'Sarnailles'),
    line('p3', 'pistes', 'black', [[1, 0], [1, 1]], 'Gouron'),
    line('p4', 'pistes', 'green', [[1, 0], [1, 1]], 'Biches', { sector: 'Lac' }),
  ];
  it('chaque piste va dans le secteur de la remontée la plus proche, dans l’ordre de la station', () => {
    const t = opsTargets(features, undefined, seeds);
    const sec = (n: string) => t.find((x) => x.name === n)?.sector;
    expect([sec('Coumes'), sec('Sarnailles'), sec('Gouron'), sec('Techous')]).toEqual(['Téchous', 'Lac', 'Céciré', 'Téchous']);
    // Choisi à la main dans la fiche : passe avant le calcul.
    expect(sec('Biches')).toBe('Lac');
    expect(bySector(t).map((g) => g.sector)).toEqual(['Téchous', 'Lac', 'Céciré']);
    expect(sectorNames(features, seeds)).toEqual(['Téchous', 'Lac', 'Céciré']);
  });
  it('une zone « Secteur » dessinée passe avant les secteurs préréglés', () => {
    const t = opsTargets([...features, square('s', 8.5, 'Plateau')], undefined, seeds);
    expect(t.find((x) => x.name === 'Coumes')?.sector).toBe('Plateau');
  });
  it('taille des bulles des remontées réglée à part', () => {
    expect(normalizeOps({ size: 2 }).liftSize).toBe(2);
    expect(normalizeOps({ size: 2, liftSize: 0.6 }).liftSize).toBe(0.6);
    expect(normalizeOps({ liftSize: 99 }).liftSize).toBe(3);
  });
});

describe('enregistrement à chaque modification', () => {
  const cfg = { url: 'https://script.google.com/macros/s/x/exec', key: 'k' };
  const json = (o: unknown) => new Response(JSON.stringify(o));
  it('envoie le projet avec la version de départ, et lit le projet actuel', async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ ok: true, id: '2026-12-19T10:00:00.000Z-ab', version: 4 }));
    const id = await sheetSave(cfg, 'sb', { features: [] }, { who: 'Jo', count: 2, base: 'b1' }, f as unknown as typeof fetch);
    expect(id).toBe('2026-12-19T10:00:00.000Z-ab');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({ action: 'save', station: 'sb', who: 'Jo', count: 2, base: 'b1', key: 'k' });
    expect(unpackPlan(body.data)).toEqual({ features: [] });
    const cur = vi.fn().mockResolvedValueOnce(json({ ok: true, current: { id: 'x', date: 'd', who: '', count: 1, size: 1 }, version: 4 }));
    expect(await sheetCurrent(cfg, 'sb', cur as unknown as typeof fetch)).toMatchObject({ id: 'x' });
    const none = vi.fn().mockResolvedValueOnce(json({ ok: true, current: null, version: 4 }));
    expect(await sheetCurrent(cfg, 'sb', none as unknown as typeof fetch)).toBeUndefined();
  });
  it('reconnaît un script trop ancien', async () => {
    const old = vi.fn(async () => json({ ok: false, error: 'Action inconnue.', version: 3 }));
    await expect(sheetSave(cfg, 'sb', {}, {}, old as unknown as typeof fetch)).rejects.toBeInstanceOf(OldScript);
    await expect(sheetCurrent(cfg, 'sb', old as unknown as typeof fetch)).rejects.toBeInstanceOf(OldScript);
    const refused = vi.fn(async () => json({ ok: false, error: 'Mot de passe incorrect.', version: 4 }));
    await expect(sheetSave(cfg, 'sb', {}, {}, refused as unknown as typeof fetch)).rejects.toThrow(/Mot de passe/);
  });
});
