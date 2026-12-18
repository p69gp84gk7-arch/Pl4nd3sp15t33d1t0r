import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { LineString, Polygon } from 'geojson';
import { canDelete, deleteVertex, extendLine, insertAfter, nearestVertex, splitLine, vertices } from '../src/editor/vertexTools';
import { identityGrid, isValidGrid, movePoint, presetGrid, resample, warpPoint } from '../src/flatten/warp';
import { applyClearings } from '../src/map/clearings';
import { detectFormat, guessTarget, splitGeometry, toPlanFeatures, type ImportedItem } from '../src/editor/importGeo';
import { scaleSize } from '../src/map/planMap';
import { pointsAlong } from '../src/map/lifts3d';
import { normalizeCompose, pieceGrid } from '../src/flatten/page';
import { PlanStore } from '../src/editor/store';
import type { PlanCollection } from '../src/osm/convert';

const line: LineString = { type: 'LineString', coordinates: [[0, 0], [1, 0], [2, 0]] };
const square: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };

describe('outils sur un point', () => {
  it('supprime un point sans descendre sous le minimum', () => {
    expect(deleteVertex(line, 1).coordinates).toEqual([[0, 0], [2, 0]]);
    expect(canDelete({ type: 'LineString', coordinates: [[0, 0], [1, 0]] })).toBe(false);
    const tri = deleteVertex(square, 0) as Polygon;
    expect(tri.coordinates[0]).toEqual([[1, 0], [1, 1], [0, 1], [1, 0]]);
    expect(canDelete(tri)).toBe(false);
  });

  it('ajoute un point au milieu du segment suivant', () => {
    const r = insertAfter(line, 0);
    expect(r.index).toBe(1);
    expect(vertices(r.geometry)).toEqual([[0, 0], [0.5, 0], [1, 0], [2, 0]]);
    // Dernier point d'une ligne : on ajoute avant lui.
    expect(vertices(insertAfter(line, 2).geometry)).toEqual([[0, 0], [1, 0], [1.5, 0], [2, 0]]);
    // Dernier point d'une zone : on ajoute entre lui et le premier.
    const sq = insertAfter(square, 3).geometry as Polygon;
    expect(sq.coordinates[0]).toEqual([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0.5], [0, 0]]);
  });

  it('prolonge et coupe une ligne', () => {
    expect(extendLine(line, 'end', [3, 0]).coordinates).toHaveLength(4);
    expect(extendLine(line, 'start', [-1, 0]).coordinates[0]).toEqual([-1, 0]);
    const parts = splitLine(line, 1);
    expect(parts?.map((p) => p.coordinates)).toEqual([[[0, 0], [1, 0]], [[1, 0], [2, 0]]]);
    expect(splitLine(line, 0)).toBeNull();
  });

  it('trouve le point touché au doigt', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    expect(nearestVertex(pts, 90, 10, 24)).toBe(1);
    expect(nearestVertex(pts, 50, 50, 24)).toBeUndefined();
  });

  it('coupe une piste en deux en une seule étape annulable', () => {
    const store = new PlanStore();
    store.add({ type: 'Feature', geometry: line, properties: { id: 'user:a', source: 'user', layer: 'pistes', kind: 'rouge', area: false, name: 'Isards' } });
    const parts = splitLine(line, 1)!;
    store.batch([
      { id: 'user:a', after: { ...store.get('user:a')!, geometry: parts[0] } },
      { id: 'user:b', after: { ...store.get('user:a')!, geometry: parts[1], properties: { ...store.get('user:a')!.properties, id: 'user:b' } } },
    ]);
    expect(store.size).toBe(2);
    expect(store.get('user:b')?.properties.name).toBe('Isards');
    store.undo();
    expect(store.size).toBe(1);
    expect(store.get('user:a')?.geometry).toEqual(line);
  });
});

describe('mise à plat', () => {
  it('une grille régulière ne déforme rien', () => {
    const g = identityGrid(4, 3);
    for (const [u, v] of [[0, 0], [0.3, 0.7], [1, 1], [0.5, 0.5]]) {
      const [x, y] = warpPoint(g, u, v);
      expect(x).toBeCloseTo(u, 6);
      expect(y).toBeCloseTo(v, 6);
    }
  });

  it('suit un point déplacé et reste lisse', () => {
    const g = movePoint(identityGrid(3, 3), 4, 0.6, 0.5);
    expect(warpPoint(g, 0.5, 0.5)[0]).toBeCloseTo(0.6, 6);
    // Les coins ne bougent pas.
    expect(warpPoint(g, 0, 0)).toEqual([0, 0]);
  });

  it('redresse la perspective : bas resserré, haut agrandi', () => {
    const g = presetGrid(5, 4, 1, 0);
    const [bx] = warpPoint(g, 0, 1);
    const [tx] = warpPoint(g, 0, 0);
    expect(bx).toBeGreaterThan(0.1); // bas gauche rentré vers le centre
    expect(tx).toBeCloseTo(0, 6); // haut gauche inchangé
    expect(warpPoint(g, 0.5, 0.5)[1]).toBeGreaterThan(0.5); // le haut prend plus de place
  });

  it('change de grille en gardant la déformation', () => {
    const g = presetGrid(5, 4, 0.6, 0.3);
    const r = resample(g, 7, 5);
    expect(r.points).toHaveLength(35);
    expect(warpPoint(r, 0.5, 0.25)[1]).toBeCloseTo(warpPoint(g, 0.5, 0.25)[1], 2);
    expect(isValidGrid(r)).toBe(true);
    expect(isValidGrid({ cols: 2, rows: 2, points: [[0, 0]] })).toBe(false);
  });

  it('reprend une mise à plat de l’étape 5 comme une composition d’une vue', () => {
    const camera = { center: [0.5, 42.8] as [number, number], zoom: 15, bearing: 20, pitch: 60, view3d: true };
    const s = normalizeCompose({ cols: 9, rows: 9, paper: 'B5', offsets: [[0, 0]], perspective: 0.4, camera });
    expect([s.version, s.paper, s.landscape, s.pieces.length]).toEqual([2, 'A3', true, 1]);
    const p = s.pieces[0];
    expect([p.cols, p.rows, p.offsets, p.perspective, p.camera]).toEqual([5, 4, [], 0.4, camera]);
    expect(pieceGrid(p).points).toHaveLength(20);
    expect(normalizeCompose({ title: 'x' }).pieces).toEqual([]);
  });
});

describe('forêt effacée', () => {
  const fc = (features: PlanCollection['features']): PlanCollection => ({ type: 'FeatureCollection', features });
  const forest = { type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]] }, properties: { layer: 'forest' as const, kind: 'mixed', area: true } };
  it('retire la partie effacée de la forêt', () => {
    const clearing = { type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates: [[[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]] }, properties: { layer: 'forest' as const, kind: 'clearing', area: true } };
    const out = applyClearings(fc([forest, clearing]));
    const f = out.features.find((x) => x.properties.kind === 'mixed')!;
    expect(f.geometry.type).toBe('Polygon');
    expect((f.geometry as Polygon).coordinates).toHaveLength(2); // un trou dans la forêt
    expect(out.features.some((x) => x.properties.kind === 'clearing')).toBe(true);
  });
  it('supprime une forêt entièrement effacée et laisse les autres', () => {
    const big = { type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates: [[[-1, -1], [5, -1], [5, 5], [-1, 5], [-1, -1]]] }, properties: { layer: 'forest' as const, kind: 'clearing', area: true } };
    const far = { ...forest, geometry: { type: 'Polygon' as const, coordinates: [[[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]]] } };
    const out = applyClearings(fc([forest, far, big]));
    expect(out.features.filter((x) => x.properties.kind === 'mixed')).toHaveLength(1);
  });
});

describe('import des fichiers de la neige de culture', () => {
  it('écarte les points à « 0, 0 » laissés par Google Earth', () => {
    const parts = splitGeometry({ type: 'LineString', coordinates: [[0.57, 42.76], [0, 0], [0.58, 42.77]] });
    expect(parts[0].geometry).toEqual({ type: 'LineString', coordinates: [[0.57, 42.76], [0.58, 42.77]] });
    expect(splitGeometry({ type: 'Point', coordinates: [0, 0, 0] })).toEqual([]);
  });

  it('reconnaît le format au contenu', () => {
    expect(detectFormat(zipSync({ 'doc.kml': strToU8('<kml/>') }), 'canons.bin')).toBe('kmz');
    expect(detectFormat(strToU8('<?xml version="1.0"?><kml xmlns="x">'), 'canons.xml')).toBe('kml');
    expect(detectFormat(strToU8('<gpx version="1.1">'), '')).toBe('gpx');
    expect(detectFormat(strToU8('{"type":"FeatureCollection"}'), 'a.txt')).toBe('geojson');
    expect(detectFormat(strToU8('bonjour'), 'a.txt')).toBeNull();
  });

  const pt = (name: string, folders: string[]): ImportedItem => ({ shape: 'point', name, folders, geometry: { type: 'Point', coordinates: [0.5, 42.8] } });
  const ln = (name: string, folders: string[], color?: string): ImportedItem => ({
    shape: 'line', name, folders, ...(color ? { color } : {}), geometry: { type: 'LineString', coordinates: [[0.5, 42.8], [1, 1]] },
  });

  it('range canons, salles des machines, transformateurs et réseaux', () => {
    expect(guessTarget(pt('318', ['canons 2026', 'canons', 'hount']))).toEqual({ layer: 'equipment', kind: 'snow_cannon' });
    expect(guessTarget(pt('SDM1', ['canons']))).toEqual({ layer: 'equipment', kind: 'snow_plant' });
    expect(guessTarget(pt('transfo 3', []))).toEqual({ layer: 'equipment', kind: 'transformer' });
    expect(guessTarget(pt('T2', ['canons 2026']))).toEqual({ layer: 'equipment', kind: 'transformer' });
    expect(guessTarget(ln('R1record', ['dialogue']))).toEqual({ layer: 'equipment', kind: 'com_line' });
    expect(guessTarget(ln('transfo1', ['transfo piste neige']))).toEqual({ layer: 'equipment', kind: 'power_line' });
    expect(guessTarget(ln('alim tri BP 5g10', []))).toEqual({ layer: 'equipment', kind: 'power_line' });
    expect(guessTarget(ln('tronçon', ['canons', 'estives']))).toEqual({ layer: 'equipment', kind: 'snow_pipe' });
    // Sans indice technique, une ligne rouge reste une piste rouge.
    expect(guessTarget(ln('Les Isards', [], '#d62828'))).toEqual({ layer: 'pistes', kind: 'rouge' });
  });

  it('un canon numéroté garde son numéro, son secteur, et les réseaux leur couleur', () => {
    const [canon, net] = toPlanFeatures([pt('318', ['canons', 'hount']), ln('R2 baby', ['dialogue'], '#00aa00')], {
      line: 'guess',
      point: 'guess',
      area: 'guess',
    });
    expect(canon.properties).toMatchObject({ ref: '318', note: 'Secteur : hount', kind: 'snow_cannon' });
    expect(canon.properties.name).toBeUndefined();
    expect(net.properties).toMatchObject({ name: 'R2 baby', color: '#00aa00', kind: 'com_line' });
  });

  it('reconnaît les espaces ludiques', () => {
    const area = (name: string): ImportedItem => ({ shape: 'area', name, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } });
    expect(guessTarget(area('Snowpark des Isards'))).toEqual({ layer: 'fun', kind: 'snowpark' });
    expect(guessTarget(area('Jardin des neiges'))).toEqual({ layer: 'fun', kind: 'kids' });
    expect(guessTarget(area('Coupe forestière'))).toEqual({ layer: 'forest', kind: 'clearing' });
  });
});

describe('taille des informations', () => {
  it('agrandit un nombre ou les valeurs d’une expression selon le zoom', () => {
    expect(scaleSize(12, 1.5)).toBe(18);
    expect(scaleSize(['interpolate', ['linear'], ['zoom'], 12, 0.3, 17, 0.5], 2)).toEqual(['interpolate', ['linear'], ['zoom'], 12, 0.6, 17, 1]);
    expect(scaleSize(['step', ['zoom'], 10, 15, 12], 2)).toEqual(['step', ['zoom'], 20, 15, 24]);
  });
});

describe('sièges des remontées', () => {
  it('répartit les sièges régulièrement le long du câble', () => {
    const pts = pointsAlong([[0, 0, 0], [100, 0, 0]], 25, 0);
    expect(pts.map((p) => p[0])).toEqual([0, 25, 50, 75, 100]);
    expect(pointsAlong([[0, 0, 0], [10, 0, 0]], 0)).toEqual([]);
  });
});

describe('espaces ludiques venus d’OpenStreetMap', () => {
  it('range un snowpark OSM dans les espaces ludiques', async () => {
    const { classify } = await import('../src/osm/convert');
    const poly = { type: 'Polygon' as const, coordinates: [[[0.5, 42.8], [0.51, 42.8], [0.51, 42.81], [0.5, 42.8]]] };
    const out = classify({ 'piste:type': 'snow_park', name: 'Park' }, poly);
    expect(out.map((f) => [f.properties.layer, f.properties.kind])).toEqual([['fun', 'snowpark']]);
  });
});
