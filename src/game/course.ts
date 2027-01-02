/**
 * Le tracé d'une piste, en calcul pur : son axe (une ligne au milieu, du haut vers le bas), et de quoi
 * la déplacer, l'allonger ou la raccourcir en tirant sur cet axe. Ses bords suivent et gardent leur
 * largeur ; ce qui n'est pas touché ne bouge pas.
 */
import { areaOf, edgesAt, reshape, type Point, type Ring } from './rings';

/** Un tracé changé : les points de l'axe sur le plan, et où ils sont maintenant (m). */
export interface Course {
  was: Point[];
  now: Point[];
  /** Points ajoutés au-delà du premier bout (les premiers de `now`) ; les derniers en trop prolongent l'autre bout. */
  before: number;
  /** Ce qui est coupé à chaque bout de l'axe du plan (m). */
  cut: [number, number];
}

/** Une ligne suivie pas à pas : ses points, leur direction (radians, 0 = nord, sans saut) et la distance depuis le départ. */
interface Track {
  pts: Point[];
  dir: number[];
  at: number[];
}

const dist = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const lengthOf = (line: Point[]): number => line.reduce((a, p, i) => (i ? a + dist(line[i - 1], p) : 0), 0);

/** Une courbe douce qui passe par ces points, coupée en autant de pas que demandé entre deux points. */
export function curve(points: Point[], steps: number[]): Point[] {
  const n = points.length;
  if (n < 2) return [...points];
  const out: Point[] = [points[0]];
  const P = (i: number): Point => {
    if (i < 0) return [2 * points[0][0] - points[1][0], 2 * points[0][1] - points[1][1]];
    if (i >= n) return [2 * points[n - 1][0] - points[n - 2][0], 2 * points[n - 1][1] - points[n - 2][1]];
    return points[i];
  };
  for (let i = 0; i + 1 < n; i++) {
    const [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    // Espacés selon la distance entre les points : la courbe ne fait pas de boucle.
    const t1 = Math.sqrt(Math.max(0.5, dist(a, b)));
    const t2 = t1 + Math.sqrt(Math.max(0.5, dist(b, c)));
    const t3 = t2 + Math.sqrt(Math.max(0.5, dist(c, d)));
    const mix = (p: Point, q: Point, s: number, e: number, t: number): Point => [(p[0] * (e - t) + q[0] * (t - s)) / (e - s), (p[1] * (e - t) + q[1] * (t - s)) / (e - s)];
    for (let k = 1; k <= steps[i]; k++) {
      const t = t1 + ((t2 - t1) * k) / steps[i];
      const [x, y, z] = [mix(a, b, 0, t1, t), mix(b, c, t1, t2, t), mix(c, d, t2, t3, t)];
      const [u, v] = [mix(x, y, 0, t2, t), mix(y, z, t1, t3, t)];
      out.push(k === steps[i] ? points[i + 1] : mix(u, v, t1, t2, t));
    }
  }
  return out;
}

function track(pts: Point[]): Track {
  const at = [0];
  const dir: number[] = [];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + dist(pts[i - 1], pts[i]));
  for (let i = 0; i < pts.length; i++) {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
    let d = Math.atan2(b[0] - a[0], b[1] - a[1]);
    if (i) d += 2 * Math.PI * Math.round((dir[i - 1] - d) / (2 * Math.PI));
    dir.push(d);
  }
  return { pts, dir, at };
}

/** L'endroit d'une ligne le plus près d'un point. */
export interface Foot {
  /** Le point de la ligne juste avant, et la part du pas fait vers le suivant (0 à 1). */
  i: number;
  u: number;
  /** Distance depuis le départ (m), et distance au point. */
  s: number;
  d: number;
}

export function footOn(line: Point[], x: number, y: number): Foot {
  let best: Foot = { i: 0, u: 0, s: 0, d: Infinity };
  let s = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i];
    const [dx, dy] = [line[i + 1][0] - ax, line[i + 1][1] - ay];
    const len = Math.hypot(dx, dy);
    const u = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len))) : 0;
    const d = Math.hypot(x - ax - dx * u, y - ay - dy * u);
    if (d < best.d) best = { i, u, s: s + u * len, d };
    s += len;
  }
  return best;
}

/** Le point à `s` mètres du départ d'une ligne, et sa direction (radians). */
export function alongLine(line: Point[], s: number): { x: number; y: number; dir: number } {
  let left = Math.max(0, s);
  for (let i = 0; i + 1 < line.length; i++) {
    const len = dist(line[i], line[i + 1]);
    if (left <= len || i + 2 === line.length) {
      const u = len ? Math.min(1, left / len) : 0;
      const [a, b] = [line[i], line[i + 1]];
      return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, dir: Math.atan2(b[0] - a[0], b[1] - a[1]) };
    }
    left -= len;
  }
  return { x: line[0]?.[0] ?? 0, y: line[0]?.[1] ?? 0, dir: 0 };
}

const STEP = 4;
/** Distance (m) entre les points qu'on tire, environ. */
const KNOT = 90;
const stepsOf = (points: Point[]) => points.slice(1).map((p, i) => Math.max(2, Math.ceil(dist(points[i], p) / STEP)));

/** Les deux courbes d'un tracé, pas à pas, et la place de l'axe du plan dans la nouvelle. */
function tracksOf(c: Course): { was: Track; now: Track; from: number; to: number; ends: [number, number] } {
  const main = c.now.slice(c.before, c.before + c.was.length);
  // Les mêmes pas sur les deux courbes : ceux de la plus longue.
  const [a, b] = [stepsOf(c.was), stepsOf(main)];
  const steps = a.map((n, i) => Math.max(n, b[i]));
  const head = stepsOf(c.now.slice(0, c.before + 1));
  const tail = stepsOf(c.now.slice(c.before + c.was.length - 1));
  const was = track(curve(c.was, steps));
  const from = head.reduce((x, y) => x + y, 0);
  const total = was.at[was.at.length - 1];
  return { was, now: track(curve(c.now, [...head, ...steps, ...tail])), from, to: from + was.pts.length - 1, ends: [c.cut[0], total - c.cut[1]] };
}

/** La nouvelle ligne du milieu, d'un bout à l'autre, sans ce qui est coupé. */
export function courseLine(c: Course): Point[] {
  const { was, now, from, ends } = tracksOf(c);
  const at = (s: number) => pointAt(now, from, was, s);
  const inner = was.pts.flatMap((_, i) => (was.at[i] > ends[0] + 0.01 && was.at[i] < ends[1] - 0.01 ? [now.pts[from + i]] : []));
  const a = c.cut[0] > 0 ? [at(ends[0]).p] : now.pts.slice(0, from + 1);
  const b = c.cut[1] > 0 ? [at(ends[1]).p] : now.pts.slice(from + was.pts.length - 1);
  return [...a, ...inner, ...b];
}

/** Le point de la nouvelle courbe qui répond à `s` mètres de l'axe du plan, et sa direction. */
function pointAt(now: Track, from: number, was: Track, s: number): { p: Point; dir: number; old: number } {
  let i = 0;
  while (i + 2 < was.at.length && was.at[i + 1] < s) i++;
  const u = Math.max(0, Math.min(1, (s - was.at[i]) / (was.at[i + 1] - was.at[i] || 1)));
  const mix = (a: number, b: number) => a + (b - a) * u;
  const [a, b] = [now.pts[from + i], now.pts[from + i + 1]];
  return { p: [mix(a[0], b[0]), mix(a[1], b[1])], dir: mix(now.dir[from + i], now.dir[from + i + 1]), old: mix(was.dir[i], was.dir[i + 1]) };
}

const turn = (x: number, y: number, a: number): Point => {
  // Vers la droite (sens des aiguilles d'une montre), comme les caps.
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [x * c + y * s, y * c - x * s];
};

/** Où va un point du plan, et de combien la piste tourne là (radians). `end` : au-delà d'un bout (−1, 1). */
function mover(c: Course): { move(p: Point): { to: Point; turned: number; end: -1 | 0 | 1; side: number; lost?: true }; ends: { k: -1 | 1; pass: { p: Point; dir: number }[] }[] } {
  const { was, now, from, to, ends } = tracksOf(c);
  const last = was.pts.length - 1;
  const total = was.at[last];
  const ahead = (i: number, p: Point) => (p[0] - was.pts[i][0]) * Math.sin(was.dir[i]) + (p[1] - was.pts[i][1]) * Math.cos(was.dir[i]);
  const across = (i: number, p: Point) => (p[0] - was.pts[i][0]) * Math.cos(was.dir[i]) - (p[1] - was.pts[i][1]) * Math.sin(was.dir[i]);
  const list: { k: -1 | 1; pass: { p: Point; dir: number }[] }[] = [
    { k: -1, pass: now.pts.slice(0, from).map((p, i) => ({ p, dir: now.dir[i] })).reverse() },
    { k: 1, pass: now.pts.slice(to + 1).map((p, i) => ({ p, dir: now.dir[to + 1 + i] })) },
  ];
  return {
    ends: list,
    move(p) {
      const foot = footOn(was.pts, p[0], p[1]);
      const end = foot.s < 0.01 && ahead(0, p) < 0 ? -1 : foot.s > total - 0.01 && ahead(last, p) > 0 ? 1 : 0;
      const cut = c.cut[0] > 0 && (end < 0 || foot.s < ends[0]) ? 0 : c.cut[1] > 0 && (end > 0 || foot.s > ends[1]) ? 1 : -1;
      if (cut !== -1) {
        // Coupée : tout ce qui dépasse se range sur la coupe, droite en travers de la piste.
        const on = pointAt(now, from, was, ends[cut]);
        const i = foot.u > 0.5 ? foot.i + 1 : foot.i;
        const side = across(i, p);
        return { to: [on.p[0] + Math.cos(on.dir) * side, on.p[1] - Math.sin(on.dir) * side], turned: on.dir - on.old, end: 0, side, lost: true };
      }
      if (end) {
        const [i, pass] = end < 0 ? [0, list[0].pass] : [last, list[1].pass];
        const tip = pass.length ? pass[pass.length - 1] : { p: now.pts[from + i], dir: now.dir[from + i] };
        const turned = tip.dir - was.dir[i];
        const [x, y] = turn(p[0] - was.pts[i][0], p[1] - was.pts[i][1], turned);
        return { to: [tip.p[0] + x, tip.p[1] + y], turned, end, side: across(i, p), ...(pass.length ? { lost: true } : {}) };
      }
      const { i, u } = foot;
      const [a, b] = [was.pts[i], was.pts[i + 1]];
      const q: Point = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      const on = pointAt(now, from, was, foot.s);
      const [x, y] = turn(p[0] - q[0], p[1] - q[1], on.dir - on.old);
      return { to: [on.p[0] + x, on.p[1] + y], turned: on.dir - on.old, end: 0, side: across(i, p) };
    },
  };
}

/** Le même tracé, suivi dans l'autre sens. */
const flip = (c: Course): Course => ({
  was: [...c.was].reverse(),
  now: [...c.now].reverse(),
  before: c.now.length - c.before - c.was.length,
  cut: [c.cut[1], c.cut[0]],
});

/** Ce qui reste au moins d'une piste raccourcie, et ce qu'on lui ajoute au plus à chaque bout (m). */
export const ENDS = { least: 40, most: 600 };

/** De combien ce bout (0 : le premier) dépasse celui du plan (m) ; négatif : il est coupé. */
export function endOf(c: Course, end: 0 | 1): number {
  if (c.cut[end] > 0) return -c.cut[end];
  const { now, from, to } = tracksOf(c);
  return end ? now.at[now.at.length - 1] - now.at[to] : now.at[from];
}

/** Le tracé, ce bout prolongé de `more` mètres (négatif : raccourci), jusqu'au point `goal` s'il est donné. */
export function withEnd(c: Course, end: 0 | 1, more: number, goal?: Point): Course {
  if (!end) return flip(withEnd(flip(c), 1, more, goal));
  const stop = c.before + c.was.length;
  const { was, now, to } = tracksOf(c);
  if (more <= 0.5) {
    const room = was.at[was.at.length - 1] - c.cut[0] - ENDS.least;
    return { ...c, now: c.now.slice(0, stop), cut: [c.cut[0], Math.max(0, Math.min(-more, room))] };
  }
  const want = Math.min(more, ENDS.most);
  // On garde les points déjà ajoutés, sauf ceux qui dépassent ou qui sont trop près du nouveau bout.
  const kept: Point[] = [];
  let [s, k] = [0, to];
  for (const p of c.now.slice(stop)) {
    while (k < now.pts.length && now.pts[k] !== p) k++;
    const at = now.at[k] - now.at[to];
    if (!(at <= want - 45)) break;
    kept.push(p);
    s = at;
  }
  const has = now.at[now.at.length - 1] - now.at[to];
  const base: Course = { ...c, now: [...c.now.slice(0, stop), ...kept], cut: [c.cut[0], 0] };
  if (want <= has + 0.5 && !goal) {
    const { x, y } = alongLine(now.pts.slice(to), want);
    return { ...base, now: [...base.now, [x, y]] };
  }
  const line = curve(base.now, stepsOf(base.now));
  const from = line[line.length - 1];
  const { dir } = alongLine(line, Infinity);
  const aim: Point = goal ?? [from[0] + Math.sin(dir) * (want - s), from[1] + Math.cos(dir) * (want - s)];
  let far = dist(from, aim);
  if (far > ENDS.most - s) {
    const part = Math.max(0, ENDS.most - s) / far;
    [aim[0], aim[1]] = [from[0] + (aim[0] - from[0]) * part, from[1] + (aim[1] - from[1]) * part];
    far *= part;
  }
  // Elle part dans le sens de la piste, puis tourne vers le but.
  const mid: Point = [from[0] + (Math.sin(dir) * far) / 2, from[1] + (Math.cos(dir) * far) / 2];
  const n = Math.max(1, Math.round(far / KNOT));
  const more2 = Array.from({ length: n }, (_, i): Point => {
    const t = (i + 1) / n;
    const at = (j: 0 | 1) => (1 - t) ** 2 * from[j] + 2 * t * (1 - t) * mid[j] + t * t * aim[j];
    return [at(0), at(1)];
  });
  return { ...base, now: [...base.now, ...more2] };
}

/** Le tracé, ce bout amené jusqu'à un point : il s'allonge vers lui, ou se raccourcit à sa hauteur. */
export function endAt(c: Course, end: 0 | 1, goal: Point): Course {
  if (!end) return flip(endAt(flip(c), 1, goal));
  const { was, now, from, to } = tracksOf(c);
  const foot = footOn(now.pts, goal[0], goal[1]);
  const total = now.at[now.at.length - 1];
  if (foot.s > total - 0.5) return withEnd(c, 1, total - now.at[to] + foot.d, goal);
  if (foot.i >= to) return withEnd(c, 1, foot.s - now.at[to]);
  // Sur l'axe du plan : ce qui est coupé se mesure là.
  const i = foot.i - from;
  const s = i < 0 ? 0 : was.at[i] + (was.at[i + 1] - was.at[i]) * foot.u;
  return withEnd(c, 1, s - was.at[was.at.length - 1]);
}

/** Où va un point, et de combien la piste tourne là (radians). `lost` : là, elle a été coupée ou prolongée. */
export interface Carried {
  x: number;
  y: number;
  turned: number;
  lost?: true;
}

/** Où va ce point du plan quand la piste prend ce tracé. */
export function carry(c: Course, x: number, y: number): Carried {
  const { to, turned, lost } = mover(c).move([x, y]);
  return { x: to[0], y: to[1], turned, ...(lost ? { lost } : {}) };
}

/** Où va un point de la piste quand son tracé passe de `a` à `b`. Sur une partie ajoutée par `a`, il reste où il est. */
export function moveAlong(a: Course, b: Course, x: number, y: number): Carried {
  const main = a.now.slice(a.before, a.before + a.was.length);
  const back = { was: main, now: a.was, before: 0, cut: [0, 0] } satisfies Course;
  const foot = footOn(curve(a.now, stepsOf(a.now)), x, y);
  const head = lengthOf(curve(a.now.slice(0, a.before + 1), stepsOf(a.now.slice(0, a.before + 1))));
  if (foot.s < head - 1 || foot.s > head + lengthOf(curve(main, stepsOf(main))) + 1) return { x, y, turned: 0 };
  const home = carry(back, x, y);
  const there = carry(b, home.x, home.y);
  return { ...there, turned: there.turned + home.turned };
}

/** Les bords d'une piste (contour puis trous) une fois son tracé changé. */
export function bendRings(c: Course, rings: Ring[]): Ring[] {
  const { move, ends } = mover(c);
  // Un bout souvent plus étroit que la piste : la partie ajoutée en reprend vite la largeur ordinaire.
  const usual = Math.abs(rings.reduce((a, r, n) => a + Math.abs(areaOf(r)) * (n ? -1 : 1), 0)) / Math.max(1, fullLength(rings, c.was)) / 2;
  return rings.map((ring, n) => {
    const out: Ring = [];
    let was: { end: -1 | 0 | 1; side: number } | undefined;
    const put = (p: Point) => {
      const m = move(p);
      // On passe un bout : le bord longe toute la partie ajoutée, à la même distance du milieu.
      if (was && was.end !== m.end)
        for (const [k, inward] of [[was.end, true], [m.end, false]] as const) {
          const pass = ends.find((e) => e.k === k)?.pass;
          if (!pass?.length) continue;
          const side = (was.side + m.side) / 2;
          const more = n ? 0 : Math.max(0, usual - Math.abs(side)) * Math.sign(side);
          const way = pass.map(({ p: q, dir }, j): Point => {
            const wide = side + more * Math.min(1, ((j + 1) * STEP) / 30);
            return [q[0] + Math.cos(dir) * wide, q[1] - Math.sin(dir) * wide];
          });
          out.push(...(inward ? way.reverse() : way));
        }
      out.push(m.to);
      was = m;
    };
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const n = Math.max(1, Math.ceil(dist(p, q) / 5));
      for (let k = 0; k < n; k++) put([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
    });
    put(ring[0]);
    out.pop();
    return out;
  });
}

/** Un point est-il dans ce contour ? */
export function inside(ring: Ring, x: number, y: number): boolean {
  let inn = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inn = !inn;
  }
  return inn;
}

/** Range des contours en morceaux séparés : chacun son bord, puis ses trous. */
export function pieces(rings: Ring[]): Ring[][] {
  const outer = rings.filter((r) => areaOf(r) > 0).map((r) => [r]);
  for (const hole of rings) {
    if (areaOf(hole) > 0) continue;
    const home = outer.filter(([r]) => inside(r, hole[0][0], hole[0][1])).sort((a, b) => areaOf(a[0]) - areaOf(b[0]))[0];
    home?.push(hole);
  }
  return outer;
}

/** Un morceau de piste (son bord, puis ses trous) une fois son tracé changé, sans bords qui se croisent. */
export const bendPiece = (rings: Ring[], c: Course): Ring[][] => pieces(reshape({ polys: [bendRings(c, rings)], wind: true }, () => 0, 0));

// ---------- Trouver l'axe ----------

/** La neige d'une piste sur une petite grille : ce que chaque case a de place autour d'elle, et les chemins de l'une à l'autre. */
interface SnowGrid {
  /** Pas de la grille (m), nombre de colonnes et de cases. */
  g: number;
  cols: number;
  n: number;
  at(i: number): Point;
  cell(x: number, y: number): number;
  /** Distance au bord (m) ; 0 : hors de la piste. */
  edge: Float32Array;
  /** Les plus courts chemins depuis ces cases ; `mid` : en préférant le milieu. `far` : la case la plus loin. */
  walk(from: number[], mid: boolean): { far: number; back: Int32Array; cost: Float32Array };
}

function gridOf(rings: Ring[]): SnowGrid | undefined {
  const [outer] = rings;
  if (!outer || outer.length < 3) return undefined;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of outer) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const g = Math.max(2.5, Math.sqrt(((x1 - x0) * (y1 - y0)) / 30000));
  [x0, y0] = [x0 - g * 1.5, y0 - g * 1.5];
  const cols = Math.ceil((x1 - x0) / g) + 2;
  const rows = Math.ceil((y1 - y0) / g) + 2;
  const n = cols * rows;
  // Distance au bord, de proche en proche.
  const edge = new Float32Array(n);
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * g;
    const xs: number[] = [];
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[j];
        if (ay > y !== by > y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    xs.sort((a, b) => a - b);
    let k = 0;
    for (let c = 0; c < cols; c++) {
      while (k < xs.length && xs[k] < x0 + c * g) k++;
      edge[r * cols + c] = k % 2 ? 1e6 : 0;
    }
  }
  const D = g * Math.SQRT2;
  const near: [number, number, number][] = [[-1, 0, g], [0, -1, g], [-1, -1, D], [1, -1, D]];
  for (const s of [1, -1])
    for (let k = 0; k < n; k++) {
      const i = s > 0 ? k : n - 1 - k;
      if (!edge[i]) continue;
      for (const [dc, dr, d] of near) edge[i] = Math.min(edge[i], edge[i + s * (dr * cols + dc)] + d);
    }
  const ways: [number, number][] = [[1, g], [-1, g], [cols, g], [-cols, g], [cols + 1, D], [cols - 1, D], [1 - cols, D], [-1 - cols, D]];
  return {
    g,
    cols,
    n,
    edge,
    at: (i) => [x0 + (i % cols) * g, y0 + Math.floor(i / cols) * g],
    cell: (x, y) => Math.max(0, Math.min(rows - 1, Math.round((y - y0) / g))) * cols + Math.max(0, Math.min(cols - 1, Math.round((x - x0) / g))),
    walk(from, mid) {
      const cost = new Float32Array(n).fill(Infinity);
      const back = new Int32Array(n).fill(-1);
      const heap = new Heap();
      for (const i of from) {
        cost[i] = 0;
        heap.push(0, i);
      }
      let far = from[0];
      for (let i = heap.pop(cost); i >= 0; i = heap.pop(cost)) {
        far = i;
        for (const [d, len] of ways) {
          const j = i + d;
          if (!edge[j]) continue;
          const v = cost[i] + len * (mid ? 1 + 14 / (edge[j] + 1) : 1);
          if (v >= cost[j] - 1e-4) continue;
          cost[j] = v;
          back[j] = i;
          heap.push(v, j);
        }
      }
      return { far, back, cost };
    },
  };
}

/** Arrondit une ligne faite de cases. */
function eased(line: Point[], wide: number): Point[] {
  for (let k = 0; k < 3; k++)
    line = line.map((_, i) => {
      const w = Math.min(wide, i, line.length - 1 - i);
      let [x, y] = [0, 0];
      for (let j = i - w; j <= i + w; j++) [x, y] = [x + line[j][0], y + line[j][1]];
      return [x / (2 * w + 1), y / (2 * w + 1)];
    });
  return line;
}
const easing = (g: number) => Math.max(3, Math.round(16 / g));

/**
 * L'axe d'une piste : le chemin qui va d'un bout à l'autre en restant au milieu. On le cherche sur une
 * petite grille, entre les deux points les plus éloignés l'un de l'autre en restant sur la neige.
 */
export function axisOf(rings: Ring[]): Point[] {
  const grid = gridOf(rings);
  if (!grid) return [];
  const { g, n, edge, at, walk } = grid;
  let heart = -1;
  for (let i = 0; i < n; i++) if (edge[i] && (heart < 0 || edge[i] > edge[heart])) heart = i;
  if (heart < 0) return [];
  const a = walk([heart], false).far;
  const b = walk([a], false).far;
  const { back } = walk([a], true);
  const cells: number[] = [];
  for (let i = b; i >= 0; i = back[i]) cells.push(i);
  let line = cells.map(at);
  const room = cells.map((i) => edge[i]);
  // Près d'un bout, l'axe s'arrête là où un rond posé sur lui touche le bout de la piste.
  const cutTo = (from: number, way: 1 | -1) => {
    let s = 0;
    for (let i = from; i >= 0 && i < line.length; i += way) {
      if (i !== from) s += dist(line[i - way], line[i]);
      if (s >= room[i] * 0.9) return i;
    }
    return -1;
  };
  // Il part souvent d'un coin, où la place grandit vite : on le prend là où il a rejoint le milieu.
  const ahead = Math.max(2, Math.round(8 / g));
  const centre = (from: number, way: 1 | -1) => {
    let i = from;
    for (let j = i + ahead * way; i >= 0 && j >= 0 && j < line.length && Math.abs(i - from) < line.length / 4; i += way, j += way)
      if (room[j] - room[i] < 0.3 * ahead * g) break;
    return i;
  };
  const [i0, i1] = [centre(cutTo(0, 1), 1), centre(cutTo(line.length - 1, -1), -1)];
  if (i0 >= 0 && i1 > i0 + 1) line = line.slice(i0, i1 + 1);
  else {
    // Presque ronde : un axe court, en son milieu.
    const m = Math.floor(line.length / 2);
    line = line.slice(Math.max(0, m - 2), m + 3);
  }
  return eased(line, easing(g));
}

/** Une branche plus courte que cela (m) n'est qu'un élargissement de la piste. */
const BRANCH = 35;

/**
 * Les branches d'une piste : ce que son axe laisse de côté (une variante, un accès à une remontée).
 * Chacune va de son bout jusqu'à l'endroit où elle rejoint l'axe, ou une autre branche.
 */
export function branchesOf(rings: Ring[], axis: Point[]): Point[][] {
  const grid = gridOf(rings);
  if (!grid || axis.length < 2) return [];
  const { g, n, cols, edge, at, cell, walk } = grid;
  const done = new Uint8Array(n);
  const from: number[] = [];
  /** Cette ligne couvre la piste d'un bord à l'autre, le long de son passage. */
  const cover = (line: Point[]) => {
    const total = lengthOf(line);
    for (let s = 0; s <= total; s += g) {
      const q = alongLine(line, s);
      const i = cell(q.x, q.y);
      if (edge[i]) from.push(i);
      const r = Math.ceil((edge[i] * 1.45) / g) + 1;
      for (let dr = -r; dr <= r; dr++)
        for (let dc = -r; dc <= r; dc++) {
          const j = i + dr * cols + dc;
          const on = (i % cols) + dc;
          if (on >= 0 && on < cols && j >= 0 && j < n && dr * dr + dc * dc <= r * r) done[j] = 1;
        }
    }
  };
  cover(axis);
  const out: Point[][] = [];
  for (let k = 0; k < 16 && from.length; k++) {
    const { cost } = walk(from, false);
    let tip = -1;
    for (let i = 0; i < n; i++) if (edge[i] && !done[i] && cost[i] < Infinity && (tip < 0 || cost[i] > cost[tip])) tip = i;
    if (tip < 0 || cost[tip] < BRANCH) break;
    const { back } = walk(from, true);
    let cells: number[] = [];
    for (let i = tip; i >= 0; i = back[i]) cells.push(i);
    // Ce que l'axe couvre déjà n'est pas à elle.
    const last = cells.findIndex((i) => done[i]);
    if (last >= 0) cells = cells.slice(0, last + 1);
    let s = 0;
    const start = cells.findIndex((i, c) => (s += c ? dist(at(cells[c - 1]), at(i)) : 0) >= edge[i] * 0.9);
    const line = eased(cells.slice(Math.max(0, start)).map(at), easing(g));
    if (line.length > 2 && lengthOf(line) >= BRANCH * 0.6) out.push(line);
    cover(line.length > 1 ? line : cells.map(at));
    done[tip] = 1;
  }
  return out;
}

/** Une file où l'on reprend toujours le moins cher. */
class Heap {
  private v: number[] = [];
  private i: number[] = [];
  push(v: number, i: number): void {
    let k = this.v.length;
    while (k) {
      const up = (k - 1) >> 1;
      if (this.v[up] <= v) break;
      [this.v[k], this.i[k]] = [this.v[up], this.i[up]];
      k = up;
    }
    [this.v[k], this.i[k]] = [v, i];
  }
  /** La case la moins chère encore à jour (−1 : plus rien). */
  pop(cost: Float32Array): number {
    while (this.v.length) {
      const [v, i] = [this.v[0], this.i[0]];
      const [lv, li] = [this.v.pop()!, this.i.pop()!];
      const n = this.v.length;
      if (n) {
        let k = 0;
        for (;;) {
          let c = 2 * k + 1;
          if (c >= n) break;
          if (c + 1 < n && this.v[c + 1] < this.v[c]) c++;
          if (this.v[c] >= lv) break;
          [this.v[k], this.i[k]] = [this.v[c], this.i[c]];
          k = c;
        }
        [this.v[k], this.i[k]] = [lv, li];
      }
      if (v <= cost[i] + 1e-3) return i;
    }
    return -1;
  }
}

/** Les points qu'on tire, à intervalles réguliers sur l'axe. */
export function knotsOf(axis: Point[]): Point[] {
  const total = lengthOf(axis);
  const n = Math.max(2, Math.min(12, Math.round(total / KNOT)));
  return Array.from({ length: n + 1 }, (_, k): Point => {
    const { x, y } = alongLine(axis, (total * k) / n);
    return [x, y];
  });
}

/** La longueur d'une piste : son axe, plus ce qui dépasse à chaque bout. */
export function fullLength(rings: Ring[], line: Point[]): number {
  if (line.length < 2) return 0;
  const [a, b] = [line[0], line[line.length - 1]];
  const [c, d] = [alongLine(line, 0).dir, alongLine(line, Infinity).dir];
  const over = (v: number) => (v < 390 ? v : 0);
  return lengthOf(line) + over(edgesAt(rings, a[0], a[1], c)[0]) + over(edgesAt(rings, b[0], b[1], d)[1]);
}
