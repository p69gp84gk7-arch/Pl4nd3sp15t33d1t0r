/**
 * Les obstacles d'une machine (dameuse, motoneige) : canons, pylônes, panneaux, sapins, bâtiments et
 * filets. La machine est faite de quelques ronds posés le long de son axe.
 */
import type { RoundIndex } from './collide';
import type { FenceSegment } from './planDetails';
import { buildingAt, inRing, outsideRing, type World } from './world';

export interface Obstacles {
  posts(): RoundIndex;
  trunks(): RoundIndex;
  fences(): FenceSegment[];
}

export interface Push {
  dx: number;
  dy: number;
  what: string;
}

export interface Body {
  /** Place des ronds le long de l'axe, et leur rayon (m). */
  rounds: readonly number[];
  round: number;
  /** De combien on peut frôler un tronc (m). */
  brush: number;
}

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
  const push = (x: number, y: number, why: string) => {
    dx += x;
    dy += y;
    what ||= why;
  };
  const R = body.round + room;
  for (const a of body.rounds) {
    const [x, y] = [s.x + a * Math.sin(s.heading), s.y + a * Math.cos(s.heading)];
    let post = o.posts().hit(x, y, R);
    if (post && skip(post[0], post[1])) post = undefined;
    const it = post ?? o.trunks().hit(x, y, R - body.brush);
    if (it) {
      const d = Math.hypot(x - it[0], y - it[1]) || 1e-3;
      const out = it[2] + (post ? R : R - body.brush) - d;
      push(((x - it[0]) / d) * out, ((y - it[1]) / d) * out, post ? 'post' : 'tree');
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
  return what ? { dx, dy, what } : undefined;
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
