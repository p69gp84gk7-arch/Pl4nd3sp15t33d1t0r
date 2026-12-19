import { describe, expect, it, beforeEach } from 'vitest';
import { DEFAULT_PANORAMA, normalizePanorama, paletteOf, PALETTES, PERSPECTIVE_PRESET, rgbOf, hexOf } from '../src/panorama/projection';
import { landmarksQuery, parseEle, parseLandmarks } from '../src/panorama/landmarks';
import { syncDecision } from '../src/ops/cloudSync';
import { backupTime, canWrite, loadSheetConfig, saveSheetConfig } from '../src/ops/sheet';
import { DEFAULT_SHEET_URL } from '../src/stations';

describe('perspective : réglages', () => {
  it('garde les nouveaux réglages et remplace ce qui est faux', () => {
    const s = normalizePanorama({
      palette: 'neige',
      colors: { snow: '#FFFFFF', sky: 'bleu', forest: '#123456' },
      frost: 3,
      peakLabels: true,
      peakCount: 50,
      hiddenPeaks: ['Pic de Boum', 3],
      offsets: { 'peak:Aneto': [0.1, -0.2], bad: [1], 'sector:Lac': [9, -9] },
    });
    expect(s.palette).toBe('neige');
    expect(s.colors.snow).toBe('#ffffff');
    expect(s.colors.forest).toBe('#123456');
    // Couleur illisible : celle du style choisi.
    expect(s.colors.sky).toBe(PALETTES[1].colors.sky);
    expect(s.frost).toBe(1);
    expect(s.peakCount).toBe(20);
    expect(s.hiddenPeaks).toEqual(['Pic de Boum']);
    expect(s.offsets).toEqual({ 'peak:Aneto': [0.1, -0.2], 'sector:Lac': [1, -2] });
  });

  it('un ancien panorama (sans couleurs ni noms) reste en gouache, sans repères', () => {
    const s = normalizePanorama({ bearing: 90 });
    expect(s.palette).toBe('gouache');
    expect(s.colors).toEqual(PALETTES[0].colors);
    expect(s.peakLabels || s.sectorLabels || s.placeLabels).toBe(false);
    expect(s.offsets).toEqual({});
  });

  it('réglages de départ de l’onglet : regard vers le sud, noms affichés', () => {
    const s = normalizePanorama({ ...DEFAULT_PANORAMA, ...PERSPECTIVE_PRESET });
    expect(s.bearing).toBeGreaterThan(150);
    expect(s.bearing).toBeLessThan(210);
    expect(s.peakLabels && s.sectorLabels && s.placeLabels).toBe(true);
    expect(s.ratio).toBeCloseTo(Math.SQRT2);
  });

  it('couleurs : conversion et teintes tirées des couleurs choisies', () => {
    expect(rgbOf('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(hexOf([1, 128 / 255, 0])).toBe('#ff8000');
    const dark = paletteOf(PALETTES[0].colors, 0);
    const frosty = paletteOf(PALETTES[0].colors, 1);
    // Le givre éclaircit les sapins.
    expect(frosty.treeLit[1]).toBeGreaterThan(dark.treeLit[1]);
    // Ombres plus sombres que la neige, horizon plus clair que le haut du ciel.
    expect(dark.deep[0]).toBeLessThan(dark.shade[0]);
    expect(dark.sky[2][0]).toBeGreaterThan(dark.sky[0][0]);
    for (const c of Object.values(dark).flat(2)) expect(c).toBeGreaterThanOrEqual(0);
  });
});

describe('perspective : sommets et villages', () => {
  it('requête Overpass dans l’ordre sud, ouest, nord, est', () => {
    const q = landmarksQuery([0.3, 42.5, 0.8, 42.9]);
    expect(q).toContain('(42.5000,0.3000,42.9000,0.8000)');
    expect(q).toContain('"natural"~"^(peak|volcano)$"');
  });

  it('lit les altitudes écrites de plusieurs façons', () => {
    expect(parseEle('3404')).toBe(3404);
    expect(parseEle('3 404 m')).toBe(3404);
    expect(parseEle('2403,5')).toBe(2403.5);
    expect(parseEle('environ 3000')).toBeUndefined();
    expect(parseEle(undefined)).toBeUndefined();
  });

  it('range les sommets du plus haut au plus bas et fusionne les doublons', () => {
    const lm = parseLandmarks({
      elements: [
        { type: 'node', id: 1, lat: 42.7, lon: 0.53, tags: { natural: 'peak', name: 'Pic de Maupas', ele: '3109' } },
        { type: 'node', id: 2, lat: 42.63, lon: 0.65, tags: { natural: 'peak', name: 'Aneto', 'name:fr': 'Pic d’Aneto', ele: '3404' } },
        { type: 'node', id: 3, lat: 42.7001, lon: 0.5301, tags: { natural: 'peak', name: 'Pic de Maupas' } },
        { type: 'node', id: 4, lat: 42.79, lon: 0.59, tags: { place: 'town', name: 'Bagnères-de-Luchon', ele: '630' } },
        { type: 'node', id: 5, lat: 42.78, lon: 0.62, tags: { place: 'village', name: 'Montauban-de-Luchon' } },
        { type: 'way', id: 6, tags: { natural: 'peak', name: 'Chemin' } },
        { type: 'node', id: 7, lat: 42.7, lon: 0.5, tags: { natural: 'peak' } },
      ],
    });
    expect(lm.peaks.map((p) => p.name)).toEqual(['Pic d’Aneto', 'Pic de Maupas']);
    expect(lm.places.map((p) => [p.name, p.rank])).toEqual([
      ['Bagnères-de-Luchon', 1],
      ['Montauban-de-Luchon', 2],
    ]);
  });
});

describe('liaison automatique avec le tableur', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  });

  it('le tableur de la station est relié d’office, sans mot de passe', () => {
    expect(DEFAULT_SHEET_URL).toMatch(/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/);
    const c = loadSheetConfig();
    expect(c?.url).toBe(DEFAULT_SHEET_URL);
    expect(canWrite(c)).toBe(false);
    saveSheetConfig({ url: DEFAULT_SHEET_URL!, key: 'secret' });
    expect(canWrite(loadSheetConfig())).toBe(true);
    // Délié volontairement : on ne revient pas au tableur de la station.
    saveSheetConfig(undefined);
    expect(loadSheetConfig()).toBeUndefined();
  });

  it('date d’une sauvegarde lue dans son identifiant', () => {
    expect(backupTime('2026-12-19T10:00:00.000Z-ab12c')).toBe(Date.parse('2026-12-19T10:00:00.000Z'));
    expect(backupTime('n’importe quoi')).toBe(0);
  });

  const b = (iso: string) => ({ id: `${iso}-xyz12`, date: iso, who: '', size: 1, count: 1 });
  const t = (iso: string) => Date.parse(iso);

  it('rien dans le tableur : on envoie le plan de l’appareil', () => {
    expect(syncDecision(undefined, t('2026-12-19T10:00:00Z'), undefined)).toBe('upload');
    expect(syncDecision(undefined, undefined, undefined)).toBe('none');
  });

  it('la dernière sauvegarde est celle de l’appareil : envoi seulement s’il y a du nouveau', () => {
    const last = b('2026-12-19T10:00:00.000Z');
    const mark = { id: last.id, at: t('2026-12-19T10:00:00Z') };
    expect(syncDecision(last, mark.at, mark)).toBe('none');
    expect(syncDecision(last, mark.at + 60_000, mark)).toBe('upload');
  });

  it('une sauvegarde d’un autre appareil est reprise si rien n’a changé ici', () => {
    const mine = { id: b('2026-12-19T09:00:00.000Z').id, at: t('2026-12-19T09:00:00Z') };
    const other = b('2026-12-19T11:00:00.000Z');
    expect(syncDecision(other, mine.at, mine)).toBe('download');
    // Nouvel appareil, sans projet : on reprend.
    expect(syncDecision(other, undefined, undefined)).toBe('download');
  });

  it('modifié des deux côtés : le plus récent gagne, l’autre reste sauvegardé', () => {
    const mine = { id: b('2026-12-19T09:00:00.000Z').id, at: t('2026-12-19T09:00:00Z') };
    const other = b('2026-12-19T11:00:00.000Z');
    expect(syncDecision(other, t('2026-12-19T10:00:00Z'), mine)).toBe('upload-then-download');
    expect(syncDecision(other, t('2026-12-19T12:00:00Z'), mine)).toBe('upload');
    // Appareil jamais synchronisé avec un plan plus récent que le tableur.
    expect(syncDecision(other, t('2026-12-19T12:00:00Z'), undefined)).toBe('upload');
  });
});
