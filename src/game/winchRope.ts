/**
 * Le câble du treuil, en calcul pur : tendu de l'ancrage à la machine, il bute sur ce qui dépasse
 * (tronc, pylône, canon, coin de mur) et le contourne, puis s'en libère quand la machine revient dans
 * l'axe. Entre ses appuis, il se creuse selon sa tension ; sur une bosse, il repose sur la neige.
 */
import type { Round } from './collide';
import { wrap } from './physics';

/** Un point du tracé ; `up` : la hauteur au-dessus de la neige où l'obstacle le tient. */
export type Point = [x: number, y: number, up?: number];

/** Un appui du câble : le rond qu'il contourne, de quel côté, et de combien il tourne (radians). */
export interface Bend {
  x: number;
  y: number;
  r: number;
  /** Le rond est à gauche du câble (1) ou à droite (−1), en allant de l'ancrage vers la machine. */
  side: 1 | -1;
  turn: number;
  /** Le câble ne monte pas plus haut contre lui (m) : le pied d'un canon, pas sa perche penchée. */
  up?: number;
}

/** Ce qui arrête le câble : les ronds proches d'un trait, et la hauteur de la neige. */
export interface RopeWorld {
  near(ax: number, ay: number, bx: number, by: number): Iterable<Round>;
  height(x: number, y: number): number;
}

/** Poids du câble (N par mètre ; 11 mm d'acier), et tension qu'il garde toujours (N). */
const WEIGHT = 5.6;
const SLACK = 3200;
/** Jeu entre le câble et l'obstacle (m). */
const ROOM = 0.06;
/** Plus d'appuis que cela, le câble serait emmêlé. */
const MOST = 14;
/** Où il appuie contre un canon : sur son pied (m). */
const GUN_FOOT = 0.9;

/** Là où le câble touche le rond, quand il arrive (ou repart) dans la direction (dx, dy). */
function touch(b: Bend, dx: number, dy: number): Point {
  const d = Math.hypot(dx, dy) || 1;
  return [b.x + (dy / d) * b.r * b.side, b.y - (dx / d) * b.r * b.side, b.up];
}

/** Le tracé vu de dessus, de l'ancrage à la machine ; il épouse chaque obstacle. */
export function ropePath(from: Point, bends: readonly Bend[], to: Point): Point[] {
  const out: Point[] = [from];
  bends.forEach((b, i) => {
    const [px, py] = i ? [bends[i - 1].x, bends[i - 1].y] : from;
    const [qx, qy] = i + 1 < bends.length ? [bends[i + 1].x, bends[i + 1].y] : to;
    const start = Math.atan2(b.y - py, b.x - px);
    const n = Math.max(1, Math.ceil(Math.abs(b.turn) / 0.5));
    for (let k = 0; k <= n; k++) {
      const a = start + (wrap(Math.atan2(qy - b.y, qx - b.x) - start) * k) / n;
      out.push(touch(b, Math.cos(a), Math.sin(a)));
    }
  });
  out.push(to);
  return out;
}

export const pathLength = (p: readonly Point[]): number => p.reduce((a, q, i) => a + (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

/** Le dernier point fixe du câble avant la machine. */
function last(from: Point, bends: readonly Bend[], to: Point): Point {
  const b = bends.at(-1);
  return b ? touch(b, to[0] - b.x, to[1] - b.y) : from;
}

/**
 * La machine est passée de `was` à `to` : le câble se dégage de ce qu'il ne touche plus, et s'appuie
 * sur ce qu'il rencontre. Modifie `bends` ; renvoie ce qu'il vient de toucher.
 */
export function leadRope(from: Point, z: number, bends: Bend[], was: Point, to: Point, toZ: number, w: RopeWorld): Round | undefined {
  let met: Round | undefined;
  // 1. Se libérer : en ligne droite, le dernier obstacle ne gêne plus.
  for (;;) {
    const b = bends.at(-1);
    if (!b) break;
    const [px, py] = bends.length > 1 ? [bends[bends.length - 2].x, bends[bends.length - 2].y] : from;
    const [d1, d2] = [Math.hypot(b.x - px, b.y - py), Math.hypot(to[0] - b.x, to[1] - b.y)];
    const now = wrap(Math.atan2(to[1] - b.y, to[0] - b.x) - Math.atan2(b.y - py, b.x - px));
    b.turn += wrap(now - b.turn);
    const free = -(Math.asin(Math.min(1, b.r / (d1 || 1))) + Math.asin(Math.min(1, b.r / (d2 || 1))));
    if (b.side * b.turn >= free - 0.002) break;
    bends.pop();
  }
  // 2. Buter : le premier obstacle rencontré entre l'ancienne position et la nouvelle, puis le suivant.
  for (let k = 0; k < 6 && bends.length < MOST; k++) {
    const own = bends.at(-1);
    const [ax, ay] = last(from, bends, to);
    const az = own ? w.height(ax, ay) + 0.5 : z;
    const [dx, dy] = [to[0] - ax, to[1] - ay];
    const len = Math.hypot(dx, dy);
    if (len < 1) break;
    const [ox, oy] = [was[0] - ax, was[1] - ay];
    const old = Math.hypot(ox, oy) || 1;
    let best: { o: Round; side: 1 | -1; r: number; gap: number } | undefined;
    for (const o of w.near(ax, ay, to[0], to[1])) {
      if (bends.some((b) => b.x === o[0] && b.y === o[1])) continue;
      const r = o[2] + ROOM;
      const [cx, cy] = [o[0] - ax, o[1] - ay];
      const t = (cx * dx + cy * dy) / len;
      if (t <= 0 || t >= len || Math.hypot(cx, cy) < r + (own ? 0 : 0.9) || Math.hypot(o[0] - to[0], o[1] - to[1]) < r + 0.3) continue;
      const before = (ox * cy - oy * cx) / old;
      const side = before >= 0 ? 1 : -1;
      if (side * ((dx * cy - dy * cx) / len) >= r - 0.005) continue;
      // Assez haut au-dessus d'un creux, il passe par-dessus.
      if (az + ((toZ - az) * t) / len - w.height(o[0], o[1]) > (o[3] ?? 2.5)) continue;
      const gap = (side * before - r) / t;
      if (!best || gap < best.gap) best = { o, side, r, gap };
    }
    if (!best) break;
    const { o, side, r } = best;
    const [px, py] = bends.length ? [bends.at(-1)!.x, bends.at(-1)!.y] : from;
    bends.push({ x: o[0], y: o[1], r, side, up: o[4] === undefined ? undefined : GUN_FOOT, turn: wrap(Math.atan2(to[1] - o[1], to[0] - o[0]) - Math.atan2(o[1] - py, o[0] - px)) });
    met ??= o;
  }
  return met;
}

/** Le câble dans l'espace, de la machine à l'ancrage : `n` points, plus serrés près de la machine. */
export function hangRope(path: readonly Point[], z: number, toZ: number, pull: number, height: (x: number, y: number) => number, n = 160): [x: number, y: number, z: number][] {
  const p = [...path].reverse();
  const at = [0];
  for (let i = 1; i < p.length; i++) at.push(at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const long = at[at.length - 1];
  // Les points : tous les appuis, et le reste réparti.
  const free = Math.max(2, n - Math.max(0, p.length - 2));
  const s = [...Array.from({ length: free }, (_, i) => (i / (free - 1)) ** 1.6 * long), ...at.slice(1, -1)].sort((a, b) => a - b).slice(0, n);
  s[s.length - 1] = long;
  const held = new Map(at.slice(1, -1).flatMap((d, i) => (p[i + 1][2] === undefined ? [] : [[d, p[i + 1][2]!] as const])));
  let k = 0;
  const pts = s.map((d, i): [number, number, number] => {
    while (k < p.length - 2 && at[k + 1] < d) k++;
    const t = at[k + 1] > at[k] ? Math.min(1, (d - at[k]) / (at[k + 1] - at[k])) : 0;
    const [x, y] = [p[k][0] + (p[k + 1][0] - p[k][0]) * t, p[k][1] + (p[k + 1][1] - p[k][1]) * t];
    return [x, y, i === 0 ? toZ : i === s.length - 1 ? z : height(x, y) + (held.get(s[i]) ?? 0.04)];
  });
  // Tendu, il ne touche la neige que sur les bosses : l'enveloppe du dessus.
  const hull: number[] = [];
  let fixed = 0;
  for (let i = 0; i < pts.length; i++) {
    while (hull.length > fixed + 1) {
      const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]];
      if ((pts[b][2] - pts[a][2]) * (s[i] - s[a]) > (pts[i][2] - pts[a][2]) * (s[b] - s[a])) break;
      hull.pop();
    }
    hull.push(i);
    if (held.has(s[i])) fixed = hull.length - 1;
  }
  // Entre deux appuis, il pèse : plus la portée est longue et la tension faible, plus il se creuse.
  const drop = WEIGHT / (2 * Math.max(SLACK, pull));
  for (let h = 1; h < hull.length; h++) {
    const [a, b] = [hull[h - 1], hull[h]];
    for (let i = a + 1; i < b; i++) {
      const t = (s[i] - s[a]) / (s[b] - s[a] || 1);
      const line = pts[a][2] + (pts[b][2] - pts[a][2]) * t;
      pts[i][2] = Math.max(pts[i][2], line - drop * (s[i] - s[a]) * (s[b] - s[i]));
    }
  }
  return pts;
}
