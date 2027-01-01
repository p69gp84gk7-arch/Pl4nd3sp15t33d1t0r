/**
 * Le dévers des pistes, en calcul pur : de combien la neige penche d'un bord à l'autre, et comment
 * remodeler le relief pour qu'elle penche comme on le veut. Le milieu de la piste garde son altitude.
 */
import { alongLine, footOn, lengthOf } from './course';
import { edgesAt, fadeOf, type Point, type Ring } from './rings';
import type { World } from './world';

/** Un dévers voulu : la piste descend de `slope` (m par m) vers le côté `dir` (radians). */
export interface Bank {
  rings: Ring[];
  /** Le milieu de la piste, d'un bout à l'autre. */
  line: Point[];
  x: number;
  y: number;
  dir: number;
  slope: number;
  /** Sur cette longueur autour de (x, y) ; partout, sinon. */
  reach?: number;
}

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

type Grid = Pick<World, 'cols' | 'rows' | 'cell' | 'west' | 'north' | 'h'>;

/** La pente en travers mesurée entre les deux bords (m par m) : positive si la neige descend vers `dir`. */
export function bankAt(height: (x: number, y: number) => number, rings: Ring[], x: number, y: number, dir: number): number {
  const [back, front] = edgesAt(rings, x, y, dir);
  const wide = back + front;
  if (wide < 2) return 0;
  const n = Math.max(4, Math.round(wide / 3));
  let [sz, sd] = [0, 0];
  for (let k = 0; k <= n; k++) {
    const u = k / n - 0.5;
    const d = front - wide + (wide * k) / n;
    sz += u * height(x + Math.sin(dir) * d, y + Math.cos(dir) * d);
    sd += u * u * wide;
  }
  return -sz / sd;
}

/** Pas (m) des tranches en travers, et largeur (m) du talus qui rejoint le terrain. */
const SLICE = 3;
const TALUS = [10, 40] as const;

/**
 * La ligne à suivre autour de cet endroit : le milieu de la piste s'il passe par là, sinon (une branche
 * à côté) une ligne droite, perpendiculaire à la coupe.
 */
function spine(b: Bank): Point[] {
  const foot = b.line.length > 1 ? footOn(b.line, b.x, b.y) : undefined;
  const [back, front] = edgesAt(b.rings, b.x, b.y, b.dir);
  const straight = b.dir - Math.PI / 2;
  if (foot) {
    const { dir } = alongLine(b.line, foot.s);
    if (b.reach === undefined || (foot.d < (back + front) * 0.35 && Math.abs(Math.cos(dir - straight)) > 0.8)) {
      // Jusqu'aux bouts de la piste, tout droit.
      const [a, z] = [alongLine(b.line, 0), alongLine(b.line, Infinity)];
      const over = (p: { x: number; y: number; dir: number }, way: 0 | 1) => Math.min(120, edgesAt(b.rings, p.x, p.y, p.dir)[way]);
      const [p, q] = [over(a, 0), over(z, 1)];
      return [[a.x - Math.sin(a.dir) * p, a.y - Math.cos(a.dir) * p], ...b.line, [z.x + Math.sin(z.dir) * q, z.y + Math.cos(z.dir) * q]];
    }
  }
  const far = (b.reach ?? 0) / 2 + fadeOf(b.reach ?? 0) + SLICE;
  return [[b.x - Math.sin(straight) * far, b.y - Math.cos(straight) * far], [b.x, b.y], [b.x + Math.sin(straight) * far, b.y + Math.cos(straight) * far]];
}

/** Penche la neige : chaque tranche en travers tourne autour de son milieu, et un talus rejoint le terrain. */
export function bankRelief(w: Grid, height: (x: number, y: number) => number, b: Bank): void {
  const line = spine(b);
  const total = lengthOf(line);
  if (total < 1) return;
  const at = footOn(line, b.x, b.y).s;
  const n = Math.max(2, Math.ceil(total / SLICE));
  const slices = Array.from({ length: n + 1 }, (_, k) => {
    const s = (total * k) / n;
    const { x, y, dir } = alongLine(line, s);
    const weight = b.reach === undefined ? 1 : smooth(1 - (Math.abs(s - at) - b.reach / 2) / fadeOf(b.reach));
    return { x, y, dir, weight, left: 0, right: 0, mid: 0 };
  });
  // Le sens des virages, pas à pas : la direction d'une tranche est celle de ses voisines.
  const raw = slices.map((o) => o.dir);
  const near = slices.map((o, k) => {
    let [sx, sy] = [0, 0];
    for (let j = Math.max(0, k - 3); j <= Math.min(n, k + 3); j++) [sx, sy] = [sx + Math.sin(raw[j]), sy + Math.cos(raw[j])];
    o.dir = Math.atan2(sx, sy);
    if (!o.weight) return 0;
    const across = o.dir + Math.PI / 2;
    [o.left, o.right] = edgesAt(b.rings, o.x, o.y, across).map((v) => Math.min(120, v));
    let sum = 0;
    const m = Math.max(2, Math.round((o.left + o.right) / 3));
    for (let j = 0; j <= m; j++) {
      const d = ((o.left + o.right) * j) / m - o.left;
      sum += height(o.x + Math.sin(across) * d, o.y + Math.cos(across) * d);
    }
    o.mid = sum / (m + 1);
    return 1;
  });
  // Le profil en long, lissé : pas de marche d'une tranche à l'autre.
  const mids = slices.map((_, k) => {
    if (!near[k]) return 0;
    let [sum, count] = [0, 0];
    const r = Math.min(3, k, n - k);
    for (let j = k - r; j <= k + r; j++) if (near[j]) [sum, count] = [sum + slices[j].mid, count + 1];
    return sum / count;
  });
  // `dir` dit quel côté est le bas ; la tranche, elle, se mesure vers la droite de la ligne.
  const way = Math.cos(alongLine(line, at).dir + Math.PI / 2 - b.dir) >= 0 ? 1 : -1;
  const slope = b.slope * way;
  const old = w.h.slice();
  const was = (x: number, y: number) => bilinear(old, w, x, y);
  // Chaque case va avec la tranche la plus proche.
  const best = new Map<number, [d: number, k: number]>();
  slices.forEach((o, k) => {
    if (!o.weight) return;
    const far = Math.max(o.left, o.right) + TALUS[1];
    const c0 = Math.floor((o.x - w.west) / w.cell - 0.5);
    const r0 = Math.floor((w.north - o.y) / w.cell - 0.5);
    const m = Math.ceil(far / w.cell);
    for (let r = Math.max(0, r0 - m); r <= Math.min(w.rows - 1, r0 + m); r++)
      for (let c = Math.max(0, c0 - m); c <= Math.min(w.cols - 1, c0 + m); c++) {
        const d = Math.hypot(w.west + (c + 0.5) * w.cell - o.x, w.north - (r + 0.5) * w.cell - o.y);
        const i = r * w.cols + c;
        if (d <= far && d < (best.get(i)?.[0] ?? Infinity)) best.set(i, [d, k]);
      }
  });
  for (const [i, [, k]] of best) {
    const o = slices[k];
    const [dx, dy] = [w.west + ((i % w.cols) + 0.5) * w.cell - o.x, w.north - (Math.floor(i / w.cols) + 0.5) * w.cell - o.y];
    const along = dx * Math.sin(o.dir) + dy * Math.cos(o.dir);
    // Au-delà des bouts : rien.
    if ((k === 0 && along < -SLICE) || (k === n && along > SLICE)) continue;
    const across = dx * Math.cos(o.dir) - dy * Math.sin(o.dir);
    // Entre deux tranches, l'altitude suit la pente en long.
    const j = Math.max(0, Math.min(n, k + Math.sign(along)));
    const u = j === k ? 0 : Math.min(1, Math.abs(along) / (total / n));
    const mix = (a: number, c: number) => a + (c - a) * u;
    const mid = near[j] ? mix(mids[k], mids[j]) : mids[k];
    const [left, right] = near[j] ? [mix(o.left, slices[j].left), mix(o.right, slices[j].right)] : [o.left, o.right];
    const weight = mix(o.weight, slices[j].weight);
    const want = (d: number) => mid - slope * (d - (right - left) / 2);
    if (across >= -left && across <= right) {
      w.h[i] = old[i] + (want(across) - old[i]) * weight;
      continue;
    }
    const e = across > 0 ? right : -left;
    const side = o.dir + Math.PI / 2;
    const gap = want(e) - was(o.x + Math.sin(side) * e + Math.sin(o.dir) * along, o.y + Math.cos(side) * e + Math.cos(o.dir) * along);
    const talus = Math.max(TALUS[0], Math.min(TALUS[1], Math.abs(gap) * 5));
    w.h[i] = old[i] + gap * weight * smooth(1 - Math.abs(across - e) / talus);
  }
}

function bilinear(a: Float32Array, w: Grid, x: number, y: number): number {
  const c = Math.max(0, Math.min(w.cols - 1.001, (x - w.west) / w.cell - 0.5));
  const r = Math.max(0, Math.min(w.rows - 1.001, (w.north - y) / w.cell - 0.5));
  const [c0, r0] = [Math.floor(c), Math.floor(r)];
  const [u, v] = [c - c0, r - r0];
  const i = r0 * w.cols + c0;
  return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (a[i + w.cols] * (1 - u) + a[i + w.cols + 1] * u) * v;
}
