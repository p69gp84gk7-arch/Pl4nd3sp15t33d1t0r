import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { Feature, Geometry } from 'geojson';
import { CLASS_BUILDING, CLASS_GROUND, CLASS_UNKNOWN, CLASS_VEGETATION, CLASS_WATER, classOfColor, looksLikeVegetation } from '../src/map/lidarClass';
import { footprintsOf, insideFootprint } from '../src/map/trees3d';
import { heightFromTags } from '../src/osm/convert';
import { cablePath, liftPoints, metersBetween } from '../src/map/lifts3d';
import { samplerFromGrid } from '../src/map/ignElevation';
import { DEFAULT_SHADING, hillshadePaint, normalizeShading } from '../src/map/shading';
import { greyToShade, parseHex, FLAT_GREY } from '../src/map/lidar';
import { themeDefaults } from '../src/ui/styleSection';
import { THEMES } from '../src/map/themes';
import { guessTarget, itemsFromFeatures, kmlFromKmz, pisteFromColor, splitGeometry, toPlanFeatures } from '../src/editor/importGeo';
import { PlanStore } from '../src/editor/store';

describe('classes LiDAR', () => {
  it('reconnaît les couleurs de la carte des classes IGN', () => {
    expect(classOfColor(220, 30, 30)).toBe(CLASS_BUILDING);
    expect(classOfColor(40, 160, 40)).toBe(CLASS_VEGETATION);
    expect(classOfColor(160, 120, 80)).toBe(CLASS_GROUND);
    expect(classOfColor(30, 60, 200)).toBe(CLASS_WATER);
    expect(classOfColor(0, 0, 0)).toBe(CLASS_UNKNOWN);
    expect(classOfColor(40, 160, 40, 0)).toBe(CLASS_UNKNOWN);
  });

  it("n'accepte un arbre que dans la végétation", () => {
    const size = 10;
    const veg = new Uint8Array(size * size).fill(CLASS_VEGETATION);
    const roof = new Uint8Array(size * size).fill(CLASS_BUILDING);
    const none = new Uint8Array(size * size).fill(CLASS_UNKNOWN);
    expect(looksLikeVegetation(veg, size, 5, 5)).toBe(true);
    expect(looksLikeVegetation(roof, size, 5, 5)).toBe(false);
    // Sans données de classes, on garde l'arbre.
    expect(looksLikeVegetation(none, size, 5, 5)).toBe(true);
  });
});

describe('emprises des bâtiments', () => {
  const square: Geometry = {
    type: 'Polygon',
    coordinates: [[[0.5, 42.8], [0.501, 42.8], [0.501, 42.801], [0.5, 42.801], [0.5, 42.8]]],
  };
  it('détecte un point dans un bâtiment, ou tout près', () => {
    const [fp] = footprintsOf([square]);
    const cx = (fp.minX + fp.maxX) / 2;
    const cy = (fp.minY + fp.maxY) / 2;
    expect(insideFootprint(fp, cx, cy, 0)).toBe(true);
    const w = fp.maxX - fp.minX;
    expect(insideFootprint(fp, fp.maxX + w, cy, 0)).toBe(false);
    expect(insideFootprint(fp, fp.maxX + w * 0.01, cy, w * 0.05)).toBe(true);
  });
});

describe('hauteur des bâtiments', () => {
  it('lit la hauteur ou le nombre d’étages', () => {
    expect(heightFromTags({ height: '12,5' })).toBe(12.5);
    expect(heightFromTags({ 'building:levels': '3' })).toBe(10);
    expect(heightFromTags({ 'building:levels': '2', 'roof:levels': '1' })).toBe(10);
    expect(heightFromTags({})).toBeUndefined();
  });
});

describe('remontées en 3D', () => {
  const lift = { id: 'a', kind: 'chair_lift', coords: [[0.5, 42.8], [0.502, 42.8], [0.504, 42.8]] };
  const flat = () => 1000;

  it('met des gares aux bouts et des pylônes au milieu', () => {
    const pts = liftPoints(lift, [], flat);
    expect(pts.map((p) => p.pylon)).toEqual([false, true, false]);
    expect(pts[0].ground).toBe(1000);
  });

  it('utilise la hauteur réelle d’un pylône OpenStreetMap proche', () => {
    const pts = liftPoints(lift, [{ coord: [0.50201, 42.8], height: 18 }], flat);
    expect(pts[1].height).toBe(18);
  });

  it('fait pendre le câble entre deux appuis', () => {
    const pts = liftPoints({ ...lift, coords: [lift.coords[0], lift.coords[2]] }, [], flat);
    const path = cablePath(pts, 1, 0.02, 8);
    expect(path).toHaveLength(9);
    const ends = path[0][2];
    expect(path[4][2]).toBeLessThan(ends);
    const span = metersBetween(lift.coords[0], lift.coords[2]);
    expect(ends - path[4][2]).toBeCloseTo(0.02 * span, 1);
  });

  it('lit une altitude dans une grille', () => {
    const grid = new Float32Array([100, 100, 200, 200]);
    // Grille de 2×2 autour de (0, 0) en Web Mercator : haut = 100, bas = 200.
    const s = samplerFromGrid(grid, 2, [-1000, -1000, 1000, 1000]);
    expect(s(0, 0)).toBeCloseTo(150, 0);
  });
});

describe('ombrage', () => {
  it('éclaire de plusieurs côtés autour de la direction choisie', () => {
    const p = hillshadePaint(DEFAULT_SHADING);
    expect(p['hillshade-illumination-direction']).toEqual([225, 270, 315, 0]);
    expect(p['hillshade-shadow-color']).toEqual(Array(4).fill('#2b4a8b'));
  });

  it('une seule lumière en mode classique (répétée pour garder 4 valeurs)', () => {
    const p = hillshadePaint({ ...DEFAULT_SHADING, method: 'standard', direction: 370 });
    expect(p['hillshade-illumination-direction']).toEqual([10, 10, 10, 10]);
    expect(p['hillshade-shadow-color']).toHaveLength(4);
  });

  it('répare des réglages incomplets ou faux', () => {
    const s = normalizeShading({ color: 'bleu', method: 'bizarre' as never, strength: 0.3 });
    expect(s.color).toBe(DEFAULT_SHADING.color);
    expect(s.method).toBe(DEFAULT_SHADING.method);
    expect(s.strength).toBe(0.3);
  });

  it('colore les ombres LiDAR', () => {
    expect(parseHex('#2b4a8b')).toEqual([43, 74, 139]);
    expect(parseHex('nope')).toBeNull();
    const p = new Uint8ClampedArray([0, 0, 0, 255]);
    greyToShade(p, 1, 1, [43, 74, 139]);
    expect([...p]).toEqual([43, 74, 139, 255]);
    const flat = new Uint8ClampedArray([FLAT_GREY, FLAT_GREY, FLAT_GREY, 255]);
    greyToShade(flat, 1, 1, [43, 74, 139]);
    expect(flat[3]).toBe(0);
  });
});

describe('thèmes', () => {
  it('chaque thème donne des réglages complets', () => {
    for (const t of THEMES) {
      const s = themeDefaults(t.id);
      expect(s.theme).toBe(t.id);
      expect(s.shading.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it('un thème inconnu revient au thème classique', () => {
    expect(themeDefaults('inexistant').theme).toBe('classic');
  });
});

describe('import KMZ / KML / GPX', () => {
  it('extrait le KML d’un KMZ', () => {
    const zip = zipSync({ 'doc.kml': strToU8('<kml>ok</kml>'), 'files/icon.png': new Uint8Array([1, 2]) });
    expect(kmlFromKmz(zip)).toBe('<kml>ok</kml>');
    expect(() => kmlFromKmz(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/KML/);
    expect(() => kmlFromKmz(new Uint8Array([1, 2, 3]))).toThrow();
  });

  it('découpe les géométries multiples et enlève l’altitude', () => {
    const parts = splitGeometry({
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [0.5, 42.8, 1500] },
        { type: 'MultiLineString', coordinates: [[[0.5, 42.8, 1], [1, 1, 2]], [[2, 2], [3, 3]]] },
        { type: 'LineString', coordinates: [[0.5, 42.8]] },
      ],
    });
    expect(parts.map((p) => p.shape)).toEqual(['point', 'line', 'line']);
    expect((parts[0].geometry as { coordinates: number[] }).coordinates).toEqual([0.5, 42.8]);
  });

  it('devine la couleur des pistes', () => {
    expect(pisteFromColor('#00a000')).toBe('verte');
    expect(pisteFromColor('#0055ff')).toBe('bleue');
    expect(pisteFromColor('#e00000')).toBe('rouge');
    expect(pisteFromColor('#000000')).toBe('noire');
    expect(pisteFromColor('#ffcc00')).toBe('horspiste');
    expect(pisteFromColor('#bbbbbb')).toBeUndefined();
  });

  it('range les objets d’après leur nom et leur couleur', () => {
    const line = (name: string, stroke?: string): Feature => ({
      type: 'Feature',
      properties: { name, ...(stroke ? { stroke } : {}) },
      geometry: { type: 'LineString', coordinates: [[0.5, 42.8], [1, 1]] },
    });
    const point = (name: string): Feature => ({ type: 'Feature', properties: { name }, geometry: { type: 'Point', coordinates: [0.5, 42.8] } });
    const items = itemsFromFeatures([
      line('Les Isards', '#d62828'),
      line('Télésiège du Céciré'),
      line('Téléski des Agudes'),
      line('Sentier du lac'),
      point('Restaurant Le Bar'),
      point('Parking du haut'),
    ]);
    expect(items.map(guessTarget)).toEqual([
      { layer: 'pistes', kind: 'rouge' },
      { layer: 'lifts', kind: 'chair_lift' },
      { layer: 'lifts', kind: 'drag_lift' },
      { layer: 'paths', kind: 'path' },
      { layer: 'pois', kind: 'restaurant' },
      { layer: 'pois', kind: 'parking' },
    ]);
  });

  it('lit les zones de pistes de Google Earth (remplissage coloré, contour d’une autre couleur)', () => {
    const area = (name: string, props: Record<string, unknown>): Feature => ({
      type: 'Feature',
      properties: { name, ...props },
      geometry: { type: 'Polygon', coordinates: [[[0.5, 42.8], [0.51, 42.8], [0.51, 42.81], [0.5, 42.8]]] },
    });
    // Contour rouge partout, invisible ; la couleur de la piste est dans le remplissage.
    const items = itemsFromFeatures([
      area('Bas du lac', { stroke: '#ff0000', fill: '#006eff', 'fill-opacity': 0.5 }),
      area('Bois des coqs', { stroke: '#ff0000', fill: '#000000', 'fill-opacity': 0.5 }),
      area('Estives', { stroke: '#ff0000', fill: '#00ff00', 'fill-opacity': 0.5 }),
      area('Piste de luge', { stroke: '#ff0000', fill: '#ff5500', 'fill-opacity': 0.5 }),
      area('Fonds raquette', { stroke: '#ff0000', fill: '#fff100', 'fill-opacity': 0.5 }),
      area('Parking grand hôtel', { stroke: '#ff0000', fill: '#ffffff', 'fill-opacity': 0.7 }),
      // Zone sans remplissage : c'est le contour qui compte.
      area('Contour seul', { stroke: '#00a000', fill: '#ffffff', 'fill-opacity': 0 }),
      // Une vraie forêt garde son nom.
      area('Forêt du Céciré', { fill: '#2e5d34' }),
    ]);
    expect(items.map((i) => i.color)).toEqual(['#006eff', '#000000', '#00ff00', '#ff5500', '#fff100', '#ffffff', '#00a000', '#2e5d34']);
    expect(items.map(guessTarget)).toEqual([
      { layer: 'pistes', kind: 'bleue' },
      { layer: 'pistes', kind: 'noire' },
      { layer: 'pistes', kind: 'verte' },
      { layer: 'fun', kind: 'luge' },
      { layer: 'activities', kind: 'hike' },
      { layer: 'pistes', kind: 'inconnue' },
      { layer: 'pistes', kind: 'verte' },
      { layer: 'forest', kind: 'mixed' },
    ]);
  });

  it('reconnaît les ancrages de treuil, même quand ce ne sont que des numéros dans un dossier', () => {
    const point = (name: string) => ({ shape: 'point' as const, geometry: { type: 'Point' as const, coordinates: [0.5, 42.8] }, name });
    const items = [
      { ...point('12'), folders: ['station.kmz', 'Ancrages'] },
      { ...point('Ancrage Hount'), folders: [] },
      { ...point('57'), folders: ['canons 2026'] },
    ];
    expect(items.map(guessTarget)).toEqual([
      { layer: 'equipment', kind: 'winch_anchor' },
      { layer: 'equipment', kind: 'winch_anchor' },
      { layer: 'equipment', kind: 'snow_cannon' },
    ]);
    const [a] = toPlanFeatures(items, { line: 'guess', point: 'guess', area: 'guess' });
    expect(a.properties).toMatchObject({ layer: 'equipment', kind: 'winch_anchor', ref: '12' });
    expect(a.properties?.note).toBeUndefined();
  });

  it('crée des objets dessinés, annulables en une fois', () => {
    const items = itemsFromFeatures([
      { type: 'Feature', properties: { name: 'A' }, geometry: { type: 'LineString', coordinates: [[0.5, 42.8], [1, 1]] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0.5, 42.8] } },
    ]);
    const features = toPlanFeatures(items, { line: 'paths:track', point: 'skip', area: 'guess' });
    expect(features).toHaveLength(1);
    expect(features[0].properties).toMatchObject({ layer: 'paths', kind: 'track', source: 'user', name: 'A', area: false });
    const store = new PlanStore();
    store.addMany(toPlanFeatures(items, { line: 'guess', point: 'guess', area: 'guess' }));
    expect(store.size).toBe(2);
    store.undo();
    expect(store.size).toBe(0);
  });
});
