import { describe, expect, it } from 'vitest';
import { makeProject, parseProject } from '../src/editor/project';
import { applyGuns, editsOf, growPile, gunRounds, headings, heapFor, heapMax, landing, MOST_HEAPS, parseGuns, pileOfHeap, pisteOf, throwOf, TILT, tiltOf, whyNotHere } from '../src/game/guns';
import { plantDoors } from '../src/game/plantRoom';
import { layPile, pilesOf, SnowPack } from '../src/game/snowpack';
import { emptyWorld, Frame, groomRelief, heightAt, paintWorld, setRelief, type GameSource, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
const ll = (x: number, y: number) => frame.toLngLat(x, y);
const box = (x0: number, y0: number, x1: number, y1: number) => [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)];

/** Une pente douce vers le sud, une piste large au milieu, une forêt à l'est, et des canons au bord. */
function domain(guns: [number, number, string, string?][] = [[-84, 100, 'snow_gun', 'A'], [83, 0, 'snow_lance', 'B']]): World {
  const src: GameSource = {
    area: [...ll(-400, -400), ...ll(400, 400)] as [number, number, number, number],
    pistes: [{ name: 'Large', kind: 'downhill:blue', areas: [[box(-80, -350, 80, 350)]] as GameSource['pistes'][number]['areas'], lines: [] }],
    lifts: [],
    forests: [[box(150, -300, 300, 300)]] as GameSource['forests'],
  };
  const w = emptyWorld(frame, [-400, -400, 400, 400], 4);
  for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 + (w.north - (r + 0.5) * w.cell) * 0.12;
  paintWorld(w, src);
  groomRelief(w);
  setRelief(w, 1);
  w.cannons = guns.map(([x, y, kind, key]) => ({ x, y, kind, key, height: kind === 'snow_lance' ? 9 : 4 }));
  return w;
}
const away = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('nivoculteur : où tombe la neige', () => {
  it('par défaut, chaque canon souffle vers sa piste ; plus relevé, un ventilateur porte plus loin', () => {
    const w = domain();
    const aims = headings(w);
    w.cannons.forEach((c, n) => expect(landing(w, c, aims[n]).piste).toBe(1));
    expect(pisteOf(w, w.cannons[0], aims[0])).toBe('Large');
    // Tourné vers la forêt, il ne souffle plus sur la piste ; on dit quand même laquelle est la sienne.
    expect(landing(w, w.cannons[1], Math.PI / 2).piste).toBe(0);
    expect(pisteOf(w, w.cannons[1], Math.PI / 2)).toBe('Large');
    const fan = w.cannons[0];
    expect(tiltOf(fan)).toBe(TILT.tr8.usual);
    expect(throwOf({ ...fan, tilt: TILT.tr8.max })).toBeGreaterThan(throwOf({ ...fan, tilt: 0 }) + 10);
    expect(throwOf(w.cannons[1])).toBeLessThan(throwOf(fan));
  });

  it('se pose au bord d’une piste, pas en forêt, ni loin de tout, ni contre un autre canon', () => {
    const w = domain();
    expect(whyNotHere(w, 0, -90, -200)).toBe('');
    expect(whyNotHere(w, 0, 0, 0)).toBe('');
    expect(whyNotHere(w, 0, 200, 0)).toBe('dans la forêt');
    expect(whyNotHere(w, 0, -300, 0)).toBe('trop loin d’une piste');
    expect(whyNotHere(w, 0, 85, 1)).toBe('trop près d’un autre canon');
    // Contre lui-même, bien sûr, il peut.
    expect(whyNotHere(w, 1, 85, 1)).toBe('');
    expect(whyNotHere(w, 0, 5000, 0)).toBe('hors du domaine');
  });
});

describe('nivoculteur : ce qui a changé reste pour les autres modes', () => {
  /** Déplace le premier canon, le tourne, et lui fait faire un tas. */
  function moved(): World {
    const w = domain();
    applyGuns(w, {});
    const c = w.cannons[0];
    Object.assign(c, { x: -86, y: -150, moved: true, dir: 1.9, tilt: 0.6 });
    const at = landing(w, c, 1.9);
    heapFor(c, at.x, at.y, 1.9).volume = 120;
    return w;
  }

  it('place, orientation et tas : enregistrés avec le projet, et relus pareil', () => {
    const w = moved();
    const project = makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, undefined, editsOf(w) as Record<string, unknown>);
    const back = domain();
    applyGuns(back, parseGuns(parseProject(JSON.stringify(project)).guns));
    const [a, b] = [w.cannons[0], back.cannons[0]];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.05);
    expect(b.moved).toBe(true);
    expect(away(b.dir!, 1.9)).toBeLessThan(0.01);
    expect(b.tilt!).toBeCloseTo(0.6, 1);
    expect(b.heaps).toHaveLength(1);
    expect(b.heaps![0].volume).toBe(120);
    expect(Math.hypot(b.heaps![0].x - a.heaps![0].x, b.heaps![0].y - a.heaps![0].y)).toBeLessThan(0.05);
    // L'autre canon n'a pas bougé : rien d'enregistré pour lui.
    expect(Object.keys(editsOf(back))).toEqual(['A']);
    expect([back.cannons[1].x, back.cannons[1].y]).toEqual([83, 0]);
    // À ski comme à la dameuse, il est tourné comme on l'a laissé.
    expect(headings(back)[0]).toBe(b.dir);
  });

  it('à la dameuse, on trouve ses tas à la place des tas ordinaires', () => {
    const w = moved();
    const mine = pilesOf(w).filter((p) => p.cannon === 0);
    expect(mine).toHaveLength(1);
    // Son volume est remesuré d'après sa forme.
    expect(Math.abs(mine[0].volume - 120)).toBeLessThan(2);
    const at = landing(w, w.cannons[0], 1.9);
    expect(Math.hypot(mine[0].x - at.x, mine[0].y - at.y)).toBeLessThan(0.5);
    expect(pilesOf(w).some((p) => p.cannon === 1)).toBe(true);
  });

  it('remis d’origine, tout revient ; déplacé dans l’Éditeur, l’Éditeur l’emporte', () => {
    const w = moved();
    const edits = editsOf(w);
    applyGuns(w, {});
    expect(w.cannons[0]).toMatchObject({ x: -84, y: 100 });
    expect([w.cannons[0].moved, w.cannons[0].dir, w.cannons[0].tilt, w.cannons[0].heaps]).toEqual([undefined, undefined, undefined, undefined]);
    expect(editsOf(w)).toEqual({});
    const other = domain([[-84, 160, 'snow_gun', 'A'], [83, 0, 'snow_lance', 'B']]);
    applyGuns(other, edits);
    expect(other.cannons[0]).toMatchObject({ x: -84, y: 160 });
    expect(makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, undefined, {})).not.toHaveProperty('guns');
  });

  it('renversé, il le reste dans tous les modes, jusqu’à ce qu’on le relève', () => {
    const w = domain();
    w.cannons[0].down = -Math.PI / 2;
    const edits = editsOf(w);
    expect(edits).toEqual({ A: { down: 270 } });
    const again = domain();
    applyGuns(again, parseGuns(JSON.parse(JSON.stringify(edits))));
    expect(away(again.cannons[0].down!, -Math.PI / 2)).toBeLessThan(0.01);
    expect(again.cannons[1].down).toBeUndefined();
    applyGuns(again, {});
    expect(again.cannons[0].down).toBeUndefined();
  });

  it('debout, on ne saute pas par-dessus ; couché, si, et il barre la neige là où il est tombé', () => {
    const w = domain();
    for (const [n, c] of w.cannons.entries()) {
      const [up] = gunRounds(c, n);
      expect(up.slice(0, 2)).toEqual([c.x, c.y]);
      expect(up[3]).toBeGreaterThan(2.5);
      const lying = gunRounds({ ...c, down: 0 }, n);
      expect(lying.every((o) => o[3]! < 2 && o[4] === n)).toBe(true);
    }
    const head = gunRounds({ ...w.cannons[0], down: 0 }, 0).at(-1)!;
    expect(head[0]).toBeCloseTo(w.cannons[0].x, 5);
    expect(head[1]).toBeGreaterThan(w.cannons[0].y + 3);
  });

  it('un enregistrement abîmé est laissé de côté', () => {
    expect(parseGuns(null)).toEqual({});
    expect(parseGuns([1, 2])).toEqual({});
    const at = [0.56, 42.77];
    expect(parseGuns({ a: null, b: 'x', c: { dir: 'nord' }, d: { at }, e: { at: [500, 0], from: at }, f: { dir: 30, tilt: 900 }, g: { heaps: [[0.56, 42.77, 10, -4], ['x'], [0.56, 42.77, 10, 1e9]] } })).toEqual({
      f: { dir: 30, tilt: 45 },
      g: { heaps: [[0.56, 42.77, 10, heapMax(true)]] },
    });
  });

  it('un tas grossit tant que le canon ne tourne pas ; tourné, il en commence un autre', () => {
    const w = domain();
    const c = w.cannons[0];
    const h = heapFor(c, 0, 0, 0);
    h.volume = 5;
    expect(heapFor(c, 1, 1, 0)).toBe(h);
    for (let k = 1; k < 9; k++) heapFor(c, k * 10, 0, 0).volume = 10 + k;
    expect(c.heaps).toHaveLength(MOST_HEAPS);
    // Les plus gros restent, et celui qu'on fait.
    expect(c.heaps!.map((q) => q.volume)).toContain(18);
    expect(c.heaps).not.toContain(h);

    const pack = new SnowPack();
    const p = pileOfHeap({ x: 0, y: 0, dir: 0, volume: 20 }, true, 0, 1);
    layPile(pack, p);
    p.laid = true;
    growPile(pack, p, true, 80);
    expect(p.volume).toBe(80);
    expect(Math.abs(pack.volume() - 80)).toBeLessThan(8);
  });
});

describe('nivoculteur : les salles des machines du plan', () => {
  const house = (x0: number, y0: number, x1: number, y1: number) => ({ ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][] });

  it('le repère SDM1 ou SDM2 donne la porte, sur un mur du bâtiment tout proche', () => {
    const w = domain();
    w.buildings = [house(-140, 0, -120, 14), house(-110, 200, -106, 203)] as World['buildings'];
    w.signs = [
      { x: -104, y: 201, label: 'SDM2' },
      { x: -115, y: 7, label: 'SDM1' },
      { x: 0, y: 0, label: 'WC' },
    ] as World['signs'];
    const doors = plantDoors(w);
    expect(doors.map((d) => [d.which, d.name])).toEqual([[1, 'Salle des machines 1'], [2, 'Salle des machines 2']]);
    // Le mur est, du côté du repère ; elle regarde vers l'est, et l'on se tient devant.
    expect(doors[0].wall!.x).toBeCloseTo(-120, 5);
    expect(away(doors[0].out, Math.PI / 2)).toBeLessThan(0.01);
    expect(doors[0].x).toBeGreaterThan(-119);
    expect(Math.abs(heightAt(w, doors[0].x, doors[0].y) - 2000)).toBeLessThan(3);
    expect(doors[1].wall!.x).toBeCloseTo(-106, 5);
  });

  it('sans bâtiment, on entre au repère ; sans repère, pas de salle', () => {
    const w = domain();
    expect(plantDoors(w)).toEqual([]);
    w.signs = [{ x: -100, y: 50, label: 'Salle des machines' }] as World['signs'];
    expect(plantDoors(w)).toEqual([{ which: 1, name: 'Salle des machines 1', x: -100, y: 50, out: 0 }]);
  });
});
