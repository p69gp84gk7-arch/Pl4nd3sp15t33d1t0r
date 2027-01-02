/**
 * Les contours des pistes, en calcul pur : mesurer leur largeur à un endroit, et les élargir ou les
 * rétrécir sans que les bords se croisent.
 */
export type Point = [x: number, y: number];
export type Ring = Point[];

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/** Une coupe en travers de la piste : son milieu, le sens du bord droit (radians, 0 = nord) et la demi-largeur (m). */
export interface Cross {
  x: number;
  y: number;
  dir: number;
  half: number;
}

/** Jusqu'où l'on cherche le bord (m). */
const FAR = 400;

/** Les deux bords les plus proches dans cette direction (radians) : derrière et devant (m). */
export function edgesAt(rings: Ring[], x: number, y: number, dir: number): [back: number, front: number] {
  const [ux, uy] = [Math.sin(dir), Math.cos(dir)];
  let [back, front] = [FAR, FAR];
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay, bx, by] = [ring[j][0] - x, ring[j][1] - y, ring[i][0] - x, ring[i][1] - y];
      // De quel côté de la droite est chaque bout ?
      const a = ax * uy - ay * ux;
      const b = bx * uy - by * ux;
      if (a > 0 === b > 0) continue;
      const t = a / (a - b);
      const d = (ax + (bx - ax) * t) * ux + (ay + (by - ay) * t) * uy;
      if (d >= 0) front = Math.min(front, d);
      else back = Math.min(back, -d);
    }
  return [back, front];
}

/**
 * La coupe la plus courte qui passe par ce point, entre les deux bords les plus proches ; rien si le
 * point est hors de ces contours (règle pair-impair : un trou est dehors).
 */
export function crossAt(rings: Ring[], x: number, y: number): Cross | undefined {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j];
      const [bx, by] = ring[i];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  if (!inside) return undefined;
  let best: { dir: number; back: number; front: number } | undefined;
  const look = (dir: number) => {
    const [back, front] = edgesAt(rings, x, y, dir);
    if (!best || back + front < best.back + best.front) best = { dir, back, front };
  };
  for (let k = 0; k < 36; k++) look((k * Math.PI) / 36);
  const around = best!.dir;
  for (let k = -4; k <= 4; k++) if (k) look(around + (k * Math.PI) / 180);
  const { dir, back, front } = best!;
  const mid = (front - back) / 2;
  return { x: x + Math.sin(dir) * mid, y: y + Math.cos(dir) * mid, dir, half: (back + front) / 2 };
}

/** Un changement de largeur à un endroit : de combien chaque bord s'écarte (m, négatif : il se rapproche), et sur quelle longueur. */
export interface Bulge extends Cross {
  left: number;
  right: number;
  reach: number;
}

/** De combien le bord s'écarte au point (x, y) : entièrement sur `reach` mètres de piste, puis de moins en moins. */
export function bulgeAt(b: Bulge, x: number, y: number): number {
  const [ux, uy] = [Math.sin(b.dir), Math.cos(b.dir)];
  const across = (x - b.x) * ux + (y - b.y) * uy;
  const along = Math.abs((x - b.x) * uy - (y - b.y) * ux);
  const fade = fadeOf(b.reach);
  const k = 1 - smooth((along - b.reach / 2) / fade);
  if (k <= 0) return 0;
  const side = smooth((across / Math.max(1, b.half) + 1) / 2);
  const by = b.left * (1 - side) + b.right * side;
  // Ce qui passe plus loin sur le côté (la même piste après un virage) ne bouge pas.
  const wide = b.half + Math.max(0, across > 0 ? b.right : b.left) + 6;
  return by * k * (1 - smooth((Math.abs(across) - wide) / 20));
}

/** Longueur (m) sur laquelle la piste retrouve sa largeur, de chaque côté. */
export const fadeOf = (reach: number): number => Math.max(15, Math.min(60, reach / 2));

/** Une piste : ses zones (contour puis trous), ou des tracés qui ont une demi-largeur. */
export interface Shape {
  polys: Ring[][];
  lines?: Ring[];
  half?: number;
  /** Un contour peut se replier sur lui-même (piste tordue) : ce qui est couvert deux fois reste dedans. */
  wind?: boolean;
}

/**
 * Écarte les bords d'une piste de `delta(x, y)` mètres (au plus `most`, en valeur absolue). On passe par
 * la distance au bord sur une petite grille, dont on relit le contour : rien ne se croise, deux zones qui
 * se touchent n'en font plus qu'une, et un passage trop rétréci se ferme proprement.
 */
export function reshape(shape: Shape, delta: (x: number, y: number) => number, most: number, step = 2.5): Ring[] {
  const { polys, lines = [], half = 0, wind = false } = shape;
  const all = [...polys.flat(), ...lines];
  const cap = most + half + step * 3;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of all)
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  if (!(x1 >= x0)) return [];
  x0 -= cap + step;
  y0 -= cap + step;
  const cols = Math.ceil((x1 + cap + step - x0) / step) + 1;
  const rows = Math.ceil((y1 + cap + step - y0) / step) + 1;
  const f = new Float32Array(cols * rows).fill(-Infinity);
  const d = new Float32Array(cols * rows);
  /** Distance à ces lignes, jusqu'à `cap`. */
  const measure = (list: Ring[], closed: boolean) => {
    d.fill(cap);
    for (const ring of list)
      for (let i = closed ? 0 : 1; i < ring.length; i++) {
        const [ax, ay] = ring[(i || ring.length) - 1];
        const [bx, by] = ring[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 25));
        for (let k = 0; k < n; k++) segment(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, ax + ((bx - ax) * (k + 1)) / n, ay + ((by - ay) * (k + 1)) / n);
      }
  };
  const segment = (ax: number, ay: number, bx: number, by: number) => {
    const [dx, dy] = [bx - ax, by - ay];
    const len2 = dx * dx + dy * dy || 1;
    const c0 = Math.ceil((Math.min(ax, bx) - cap - x0) / step);
    const c1 = Math.floor((Math.max(ax, bx) + cap - x0) / step);
    const r0 = Math.ceil((Math.min(ay, by) - cap - y0) / step);
    const r1 = Math.floor((Math.max(ay, by) + cap - y0) / step);
    for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(cols - 1, c1); c++) {
        const [px, py] = [x0 + c * step - ax, y0 + r * step - ay];
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const q = Math.hypot(px - dx * t, py - dy * t);
        if (q < d[r * cols + c]) d[r * cols + c] = q;
      }
  };
  for (const poly of polys) {
    measure(poly, true);
    // Dedans ou dehors : les croisements de chaque ligne avec le contour et ses trous.
    for (let r = 0; r < rows; r++) {
      const y = y0 + r * step;
      const xs: [x: number, ring: number, way: number][] = [];
      poly.forEach((ring, n) => {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [ax, ay] = ring[i];
          const [bx, by] = ring[j];
          if (ay > y !== by > y) xs.push([ax + ((y - ay) / (by - ay)) * (bx - ax), n, ay > by ? 1 : -1]);
        }
      });
      xs.sort((a, b) => a[0] - b[0]);
      let k = 0;
      const turns = poly.map(() => 0);
      for (let c = 0; c < cols; c++) {
        for (; k < xs.length && xs[k][0] < x0 + c * step; k++) turns[xs[k][1]] += xs[k][2];
        const i = r * cols + c;
        f[i] = Math.max(f[i], (wind ? turns[0] !== 0 && turns.every((t, n) => !n || !t) : k % 2) ? d[i] : -d[i]);
      }
    }
  }
  if (lines.length) {
    measure(lines, false);
    for (let i = 0; i < f.length; i++) f[i] = Math.max(f[i], half - d[i]);
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (Math.abs(f[r * cols + c]) < cap) f[r * cols + c] += delta(x0 + c * step, y0 + r * step);
  return contours(f, cols, rows, x0, y0, step);
}

/** Les pas à suivre dans chaque case (par les bords Bas, Droite, Haut, Gauche), l'intérieur à main gauche. */
const B = 0;
const R = 1;
const T = 2;
const L = 3;
const WAYS: [number, number][][] = [
  [], [[B, L]], [[R, B]], [[R, L]], [[T, R]], [], [[T, B]], [[T, L]],
  [[L, T]], [[B, T]], [], [[R, T]], [[L, R]], [[B, R]], [[L, B]], [],
];

/** Les contours fermés de ce qui est au-dessus de zéro (les bords de la grille sont au-dessous). */
function contours(f: Float32Array, cols: number, rows: number, x0: number, y0: number, step: number): Ring[] {
  const next = new Map<number, number>();
  const edge = (c: number, r: number, side: number) => (side === B ? 2 * (r * cols + c) : side === T ? 2 * ((r + 1) * cols + c) : side === L ? 2 * (r * cols + c) + 1 : 2 * (r * cols + c + 1) + 1);
  for (let r = 0; r + 1 < rows; r++)
    for (let c = 0; c + 1 < cols; c++) {
      const i = r * cols + c;
      const [a, b, e, d] = [f[i], f[i + 1], f[i + cols + 1], f[i + cols]];
      const mask = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (e > 0 ? 4 : 0) | (d > 0 ? 8 : 0);
      let ways = WAYS[mask];
      // Deux coins opposés : d'un seul tenant si le milieu de la case est dedans.
      if (mask === 5) ways = a + b + e + d > 0 ? [[B, R], [T, L]] : [[B, L], [T, R]];
      if (mask === 10) ways = a + b + e + d > 0 ? [[L, B], [R, T]] : [[R, B], [L, T]];
      for (const [from, to] of ways) next.set(edge(c, r, from), edge(c, r, to));
    }
  const at = (id: number): Point => {
    const i = id >> 1;
    const j = id & 1 ? i + cols : i + 1;
    const t = f[i] / (f[i] - f[j]);
    const [c, r] = [i % cols, Math.floor(i / cols)];
    return id & 1 ? [x0 + c * step, y0 + (r + t) * step] : [x0 + (c + t) * step, y0 + r * step];
  };
  const out: Ring[] = [];
  while (next.size) {
    const [start] = next.keys();
    const ring: Ring = [];
    for (let id: number | undefined = start; id !== undefined; ) {
      ring.push(at(id));
      const to = next.get(id);
      next.delete(id);
      id = to;
    }
    // Le dernier point est le premier.
    ring.pop();
    if (ring.length > 3 && Math.abs(areaOf(ring)) > 25) out.push(thin(ring));
  }
  return out;
}

/** Surface d'un contour (m²), positive s'il tourne dans le sens contraire des aiguilles. */
export function areaOf(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/** Retire les points déjà presque alignés avec leurs voisins. */
function thin(ring: Ring): Ring {
  const out: Ring = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = out[out.length - 1];
    const [x, y] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 12 && Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) < 0.1 * len) continue;
    out.push([x, y]);
  }
  return out;
}

// ---------- Les plats ----------

/** Une forme allongée aux bouts ronds : son milieu, sa longueur et sa largeur (m), et le sens de sa longueur (radians). */
export interface Oval {
  x: number;
  y: number;
  long: number;
  wide: number;
  dir: number;
}

/** Distance au bord de cette forme (m), négative dedans. */
export function ovalDistance(o: Oval, x: number, y: number): number {
  const [ux, uy] = [Math.sin(o.dir), Math.cos(o.dir)];
  let along = (x - o.x) * ux + (y - o.y) * uy;
  let across = (x - o.x) * uy - (y - o.y) * ux;
  // Plus large que longue : c'est la même forme, tournée.
  if (o.wide > o.long) [along, across] = [across, along];
  const r = Math.min(o.long, o.wide) / 2;
  const rest = Math.max(0, Math.abs(along) - (Math.max(o.long, o.wide) / 2 - r));
  return Math.hypot(rest, across) - r;
}

/** Son contour, agrandi de `more` mètres. */
export function ovalRing(o: Oval, more = 0): Ring {
  const turned = o.wide > o.long;
  const dir = turned ? o.dir + Math.PI / 2 : o.dir;
  const r = Math.min(o.long, o.wide) / 2;
  const far = Math.max(o.long, o.wide) / 2 - r;
  const [ux, uy] = [Math.sin(dir), Math.cos(dir)];
  const out: Ring = [];
  for (const end of [1, -1])
    for (let k = 0; k <= 12; k++) {
      const a = dir + (end > 0 ? -Math.PI / 2 : Math.PI / 2) + (k * Math.PI) / 12;
      out.push([o.x + ux * far * end + Math.sin(a) * (r + more), o.y + uy * far * end + Math.cos(a) * (r + more)]);
    }
  return out;
}
