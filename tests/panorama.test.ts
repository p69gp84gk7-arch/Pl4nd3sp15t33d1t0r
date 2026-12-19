/**
 * Panorama peint : la projection à plusieurs perspectives (sol courbé, relief rehaussé).
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PANORAMA,
  displayHeight,
  groundAt,
  makeView,
  normalizePanorama,
  fromTilt,
  tiltOf,
  project,
  projectDisplay,
} from '../src/panorama/projection';
import { castShadows, fillHoles, gridSize, sample, type Grid } from '../src/panorama/terrain';
import { normalizeCompose } from '../src/flatten/page';

// Zone de 4 km de profondeur, altitudes de 1400 à 2200 m, regard vers le sud.
const view = makeView({ ...DEFAULT_PANORAMA, bearing: 180 }, 1400, 2200, -2000, 2000);

describe('panorama : projection', () => {
  it('le sol monte régulièrement sur l’image, sans saut au bord lointain', () => {
    let prev = -Infinity;
    for (let t = -0.5; t <= 2; t += 0.05) {
      const g = groundAt(view, t);
      expect(g).toBeGreaterThan(prev);
      prev = g;
    }
    expect(groundAt(view, 1.0001)).toBeCloseTo(groundAt(view, 0.9999), 0);
  });

  it('regard vers le sud : le sud est au fond, l’est à gauche', () => {
    const north = project(view, 0, 1000, 1500);
    const south = project(view, 0, -1000, 1500);
    expect(south.t).toBeGreaterThan(north.t);
    expect(south.y).toBeLessThan(north.y); // plus loin = plus haut sur l'image
    const east = project(view, 1000, 0, 1500);
    expect(east.x).toBeLessThan(0);
  });

  it('un point plus haut est plus haut sur l’image, au même endroit', () => {
    const low = project(view, 0, 0, 1500);
    const high = project(view, 0, 0, 2000);
    expect(high.y).toBeLessThan(low.y);
    expect(high.t).toBeCloseTo(low.t);
  });

  it('les versants du fond se dressent plus que ceux du premier plan (vue rasante au fond)', () => {
    const rise = (y: number) => projectDisplay(view, 0, y, 1400).y - projectDisplay(view, 0, y, 1900).y;
    expect(rise(-1900)).toBeGreaterThan(rise(1900) * 1.5);
  });

  it('les sommets sont plus rehaussés que les fonds de vallée', () => {
    expect(displayHeight(view, 1400)).toBe(1400);
    const valley = displayHeight(view, 1600) - 1400;
    const peak = displayHeight(view, 2200) - displayHeight(view, 2000);
    expect(valley).toBeCloseTo(200 * 1.6 * (1 + 0.5 * 0.8 * 0.25));
    expect(peak).toBeGreaterThan(valley);
    // Toujours croissante (pas de pli dans le relief).
    let prev = -Infinity;
    for (let h = 900; h <= 3400; h += 25) {
      const d = displayHeight(view, h);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
  });

  it('le fond se resserre', () => {
    const nearRight = project(view, -1000, 2000, 1500); // regard vers le sud : l'ouest est à droite
    const farRight = project(view, -1000, -2000, 1500);
    expect(nearRight.x).toBeGreaterThan(farRight.x);
    expect(farRight.x).toBeGreaterThan(0);
  });

  it('réglages relus : valeurs bornées et zone gardée seulement si elle est valable', () => {
    const s = normalizePanorama({ bearing: -90, near: 200, far: 1, exaggeration: 9, width: 1234, area: 'view', bbox: [1, 2, 0, 3] });
    expect(s.bearing).toBe(270);
    expect(s.near).toBe(88);
    expect(s.far).toBe(6);
    expect(s.exaggeration).toBe(3);
    expect(s.width).toBe(DEFAULT_PANORAMA.width);
    // Zone visible invalide : on revient au domaine skiable.
    expect(s.area).toBe('pistes');
    expect(normalizePanorama({ area: 'domain' }).area).toBe('domain');
    const v = normalizePanorama({ area: 'view', bbox: [0.5, 42.7, 0.6, 42.8] });
    expect(v.area).toBe('view');
    expect(v.bbox).toEqual([0.5, 42.7, 0.6, 42.8]);
    expect(normalizePanorama(undefined)).toEqual(DEFAULT_PANORAMA);
  });
});

describe('panorama : relief', () => {
  const grid = (cols: number, rows: number, f: (c: number, r: number) => number): Grid => {
    const h = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) h[r * cols + c] = f(c, r);
    return { bbox: [0, 0, cols * 10, rows * 10], cols, rows, h };
  };

  it('lit une altitude entre les points (et rien en dehors)', () => {
    const g = grid(4, 4, (c) => c * 10);
    expect(sample(g, 15, 20)).toBeCloseTo(10);
    expect(sample(g, 20, 20)).toBeCloseTo(15);
    expect(sample(g, -50, 20)).toBeNaN();
  });

  it('bouche les trous avec la valeur voisine', () => {
    const g = grid(4, 3, (c) => (c === 2 ? -99999 : 100 + c));
    fillHoles(g);
    expect([...g.h].every((v) => v > 0)).toBe(true);
  });

  it('taille de grille : le grand côté a le nombre de points demandé', () => {
    expect(gridSize([0, 0, 2000, 1000], 400)).toEqual([400, 200]);
  });

  it('un mur à l’ouest fait de l’ombre quand le soleil vient de l’ouest, pas quand il vient de l’est', () => {
    const cols = 40;
    const rows = 5;
    const h = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) h[r * cols + 2] = 500; // mur nord-sud, à l'ouest
    const west = castShadows(h, cols, rows, 10, 10, [-1, 0, 0.5]);
    const east = castShadows(h, cols, rows, 10, 10, [1, 0, 0.5]);
    expect(west[2 * cols + 10]).toBeGreaterThan(0.9);
    expect(east[2 * cols + 10]).toBe(0);
    // 370 m plus loin, toujours à l'ombre : le mur fait 500 m de haut et le soleil est bas (~26°).
    expect(west[2 * cols + 39]).toBeGreaterThan(0.9);
  });

  it('les réglages d’un panorama restent avec sa vue dans le projet', () => {
    const s = normalizeCompose({ version: 2, pieces: [{ id: 'a', name: 'Panorama 1', panorama: { bearing: 90, near: 70 } }] });
    expect(s.pieces[0].panorama?.bearing).toBe(90);
    expect(s.pieces[0].panorama?.near).toBe(70);
    expect(normalizeCompose({ version: 2, pieces: [{ id: 'b' }] }).pieces[0].panorama).toBeUndefined();
  });
});

describe('panorama : caméra (inclinaison, multi-perspective, zoom, position)', () => {
  it('passe des angles premier plan / fond à l’inclinaison et l’écart, et retour', () => {
    expect(tiltOf({ near: 62, far: 22 })).toEqual({ tilt: 42, spread: 40 });
    expect(fromTilt(42, 40)).toEqual({ near: 62, far: 22 });
    // Écart nul : une seule perspective (même angle devant et au fond).
    expect(fromTilt(40, 0)).toEqual({ near: 40, far: 40 });
    // Hors limites : ramené dans les angles permis, le fond jamais plus plongeant que le premier plan.
    const r = fromTilt(80, 60);
    expect(r.near).toBe(88);
    expect(r.far).toBeLessThanOrEqual(50);
    expect(fromTilt(10, 0).far).toBeLessThanOrEqual(fromTilt(10, 0).near);
  });

  it('garde zoom, position et format, et rattrape les valeurs farfelues', () => {
    const d = normalizePanorama({});
    expect([d.zoom, d.panX, d.panY, d.ratio]).toEqual([1, 0, 0, 0]);
    const s = normalizePanorama({ zoom: 2.5, panX: 0.3, panY: -0.2, ratio: Math.SQRT2 });
    expect([s.zoom, s.panX, s.panY]).toEqual([2.5, 0.3, -0.2]);
    expect(s.ratio).toBeCloseTo(1.414, 3);
    const bad = normalizePanorama({ zoom: 99, panX: -7, ratio: 40 });
    expect(bad.zoom).toBe(4);
    expect(bad.panX).toBe(-1);
    expect(bad.ratio).toBe(3);
  });
});
