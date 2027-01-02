/**
 * Le dévers des pistes, en calcul pur : de combien la neige penche d'un bord à l'autre, et comment
 * remodeler le relief pour qu'elle penche comme on le veut. Le milieu de la piste garde son altitude.
 */
import { alongLine, footOn, lengthOf } from './course';
import { edgesAt, type Point, type Ring } from './rings';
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
  /** Cette ligne va déjà jusqu'aux bords de la neige (voir `toEdges`). */
  full?: boolean;
  /** Le bout de la ligne (0 ou 1) qui rejoint une autre : le dévers y vient petit à petit. */
  join?: 0 | 1;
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
/** D'une tranche à la suivante, un bord ne s'écarte pas de plus que cela (m). */
const FLARE = 9;
/** Passes de lissage des talus. */
const BLEND = 12;
/** Autour d'une déchirure, on reprend la neige jusqu'à tant de cases. */
const SEW = 4;
/** Une branche prend son dévers sur cette longueur (m). */
const JOIN = 25;

/** Le milieu d'une piste, prolongé tout droit jusqu'à ses deux bouts (sauf celui qui rejoint une autre ligne). */
export function toEdges(rings: Ring[], line: Point[], join?: 0 | 1): Point[] {
  if (line.length < 2) return line;
  const [a, z] = [alongLine(line, 0), alongLine(line, Infinity)];
  const over = (p: { x: number; y: number; dir: number }, way: 0 | 1) => (join === way ? 0 : Math.min(120, edgesAt(rings, p.x, p.y, p.dir)[way]));
  const [p, q] = [over(a, 0), over(z, 1)];
  return [...(p ? [[a.x - Math.sin(a.dir) * p, a.y - Math.cos(a.dir) * p] as Point] : []), ...line, ...(q ? [[z.x + Math.sin(z.dir) * q, z.y + Math.cos(z.dir) * q] as Point] : [])];
}

/** Longueur (m) sur laquelle un dévers réglé à un endroit rejoint celui d'à côté. */
export const tiltFade = (reach: number): number => Math.max(15, Math.min(30, reach / 2));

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
    if (b.reach === undefined || (foot.d < (back + front) * 0.35 && Math.abs(Math.cos(dir - straight)) > 0.8)) return b.full ? b.line : toEdges(b.rings, b.line);
  }
  const far = (b.reach ?? 0) / 2 + tiltFade(b.reach ?? 0) + SLICE;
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
    const joined = b.join === undefined ? 1 : smooth((b.join ? total - s : s) / JOIN);
    const weight = joined * (b.reach === undefined ? 1 : smooth(1 - (Math.abs(s - at) - b.reach / 2) / tiltFade(b.reach)));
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
    const [l, r] = edgesAt(b.rings, o.x, o.y, across);
    // Là où une autre piste s'ouvre d'un côté, la tranche ne part pas dedans.
    const most = Math.min(120, Math.min(l, r) * 2.5 + 10);
    [o.left, o.right] = [Math.min(most, l), Math.min(most, r)];
    return 1;
  });
  // Dans une pointe, la dernière tranche peut partir le long du bord : pas plus large que ses voisines.
  const flare = (k: number, from: number) => {
    if (!near[k] || !near[from]) return;
    const [o, p] = [slices[k], slices[from]];
    [o.left, o.right] = [Math.min(o.left, p.left + FLARE), Math.min(o.right, p.right + FLARE)];
  };
  for (let k = 1; k <= n; k++) flare(k, k - 1);
  for (let k = n - 1; k >= 0; k--) flare(k, k + 1);
  slices.forEach((o, k) => {
    if (!near[k]) return;
    const across = o.dir + Math.PI / 2;
    let sum = 0;
    const m = Math.max(2, Math.round((o.left + o.right) / 3));
    for (let j = 0; j <= m; j++) {
      const d = ((o.left + o.right) * j) / m - o.left;
      sum += height(o.x + Math.sin(across) * d, o.y + Math.cos(across) * d);
    }
    o.mid = sum / (m + 1);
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
  const best = new Int32Array(w.h.length).fill(-1);
  const gap2 = new Float32Array(w.h.length);
  const cells: number[] = [];
  // La même portée pour toutes : sinon, une case irait à une tranche large, mais plus loin que sa voisine.
  const far = slices.reduce((a, o) => Math.max(a, o.left, o.right), 0) + TALUS[1];
  slices.forEach((o, k) => {
    if (!o.weight) return;
    const c0 = Math.floor((o.x - w.west) / w.cell - 0.5);
    const r0 = Math.floor((w.north - o.y) / w.cell - 0.5);
    const m = Math.ceil(far / w.cell);
    for (let r = Math.max(0, r0 - m); r <= Math.min(w.rows - 1, r0 + m); r++)
      for (let c = Math.max(0, c0 - m); c <= Math.min(w.cols - 1, c0 + m); c++) {
        const [dx, dy] = [w.west + (c + 0.5) * w.cell - o.x, w.north - (r + 0.5) * w.cell - o.y];
        const d = dx * dx + dy * dy;
        if (d > far * far) continue;
        const i = r * w.cols + c;
        if (best[i] < 0) cells.push(i);
        else if (d >= gap2[i]) continue;
        [best[i], gap2[i]] = [k, d];
      }
  });
  // La neige penche jusqu'au bord, même là où il passe entre deux cases.
  const pad = w.cell * 0.75;
  const step = total / n;
  /** De combien chaque case monte ou descend. */
  const move = new Float32Array(w.h.length);
  const rim: number[] = [];
  for (const i of cells) {
    const k = best[i];
    const o = slices[k];
    const [dx, dy] = [w.west + ((i % w.cols) + 0.5) * w.cell - o.x, w.north - (Math.floor(i / w.cols) + 0.5) * w.cell - o.y];
    const along = dx * Math.sin(o.dir) + dy * Math.cos(o.dir);
    // Au-delà d'un bout, le talus rejoint aussi le terrain.
    const out = k === 0 && along < 0 ? -along : k === n && along > 0 ? along : 0;
    const across = dx * Math.cos(o.dir) - dy * Math.sin(o.dir);
    // Entre deux tranches, l'altitude suit la pente en long ; dehors d'un virage, elle la prolonge.
    const j = Math.max(0, Math.min(n, k + Math.sign(along)));
    const u = j === k ? 0 : Math.min(1, Math.abs(along) / step);
    const mix = (a: number, c: number) => a + (c - a) * u;
    const [p, q] = [Math.max(0, k - 2), Math.min(n, k + 2)];
    const steep = near[p] && near[q] ? (mids[q] - mids[p]) / ((q - p) * step) : 0;
    const past = j === k ? (out ? 0 : along) : Math.sign(along) * Math.max(0, Math.abs(along) - step);
    const mid = (near[j] ? mix(mids[k], mids[j]) : mids[k]) + steep * past;
    const [left, right] = near[j] ? [mix(o.left, slices[j].left), mix(o.right, slices[j].right)] : [o.left, o.right];
    const weight = mix(o.weight, slices[j].weight);
    const want = (d: number) => mid - slope * (d - (right - left) / 2);
    if (out <= pad && across >= -left - pad && across <= right + pad) {
      move[i] = (want(across) - old[i]) * weight;
      continue;
    }
    const e = Math.max(-left - pad, Math.min(right + pad, across));
    const side = o.dir + Math.PI / 2;
    const on = out ? 0 : along;
    const gap = want(e) - was(o.x + Math.sin(side) * e + Math.sin(o.dir) * on, o.y + Math.cos(side) * e + Math.cos(o.dir) * on);
    const talus = Math.max(TALUS[0], Math.min(TALUS[1], Math.abs(gap) * 5));
    move[i] = gap * weight * smooth(1 - Math.hypot(across - e, Math.max(0, out - pad)) / talus);
    rim.push(i);
  }
  // Entre deux virages rapprochés, deux talus se rencontrent : on les fond l'un dans l'autre.
  const { cols } = w;
  const inner = (i: number) => i >= cols && i < w.h.length - cols && i % cols > 0 && i % cols < cols - 1;
  const melt = (list: number[], passes: number) => {
    for (let pass = 0; pass < passes; pass++) for (const i of pass % 2 ? list : [...list].reverse()) move[i] = (move[i - 1] + move[i + 1] + move[i - cols] + move[i + cols]) / 4;
  };
  melt(rim.filter(inner), BLEND);
  // Dans une épingle, deux cases voisines vont à des tranches éloignées, et la neige se déchire : on la recoud.
  const torn = new Uint8Array(w.h.length);
  const rip = (i: number, j: number) => best[j] >= 0 && Math.abs(best[i] - best[j]) > 6 && Math.abs(move[i] - move[j]) > 1;
  for (const i of cells) {
    if (!inner(i) || (!rip(i, i + 1) && !rip(i, i + cols))) continue;
    for (let r = -SEW; r <= SEW; r++) for (let c = -SEW; c <= SEW; c++) if (r * r + c * c <= SEW * SEW + 1 && i + r * cols + c >= 0) torn[i + r * cols + c] = 1;
  }
  melt(cells.filter((i) => torn[i] && inner(i)), BLEND * 2);
  for (const i of cells) w.h[i] = old[i] + move[i];
}

function bilinear(a: Float32Array, w: Grid, x: number, y: number): number {
  const c = Math.max(0, Math.min(w.cols - 1.001, (x - w.west) / w.cell - 0.5));
  const r = Math.max(0, Math.min(w.rows - 1.001, (w.north - y) / w.cell - 0.5));
  const [c0, r0] = [Math.floor(c), Math.floor(r)];
  const [u, v] = [c - c0, r - r0];
  const i = r0 * w.cols + c0;
  return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (a[i + w.cols] * (1 - u) + a[i + w.cols + 1] * u) * v;
}
