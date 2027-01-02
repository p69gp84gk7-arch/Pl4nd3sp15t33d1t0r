/**
 * Les chocs du skieur, en calcul pur : contre un mur, un filet, un pylône ou un sapin, on ne
 * s'arrête plus net. En arrivant doucement (ou en frôlant), on glisse le long ; un vrai choc de
 * face fait tomber.
 */
import { wrap, type Skier } from './physics';

/** Vitesse vers l'obstacle (m/s) au-delà de laquelle on tombe. */
export const HARD_HIT = 5;

/**
 * Enlève la vitesse qui va vers l'obstacle ; (nx, ny) : direction qui s'en éloigne. Les skis se
 * remettent peu à peu le long de l'obstacle. Renvoie la force du choc (m/s vers l'obstacle).
 */
export function slideAlong(s: Skier, nx: number, ny: number): number {
  const l = Math.hypot(nx, ny);
  if (l < 1e-6) return 0;
  nx /= l;
  ny /= l;
  const [dx, dy] = [Math.sin(s.heading), Math.cos(s.heading)];
  let vx = s.speed * dx + s.side * dy;
  let vy = s.speed * dy - s.side * dx;
  const into = -(vx * nx + vy * ny);
  if (into > 0) {
    vx += nx * into;
    vy += ny * into;
  }
  // Skis tournés vers l'obstacle : ils pivotent vers le côté où l'on glisse déjà.
  const facing = -(dx * nx + dy * ny);
  if (facing > 0) {
    const along = Math.atan2(ny, -nx);
    const back = along + Math.PI;
    const to = Math.abs(wrap(along - s.heading)) <= Math.abs(wrap(back - s.heading)) ? along : back;
    s.heading += Math.max(-0.06, Math.min(0.06, wrap(to - s.heading)));
  }
  const [hx, hy] = [Math.sin(s.heading), Math.cos(s.heading)];
  s.speed = Math.max(0, vx * hx + vy * hy);
  s.side = (vx * hy - vy * hx) * 0.9;
  return Math.max(0, into);
}

/** Un rond : sa place, son rayon, sa hauteur (m ; 2,5 sans autre précision), et le numéro du canon si c'en est un. */
export type Round = [x: number, y: number, r: number, high?: number, gun?: number];

/** Des ronds (troncs, pylônes…) rangés par cases, pour trouver vite celui qu'on touche. */
export class RoundIndex {
  private cells = new Map<string, Round[]>();

  constructor(
    list: Iterable<Round>,
    private size = 12,
  ) {
    for (const o of list) {
      const k = `${Math.floor(o[0] / size)},${Math.floor(o[1] / size)}`;
      const at = this.cells.get(k);
      if (at) at.push(o);
      else this.cells.set(k, [o]);
    }
  }

  /** Les ronds proches du trait qui va de (ax, ay) à (bx, by) : à moins d'une case, parfois un peu plus. */
  *near(ax: number, ay: number, bx: number, by: number): Generator<Round> {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / this.size));
    const seen = new Set<string>();
    for (let k = 0; k <= n; k++) {
      const c = Math.floor((ax + ((bx - ax) * k) / n) / this.size);
      const r = Math.floor((ay + ((by - ay) * k) / n) / this.size);
      for (let i = c - 1; i <= c + 1; i++)
        for (let j = r - 1; j <= r + 1; j++) {
          const key = `${i},${j}`;
          if (seen.has(key)) continue;
          seen.add(key);
          yield* this.cells.get(key) ?? [];
        }
    }
  }

  /**
   * Le rond touché par un corps de rayon `body` en (x, y), le plus enfoncé s'il y en a plusieurs.
   * `above` : à quelle hauteur il passe (m) ; un saut franchit un canon, pas un pylône.
   */
  hit(x: number, y: number, body: number, above = 0): Round | undefined {
    const c = Math.floor(x / this.size);
    const r = Math.floor(y / this.size);
    let best: Round | undefined;
    let deep = 0;
    for (let i = c - 1; i <= c + 1; i++)
      for (let j = r - 1; j <= r + 1; j++)
        for (const o of this.cells.get(`${i},${j}`) ?? []) {
          const d = o[2] + body - Math.hypot(x - o[0], y - o[1]);
          if (d > deep && above <= (o[3] ?? 2.5)) {
            deep = d;
            best = o;
          }
        }
    return best;
  }
}
