import { describe, expect, it } from 'vitest';
import {
  decodeTerrarium,
  encodeTerrarium,
  fillNoData,
  isNoData,
  lngLatToTile,
  tileBounds3857,
  wmsGridUrl,
} from '../src/map/ignElevation';
import { crownRadius, detectTrees } from '../src/map/trees3d';

describe('altitudes', () => {
  it('code et décode une altitude au centimètre près', () => {
    for (const h of [0, 997.26, 1824.5, 2403.01, -12.5]) {
      const px = encodeTerrarium(new Float32Array([h]));
      expect(decodeTerrarium(px[0], px[1], px[2])).toBeCloseTo(h, 1);
      expect(px[3]).toBe(255);
    }
  });

  it('retrouve la tuile qui contient Superbagnères', () => {
    const [x, y] = lngLatToTile(0.574, 42.758, 14);
    const [minX, minY, maxX, maxY] = tileBounds3857(14, x, y);
    // 0.574° de longitude ≈ 63 898 m en Web Mercator
    expect(minX).toBeLessThan(63898);
    expect(maxX).toBeGreaterThan(63898);
    expect(maxY - minY).toBeCloseTo(maxX - minX, 6);
  });

  it('bouche les trous avec la grille de secours', () => {
    const g = new Float32Array([1000, -99999, NaN, 1200]);
    const left = fillNoData(g, new Float32Array([0, 1100, -99999, 0]));
    expect([...g]).toEqual([1000, 1100, 0, 1200]);
    expect(left).toBe(1);
    expect(isNoData(-99999)).toBe(true);
  });

  it('demande la grille au bon format à l’IGN', () => {
    const url = wmsGridUrl('MA_COUCHE', [1, 2, 3, 4], 256);
    expect(url).toContain('CRS=EPSG:3857');
    expect(url).toContain('BBOX=1,2,3,4');
    expect(url).toContain('FORMAT=image/x-bil;bits=32');
  });
});

describe('detectTrees', () => {
  const grid = (size: number, set: [number, number, number][]) => {
    const g = new Float32Array(size * size);
    for (const [c, r, h] of set) g[r * size + c] = h;
    return g;
  };

  it('trouve un arbre par sommet de végétation', () => {
    const g = grid(20, [
      [5, 5, 20],
      [5, 6, 15], // pente du même arbre
      [15, 14, 12],
    ]);
    const trees = detectTrees(g, 20, { metersPerPx: 1 });
    expect(trees.map((t) => [t.col, t.row, t.height])).toEqual([
      [5, 5, 20],
      [15, 14, 12],
    ]);
  });

  it('ignore les buissons de moins de 3 m', () => {
    expect(detectTrees(grid(10, [[4, 4, 2.5]]), 10, { metersPerPx: 1 })).toHaveLength(0);
  });

  it('un plateau de même hauteur ne compte qu’une fois', () => {
    const g = grid(10, [
      [4, 4, 10],
      [5, 4, 10],
    ]);
    expect(detectTrees(g, 10, { metersPerPx: 1 })).toHaveLength(1);
  });

  it('garde les plus grands arbres si trop nombreux', () => {
    const g = grid(30, [
      [2, 2, 5],
      [15, 15, 30],
      [27, 27, 10],
    ]);
    expect(detectTrees(g, 30, { metersPerPx: 1, max: 2 }).map((t) => t.height)).toEqual([30, 10]);
  });

  it('la couronne grandit avec l’arbre, dans des limites raisonnables', () => {
    expect(crownRadius(3)).toBeGreaterThanOrEqual(1);
    expect(crownRadius(20)).toBeGreaterThan(crownRadius(10));
    expect(crownRadius(60)).toBe(5);
  });
});
