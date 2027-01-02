import { describe, expect, it } from 'vitest';
import { bankAt, bankRelief, type Bank } from '../src/game/bank';
import { axisOf, bendPiece, courseLine, curve, endAt, endOf, fullLength, knotsOf, lengthOf, moveAlong, pieces, type Course } from '../src/game/course';
import { areaOf, crossAt, type Point, type Ring } from '../src/game/rings';
import { emptyWorld, Frame, heightAt, type World } from '../src/game/world';

const box = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** Une piste droite de 40 m de large, qui descend du nord au sud sur 600 m. */
const LANE = [box(-20, -300, 20, 300)];
/** Son axe, du haut vers le bas. */
const fresh = (rings = LANE): Course => {
  const axis = axisOf(rings);
  const was = knotsOf(axis[0][1] > axis[axis.length - 1][1] ? axis : [...axis].reverse());
  return { was, now: was, before: 0, cut: [0, 0] };
};
const wide = (rings: Ring[], x: number, y: number) => (crossAt(rings, x, y)?.half ?? 0) * 2;
const top = (rings: Ring[][]) => Math.max(...rings.flat(2).map((p) => p[1]));
const low = (rings: Ring[][]) => Math.min(...rings.flat(2).map((p) => p[1]));
const around = (c: Course, k: number, dx: number, dy: number): Course => ({ ...c, now: c.now.map((p, i): Point => (i === k ? [p[0] + dx, p[1] + dy] : p)) });

/** Un virage en épingle, large de 30 m. */
const HAIRPIN: Ring = [[0, 0], [400, 0], [400, 110], [0, 110], [0, 80], [370, 80], [370, 30], [0, 30]];

describe('le tracé d’une piste', () => {
  it('l’axe va d’un bout à l’autre, au milieu', () => {
    const axis = axisOf(LANE);
    expect(lengthOf(axis)).toBeGreaterThan(500);
    for (const [x] of axis) expect(Math.abs(x)).toBeLessThan(3);
    expect(fullLength(LANE, axis)).toBeCloseTo(600, -1);
  });

  it('dans une épingle, l’axe suit la neige et ne coupe pas au plus court', () => {
    const axis = axisOf([HAIRPIN]);
    expect(Math.max(...axis.map((p) => p[0]))).toBeGreaterThan(372);
    expect(lengthOf(axis)).toBeGreaterThan(720);
    for (const [x, y] of axis) expect(crossAt([HAIRPIN], x, y)).toBeDefined();
  });

  it('la courbe passe par tous ses points', () => {
    const pts: Point[] = [[0, 0], [100, 20], [180, -40]];
    const c = curve(pts, [5, 5]);
    expect(c).toHaveLength(11);
    expect([c[0], c[5], c[10]]).toEqual(pts);
  });

  it('sans changement, la piste reste la même', () => {
    const [same] = bendPiece(LANE, fresh());
    expect(same).toHaveLength(1);
    expect(areaOf(same[0])).toBeGreaterThan(40 * 600 - 60);
    expect(areaOf(same[0])).toBeLessThan(40 * 600 + 10);
  });

  it('un point tiré déplace la piste là, à la même largeur ; le reste ne bouge pas', () => {
    const c = fresh();
    const k = Math.floor(c.was.length / 2);
    const [, y] = c.was[k];
    const rings = bendPiece(LANE, around(c, k, 60, 0)).flat();
    expect(crossAt(rings, c.was[k][0] + 60, y)).toBeDefined();
    expect(crossAt(rings, -10, y)).toBeUndefined();
    expect(wide(rings, c.was[k][0] + 60, y)).toBeCloseTo(40, -0.5);
    expect(wide(rings, 0, 290)).toBeCloseTo(40, 0);
    expect(wide(rings, 0, -250)).toBeCloseTo(40, 0);
  });

  it('un trou dans la piste suit le tracé', () => {
    const rings = [LANE[0], [...box(-6, -20, 6, 20)].reverse() as Ring];
    const c = fresh(LANE);
    const k = c.was.findIndex((p) => Math.abs(p[1]) < 60);
    const out = bendPiece(rings, around(c, k, 30, 0));
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(2);
    expect(areaOf(out[0][1])).toBeLessThan(-300);
  });

  it('allongée vers le bas, puis raccourcie en haut', () => {
    const long = endAt(fresh(), 1, [0, -480]);
    expect(endOf(long, 1)).toBeGreaterThan(180);
    const more = bendPiece(LANE, long);
    expect(more).toHaveLength(1);
    // L'axe s'arrête un peu avant le bord : le bord, lui, avance d'autant.
    expect(low(more)).toBeCloseTo(-300 - endOf(long, 1), -1);
    expect(Math.abs(wide(more.flat(), 0, -400) - 40)).toBeLessThan(2);
    const short = endAt(long, 0, [0, 200]);
    expect(endOf(short, 0)).toBeLessThan(-70);
    const less = bendPiece(LANE, short);
    expect(top(less)).toBeCloseTo(200, -0.7);
    expect(low(less)).toBeCloseTo(low(more), 0);
    expect(wide(less.flat(), 0, 150)).toBeCloseTo(40, 0);
    expect(courseLine(short)[0][1]).toBeCloseTo(200, 0);
  });

  it('on revient à la longueur d’origine, et le bout ajouté peut tourner', () => {
    const c = fresh();
    const end = c.was[c.was.length - 1];
    const back = endAt(endAt(c, 1, [0, -500]), 1, end);
    expect(endOf(back, 1)).toBeCloseTo(0, 0);
    expect(back.now).toHaveLength(c.now.length);
    const turned = bendPiece(LANE, endAt(c, 1, [150, -420])).flat();
    expect(crossAt(turned, 148, -418)).toBeDefined();
    expect(crossAt(turned, 0, -420)).toBeUndefined();
  });

  it('une piste ne disparaît jamais en la raccourcissant', () => {
    const c = endAt(endAt(fresh(), 0, [0, -250]), 1, [0, 300]);
    expect(areaOf(bendPiece(LANE, c)[0][0])).toBeGreaterThan(30 * 40);
  });

  it('ce qui est posé sur la piste la suit quand le tracé change', () => {
    const c = fresh();
    const k = Math.floor(c.was.length / 2);
    const now = around(c, k, 60, 0);
    const [x, y] = c.was[k];
    const there = moveAlong(c, now, x + 10, y);
    expect([there.x, there.y]).toEqual([expect.closeTo(x + 70, 0), expect.closeTo(y, -0.5)]);
    const home = moveAlong(now, c, there.x, there.y);
    expect([home.x, home.y]).toEqual([expect.closeTo(x + 10, -0.5), expect.closeTo(y, -0.5)]);
  });

  it('les morceaux séparés : chacun garde ses trous', () => {
    const hole = [...box(110, 10, 120, 20)].reverse() as Ring;
    const out = pieces([box(0, 0, 50, 50), hole, box(100, 0, 150, 50)]);
    expect(out.map((p) => p.length)).toEqual([1, 2]);
  });
});

describe('le dévers', () => {
  /** Un versant qui descend de 30 % vers le sud et de 12 % vers l'est. */
  const hill = (cell = 4): World => {
    const w = emptyWorld(new Frame(0.56, 42.77), [-200, -400, 200, 400], cell);
    for (let r = 0; r < w.rows; r++)
      for (let c = 0; c < w.cols; c++) {
        const [x, y] = [w.west + (c + 0.5) * cell, w.north - (r + 0.5) * cell];
        w.h[r * w.cols + c] = 1800 + y * 0.3 - x * 0.12;
      }
    return w;
  };
  const EAST = Math.PI / 2;
  const line = axisOf(LANE);
  const at = (w: World, y: number) => bankAt((a, b) => heightAt(w, a, b), LANE, 0, y, EAST);
  const tilted = (over: Partial<Bank>) => {
    const w = hill();
    bankRelief(w, (x, y) => heightAt(w, x, y), { rings: LANE, line, x: 0, y: 0, dir: EAST, slope: 0, ...over });
    return w;
  };

  it('se mesure d’un bord à l’autre', () => {
    const w = hill();
    expect(at(w, 0)).toBeCloseTo(0.12, 3);
    expect(bankAt((a, b) => heightAt(w, a, b), LANE, 0, 0, -EAST)).toBeCloseTo(-0.12, 3);
  });

  it('toute la piste à plat en travers : le milieu garde son altitude, la pente en long aussi', () => {
    const w = tilted({});
    const was = hill();
    for (const y of [-250, 0, 250]) {
      expect(Math.abs(at(w, y))).toBeLessThan(0.015);
      expect(heightAt(w, 0, y)).toBeCloseTo(heightAt(was, 0, y), 0);
    }
    expect(heightAt(w, 0, 100) - heightAt(w, 0, -100)).toBeCloseTo(60, 0);
    // Le talus rejoint le terrain.
    expect(heightAt(w, 70, 0)).toBeCloseTo(heightAt(was, 70, 0), 1);
    expect(Math.abs(heightAt(w, 26, 0) - heightAt(was, 26, 0))).toBeGreaterThan(0.8);
  });

  it('à un endroit seulement, d’un côté ou de l’autre', () => {
    const w = tilted({ slope: -0.1, reach: 80 });
    for (const y of [0, 30]) expect(Math.abs(at(w, y) + 0.1)).toBeLessThan(0.015);
    expect(at(w, 200)).toBeCloseTo(0.12, 2);
    expect(at(tilted({ dir: -EAST, slope: 0.1, reach: 80 }), 0)).toBeCloseTo(at(w, 0), 3);
  });

  it('suit un virage : le côté bas reste du même côté de la piste', () => {
    const w = emptyWorld(new Frame(0.56, 42.77), [-100, -100, 500, 220], 4);
    w.h.fill(1800);
    const rings = [HAIRPIN];
    // Le bord extérieur (sud) du premier bras devient le bas : au deuxième bras, c'est le nord.
    bankRelief(w, (x, y) => heightAt(w, x, y), { rings, line: axisOf(rings), x: 150, y: 15, dir: Math.PI, slope: 0.1 });
    const h = (x: number, y: number) => heightAt(w, x, y);
    expect(h(150, 24) - h(150, 6)).toBeCloseTo(1.8, 0);
    expect(h(150, 86) - h(150, 104)).toBeCloseTo(1.8, 0);
  });
});
