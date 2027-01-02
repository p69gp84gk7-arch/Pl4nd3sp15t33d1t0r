import { describe, expect, it } from 'vitest';
import { RoundIndex, type Round } from '../src/game/collide';
import { hangRope, leadRope, pathLength, ropePath, type Bend, type Point, type RopeWorld } from '../src/game/winchRope';

const flat = (list: Round[], height: RopeWorld['height'] = () => 0): RopeWorld => {
  const index = new RoundIndex(list);
  return { near: (ax, ay, bx, by) => index.near(ax, ay, bx, by), height };
};
/** De combien le câble s'enfonce dans un rond (m). */
const inside = (path: Point[], [x, y, r]: Round): number => {
  let d = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [[ax, ay], [bx, by]] = [path[i - 1], path[i]];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    d = Math.min(d, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t));
  }
  return r - d;
};
/** Conduit la machine le long d'une ligne brisée, le câble accroché en (0, 0). */
function haul(w: RopeWorld, list: Round[], stops: Point[], each: (path: Point[], bends: Bend[]) => void = () => {}) {
  const bends: Bend[] = [];
  let was = stops[0];
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);
    for (let k = 1; k <= n; k++) {
      const to: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      leadRope([0, 0], 0.5, bends, was, to, 2, w);
      was = to;
      const path = ropePath([0, 0], bends, to);
      for (const o of list) expect(inside(path, o)).toBeLessThan(0.05);
      each(path, bends);
    }
  }
  return { bends, path: ropePath([0, 0], bends, was) };
}

describe('dameuse : le câble du treuil', () => {
  it('bute sur un arbre, le contourne, puis s’en libère au retour', () => {
    const tree: Round = [0, -50, 0.5, 7];
    const w = flat([tree]);
    // Descend à gauche de l'arbre, puis passe à droite en dessous : l'arbre retient le câble.
    const there = haul(w, [tree], [[-10, -20], [-10, -100], [30, -100]]);
    expect(there.bends).toHaveLength(1);
    expect(pathLength(there.path)).toBeGreaterThan(Math.hypot(30, 100));
    expect(there.path.some(([x, y]) => Math.hypot(x, y + 50) < 0.7)).toBe(true);
    const back = haul(w, [tree], [[-10, -20], [-10, -100], [30, -100], [-10, -100]]);
    expect(back.bends).toHaveLength(0);
    expect(back.path).toHaveLength(2);
  });

  it('suit plusieurs obstacles à la fois, sans en traverser un seul', () => {
    const list: Round[] = [[0, -30, 0.4, 7], [3, -55, 0.6, 9], [6, -75, 0.4, 7], [-6, -60, 0.5, 7], [14, -90, 0.5, 7]];
    let most = 0;
    haul(flat(list), list, [[-12, -12], [-14, -110], [40, -110], [45, -60], [40, -110], [-30, -115], [-40, -60]], (_p, b) => (most = Math.max(most, b.length)));
    expect(most).toBeGreaterThan(1);
  });

  it('un arbre déjà sur la ligne au moment d’accrocher est contourné par le plus court', () => {
    const tree: Round = [0.2, -15, 0.5, 7];
    const bends: Bend[] = [];
    leadRope([0, 0], 0.5, bends, [0, -25], [0, -25], 2, flat([tree]));
    expect(bends).toHaveLength(1);
    expect(inside(ropePath([0, 0], bends, [0, -25]), tree)).toBeLessThan(0.05);
  });

  it('tendu au-dessus d’un vallon, il passe plus haut que les canons', () => {
    const gun: Round = [0, -50, 0.6, 4];
    const bends: Bend[] = [];
    const valley = (_x: number, y: number) => -20 * Math.sin((-y / 100) * Math.PI);
    leadRope([0, 0], 0.5, bends, [-1, -100], [1, -100], 2, flat([gun], valley));
    expect(bends).toHaveLength(0);
  });

  it('appuie contre le pied d’un canon, pas en l’air contre sa perche penchée', () => {
    const gun: Round = [0, -50, 0.6, 4, 12];
    const bends: Bend[] = [];
    const slope = (_x: number, y: number) => 0.3 * y;
    leadRope([0, 0], 0.5, bends, [-8, -80], [8, -80], slope(0, -80) + 3, flat([gun], slope));
    expect(bends).toHaveLength(1);
    const line = hangRope(ropePath([0, 0], bends, [8, -80]), 0.5, slope(0, -80) + 3, 20000, slope);
    const near = line.filter(([x, y]) => Math.hypot(x, y + 50) < 0.7);
    expect(near.length).toBeGreaterThan(0);
    for (const [x, y, z] of near) expect(z - slope(x, y)).toBeLessThan(1);
  });

  it('repose sur les bosses, se creuse au-dessus des creux, et moins quand il tire fort', () => {
    const ground = (_x: number, y: number) => -0.3 * -y + 3 * Math.sin(y / 20);
    const hang = (pull: number) => hangRope([[0, 0], [0, -300]], 0.5, ground(0, -300) + 2, pull, ground);
    const [slack, tight] = [hang(3000), hang(40000)];
    for (const list of [slack, tight]) {
      // Jamais sous la neige (aux bouts, il tient à l'ancrage et à la flèche).
      for (const [x, y, z] of list.slice(1, -1)) expect(z).toBeGreaterThan(ground(x, y));
      expect(list[0]).toEqual([0, -300, ground(0, -300) + 2]);
      expect(list.at(-1)).toEqual([0, 0, 0.5]);
      for (const p of list) expect(p.every(Number.isFinite)).toBe(true);
    }
    const lie = (l: typeof slack) => l.filter(([x, y, z]) => z - ground(x, y) < 0.06).length;
    expect(lie(slack)).toBeGreaterThan(3);
    const high = (l: typeof slack) => l.reduce((a, [x, y, z]) => a + z - ground(x, y), 0);
    expect(high(tight)).toBeGreaterThan(high(slack));
  });
});
