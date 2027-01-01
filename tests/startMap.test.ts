import { describe, expect, it } from 'vitest';
import { planLabels } from '../src/game/plan';
import { onModule, type Kick } from '../src/game/park';
import { downhill } from '../src/game/physics';
import { clampView, pistesBox, toGround, toScreen, wholeScale, zoomAt, type MapView } from '../src/game/bigMap';
import { freeHeading, freePlace, spotAt } from '../src/game/startMap';
import { emptyWorld, Frame, FOREST, groundOf, inRing, paintWorld, setRelief, worldBbox, type GameSource, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
const ll = (x: number, y: number) => frame.toLngLat(x, y);
type Piste = GameSource['pistes'][number];
const zone = (name: string, kind: string, x0: number, y0: number, x1: number, y1: number): Piste => ({ name, kind, areas: [[[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]]] as Piste['areas'], lines: [] });

/** Un domaine de 1 200 × 800 m qui descend vers le sud (30 %), avec ces pistes. */
function domain(pistes: Piste[], relief = 1): World {
  const src: GameSource = { area: [...ll(-600, -400), ...ll(600, 400)] as [number, number, number, number], pistes, lifts: [], forests: [] };
  const w = emptyWorld(frame, [-600, -400, 600, 400], 4);
  for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 1800 + (w.north - (r + 0.5) * w.cell) * 0.3;
  paintWorld(w, src);
  setRelief(w, relief);
  return w;
}
const never = () => false;

describe('carte des départs : le cadrage', () => {
  const box = worldBbox(domain([]));
  const [W, H] = [390, 760];

  it('l’endroit touché est bien celui du terrain, à tous les grossissements', () => {
    for (const k of [0.3, 0.8, 2.4]) {
      const v: MapView = { x: 40, y: -25, k };
      const [x, y] = toGround(v, W, H, 100, 300);
      const [px, py] = toScreen(v, W, H, x, y);
      expect(px).toBeCloseTo(100, 6);
      expect(py).toBeCloseTo(300, 6);
      // À droite de l'écran : à l'est ; plus haut : au nord.
      expect(toGround(v, W, H, 101, 300)[0]).toBeGreaterThan(x);
      expect(toGround(v, W, H, 100, 299)[1]).toBeGreaterThan(y);
    }
  });

  it('agrandir garde le même endroit sous le doigt', () => {
    const v: MapView = { x: 0, y: 0, k: 1 };
    const before = toGround(v, W, H, 250, 420);
    const z = zoomAt(v, box, W, H, 250, 420, 1.6);
    const after = toGround(z, W, H, 250, 420);
    expect(z.k).toBeCloseTo(1.6, 6);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it('ne réduit pas plus que tout le domaine, et ne perd jamais le domaine de vue', () => {
    const small = clampView({ x: 9999, y: 9999, k: 0.0001 }, box, W, H);
    expect(small.k).toBeCloseTo(wholeScale(box, W, H), 6);
    expect(small.x).toBeCloseTo(0, 6);
    const far = clampView({ x: 9999, y: -9999, k: 2 }, box, W, H);
    const [px, py] = toScreen(far, W, H, box[2], box[1]);
    expect(px).toBeGreaterThan(W / 2);
    expect(px).toBeLessThan(W);
    expect(py).toBeGreaterThan(H / 2);
    expect(py).toBeLessThan(H);
    expect(clampView({ x: 0, y: 0, k: 99 }, box, W, H).k).toBeLessThan(5);
  });
});

describe('carte des départs : l’endroit choisi', () => {
  it('s’ouvre sur toutes les pistes', () => {
    const w = domain([zone('a', 'downhill:blue', -300, -200, -250, 100), zone('b', 'downhill:red', 100, 0, 200, 160)]);
    const [W, S, E, N] = pistesBox(w);
    expect(Math.max(Math.abs(W + 300), Math.abs(S + 200), Math.abs(E - 200), Math.abs(N - 160))).toBeLessThanOrEqual(8);
    expect(pistesBox(domain([]))).toEqual(worldBbox(w));
    // Le plus haut sommet est dans la vue ; les autres, non (ici, plus on est au nord, plus c'est haut).
    w.peaks = [{ x: -500, y: 300, name: 'Haut' }, { x: 500, y: -350, name: 'Bas' }];
    expect(pistesBox(w).slice(0, 1)).toEqual([-500]);
    expect(pistesBox(w)[3]).toBe(300);
    expect(pistesBox(w)[1]).toBeCloseTo(S, 6);
  });

  it('la flèche de l’épingle montre le bas de la pente', () => {
    expect(Math.abs(downhill(groundOf(domain([])), 50, 50, 8))).toBeCloseTo(Math.PI, 3);
  });

  it('dit la piste, l’altitude et la pente vraies, même avec des pentes accentuées', () => {
    const w = domain([zone('violette', 'downhill:black', -100, -300, -20, 300)], 1.5);
    const on = spotAt(w, -60, 0);
    expect(on.name).toBe('Violette');
    expect(on.alt).toBeCloseTo(1800, 0);
    expect(on.slope).toBeCloseTo(0.3, 2);
    const off = spotAt(w, 300, 100);
    expect(off.name).toBe('Hors-piste');
    expect(off.what).toBe('neige non damée');
    w.surf.fill(FOREST);
    expect(spotAt(w, 300, 100).what).toBe('forêt');
  });

  it('au sommet, dit son nom ; juste à côté, le hors-piste', () => {
    const w = domain([]);
    w.peaks = [{ x: 300, y: 100, name: 'pic du Test', ele: 2403 }];
    expect(spotAt(w, 305, 104)).toMatchObject({ name: 'Pic du Test', what: 'hors-piste' });
    expect(spotAt(w, 360, 100).name).toBe('Hors-piste');
    expect(planLabels(w, [])).toMatchObject([{ type: 'peak', text: 'Pic du Test 2403\u00a0m' }]);
  });

  it('garde les sommets du plan qui sont dans le domaine', () => {
    const w = emptyWorld(frame, [-600, -400, 600, 400], 4);
    paintWorld(w, { area: [0, 0, 1, 1], pistes: [], lifts: [], forests: [], peaks: [{ coord: ll(100, 50), name: 'Pic', ele: 2000 }, { coord: ll(9000, 0), name: 'Loin' }] });
    expect(w.peaks.map((p) => p.name)).toEqual(['Pic']);
    expect(w.peaks[0].x).toBeCloseTo(100, 3);
  });

  it('part de l’endroit exact s’il est libre', () => {
    expect(freePlace(domain([]), 123, -45, never)).toEqual([123, -45]);
  });

  it('ne part ni dans un bâtiment, ni dans un arbre, ni hors du domaine', () => {
    const w = domain([]);
    const ring: [number, number][] = [[-20, -15], [20, -15], [20, 15], [-20, 15]];
    w.buildings = [{ ring, height: 8 }];
    const out = freePlace(w, 12, 3, never);
    expect(inRing(ring, ...out)).toBe(false);
    expect(Math.hypot(out[0] - 12, out[1] - 3)).toBeLessThan(20);
    const tree = (x: number, y: number) => Math.hypot(x - 200, y - 100) < 3;
    const beside = freePlace(w, 200, 100, tree);
    expect(tree(...beside)).toBe(false);
    expect(Math.hypot(beside[0] - 200, beside[1] - 100)).toBeLessThan(6);
    for (const [x, y] of [[-5000, 0], [5000, 5000], [0, -5000]]) expect(groundOf(w).inside(...freePlace(w, x, y, never))).toBe(true);
  });

  it('ne part pas le nez contre un mur : on regarde à côté, du côté le plus proche', () => {
    const wall = (x: number, y: number) => y > 3 && y < 5 && x > -20 && x < 4;
    expect(freeHeading(0, 0, 0, () => false)).toBe(0);
    const h = freeHeading(0, 0, 0, wall);
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThan(Math.PI / 2 + 0.01);
    for (let d = 1; d <= 18; d++) expect(wall(Math.sin(h) * d, Math.cos(h) * d)).toBe(false);
    // Enfermé de partout : on garde le cap demandé.
    expect(freeHeading(0, 0, 1, () => true)).toBe(1);
  });

  it('sait si l’on est sur une bosse du snowpark', () => {
    const k: Kick = { type: 'kick', size: 'M', x: 0, y: 0, dir: Math.PI, half: 3, ramp: 6, lip: 1.2, table: 6, land: 8 } as Kick;
    expect(onModule(k, 0, -10, 2)).toBe(true);
    expect(onModule(k, 0, 5, 2)).toBe(false);
    expect(onModule(k, 6, -10, 2)).toBe(false);
  });
});

describe('carte des départs : les noms', () => {
  it('nomme chaque piste une fois, sur la piste, et les remontées à part', () => {
    const w = domain([zone('lac', 'downhill:blue', -500, -300, -420, 300), zone('lac', 'downhill:blue', 0, 200, 30, 260), zone('', 'downhill:green', 200, -300, 260, 300)]);
    const labels = planLabels(w, [{ name: 'baby', length: 300, pts: [[100, -100], [100, 0], [100, 100]] }, { name: '', length: 100, pts: [[0, 0], [1, 1]] }]);
    expect(labels.map((l) => [l.type, l.text])).toEqual([['lift', 'Baby'], ['piste', 'Lac']]);
    expect(labels[1].x).toBeGreaterThan(-500);
    expect(labels[1].x).toBeLessThan(-420);
  });
});
