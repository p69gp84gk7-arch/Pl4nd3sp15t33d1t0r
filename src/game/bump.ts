/**
 * Les obstacles d'une machine (dameuse, motoneige) : canons, pylônes, panneaux, sapins, bâtiments et
 * filets. La machine est faite de quelques ronds posés le long de son axe.
 */
import type { Round, RoundIndex } from './collide';
import type { FenceSegment } from './planDetails';
import type { Solids } from './solids';
import { buildingAt, inRing, outsideRing, type World } from './world';

export interface Obstacles {
  posts(): RoundIndex;
  trunks(): RoundIndex;
  fences(): FenceSegment[];
  /** Les gares des remontées. */
  solids(): Solids;
  /** Renverse le canon `gun`, qui tombe vers `dir` (radians). `skip` : celui qu'on tire. */
  knock(gun: number, dir: number, skip?: number): void;
}

export interface Push {
  dx: number;
  dy: number;
  what: string;
  /** Le canon touché (son numéro dans le domaine). */
  gun?: number;
}

export interface Body {
  /** Place des ronds le long de l'axe, et leur rayon (m). */
  rounds: readonly number[];
  round: number;
  /** De combien on peut frôler un tronc (m). */
  brush: number;
  /** Ce qui dépasse sur les côtés (lame, fraise) : place en avant, à droite, et rayon (m). Ils n'arrêtent que sur du dur. */
  sides?: readonly (readonly [along: number, right: number, r: number])[];
}

/** Ce qu'est un rond : un canon, un pylône (haut), ou un panneau. */
const nameOf = (o: Round): string => (o[4] !== undefined ? 'gun' : (o[3] ?? 0) > 3 ? 'pylon' : 'post');

/** De combien repousser la machine, et ce qu'elle touche. `more` : d'autres obstacles, autour d'un rond. */
export function touching(
  w: World,
  o: Obstacles,
  body: Body,
  s: { x: number; y: number; heading: number },
  room = 0,
  skip: (x: number, y: number) => boolean = () => false,
  more?: (x: number, y: number, r: number, push: (dx: number, dy: number, what: string) => void) => void,
): Push | undefined {
  let [dx, dy, what] = [0, 0, ''];
  let gun: number | undefined;
  const push = (x: number, y: number, why: string) => {
    dx += x;
    dy += y;
    what ||= why;
  };
  const R = body.round + room;
  const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
  /** Un poteau, un pylône ou un canon, autour d'un rond de la machine. */
  const postAt = (x: number, y: number, r: number): Round | undefined => {
    const post = o.posts().hit(x, y, r);
    if (!post || skip(post[0], post[1])) return undefined;
    gun ??= post[4];
    return post;
  };
  const station = (x: number, y: number, r: number) => {
    const p = o.solids().push(x, y, r);
    if (p) push(p[0], p[1], 'lift');
  };
  for (const [a, b, size] of body.sides ?? []) {
    const r = size + room;
    const [x, y] = [s.x + a * sn + b * c, s.y + a * c - b * sn];
    const post = postAt(x, y, r);
    if (post) {
      const d = Math.hypot(x - post[0], y - post[1]) || 1e-3;
      push(((x - post[0]) / d) * (post[2] + r - d), ((y - post[1]) / d) * (post[2] + r - d), nameOf(post));
    }
    station(x, y, r);
  }
  for (const a of body.rounds) {
    const [x, y] = [s.x + a * sn, s.y + a * c];
    const post = postAt(x, y, R);
    station(x, y, R);
    const it = post ?? o.trunks().hit(x, y, R - body.brush);
    if (it) {
      const d = Math.hypot(x - it[0], y - it[1]) || 1e-3;
      const out = it[2] + (post ? R : R - body.brush) - d;
      push(((x - it[0]) / d) * out, ((y - it[1]) / d) * out, post ? nameOf(post) : 'tree');
    }
    const house = buildingAt(w, x, y) ?? w.buildings.find((b) => Math.hypot(b.ring[0][0] - x, b.ring[0][1] - y) < 80 && ringDistance(b.ring, x, y) < R);
    if (house) {
      const [ox, oy] = outsideRing(house.ring, x, y, 0);
      const inside = inRing(house.ring, x, y);
      const d = Math.hypot(x - ox, y - oy) || 1e-3;
      const k = inside ? -(R + d) / d : (R - d) / d;
      if (inside || d < R) push((x - ox) * k, (y - oy) * k, 'house');
    }
    for (const f of o.fences()) {
      const [px, py] = nearestOn(f.a, f.b, x, y);
      const d = Math.hypot(x - px, y - py);
      if (d < R && d > 1e-3) push(((x - px) / d) * (R - d), ((y - py) / d) * (R - d), 'fence');
    }
    more?.(x, y, R, push);
  }
  return what ? { dx, dy, what, ...(gun === undefined ? {} : { gun }) } : undefined;
}

/**
 * Une machine rapide avance de plus d'un pas entre deux images : on regarde aussi le chemin, pour ne
 * rien traverser. Ramène `s` au premier endroit où elle touche quelque chose, en partant de `from`.
 */
export function sweep(from: { x: number; y: number }, s: { x: number; y: number }, hits: (x: number, y: number) => boolean, step = 0.4): boolean {
  const [dx, dy] = [s.x - from.x, s.y - from.y];
  const d = Math.hypot(dx, dy);
  // Un vrai déplacement, pas un changement de place.
  if (d < step || d > 8) return false;
  const n = Math.ceil(d / step);
  for (let k = 1; k < n; k++) {
    const [x, y] = [from.x + (dx * k) / n, from.y + (dy * k) / n];
    if (!hits(x, y)) continue;
    [s.x, s.y] = [x, y];
    return true;
  }
  return false;
}

export function nearestOn(a: [number, number], b: [number, number], x: number, y: number): [number, number] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [a[0] + dx * t, a[1] + dy * t];
}

export function ringDistance(ring: [number, number][], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [px, py] = nearestOn(ring[j], ring[i], x, y);
    best = Math.min(best, Math.hypot(x - px, y - py));
  }
  return best;
}
