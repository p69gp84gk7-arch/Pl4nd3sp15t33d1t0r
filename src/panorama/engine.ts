/**
 * Le moteur qui peint la perspective. Il garde tout ce qui n'a pas changé entre deux images
 * (altitudes, forêt, relief déjà projeté, sapins) : seul le nécessaire est refait.
 *
 * - bouger ou agrandir la vue, changer une couleur, la brume, le ciel : la carte graphique
 *   redessine, rien n'est recalculé ;
 * - tourner, incliner, changer le relief ou le soleil : le relief est reprojeté, d'abord sur
 *   une grille allégée (`draft`) qui suit le doigt, puis en entier.
 */
import { type Position } from 'geojson';
import { type ForestLook } from './looks';
import type { PanoramaScene } from './painter';
import { depthOf, displayHeight, makeView, paletteOf, type PanoramaSettings, projectDisplay, viewAxes, widthAt, type View } from './projection';
import { rng } from './random';
import { FS_DEPTH, FS_GROUND, FS_RIDGE, FS_SKY, FS_TREE, VS_FULL, VS_GROUND, VS_TREE } from './shaders';
import { castShadows, cellCenter, grow, mercX, mercY, sample, toMercBbox, type Bbox, type Grid, type PanoramaTerrain } from './terrain';

const RAD = Math.PI / 180;
const SUN_ELEVATION = 32 * RAD;
/** Une case sur trois pendant qu'on tourne la vue. */
export const DRAFT_STEP = 3;
/** Le relief autour est encore peint un peu devant la zone, puis plus du tout. */
const FRONT = 0.5;
/** Largeur d'un sapin peint, en mètres (bien plus gros que nature). */
const CROWN = 24;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Dessine des zones ou des lignes sur la grille ; une valeur de 0 à 1 par case. */
function rasterize(g: Grid, paint: (ctx: CanvasRenderingContext2D, px: (p: Position) => [number, number]) => void): Float32Array {
  const cv = document.createElement('canvas');
  cv.width = g.cols;
  cv.height = g.rows;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const [x0, y0, x1, y1] = g.bbox;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  paint(ctx, (p) => [((mercX(p[0]) - x0) / (x1 - x0)) * g.cols, ((y1 - mercY(p[1])) / (y1 - y0)) * g.rows]);
  const data = ctx.getImageData(0, 0, g.cols, g.rows).data;
  const out = new Float32Array(g.cols * g.rows);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] / 255;
  return out;
}

const fillPolygons = (g: Grid, polys: Position[][][]) =>
  rasterize(g, (ctx, px) => {
    ctx.beginPath();
    for (const poly of polys)
      for (const ring of poly) {
        ring.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
        ctx.closePath();
      }
    ctx.fill('evenodd');
  });

/** Une grille prête à projeter : une case sur `step`. */
interface Sheet {
  cols: number;
  rows: number;
  cw: number;
  ch: number;
  x: Float32Array;
  y: Float32Array;
  h: Float32Array;
  /** x, y, altitude, pente : ne dépend pas de la vue. */
  land: Float32Array;
  /** Forêt (0 à 1), et de quelle version elle vient. */
  wood?: { key: string; data: Float32Array };
  idx: Uint32Array;
}

/** Le même relief vu d'un angle : position sur l'image, profondeur, lumière, ombre. */
interface Shot {
  data: Float32Array;
}
const SHOT = 5;

interface Buffers {
  land?: WebGLBuffer;
  wood?: WebGLBuffer;
  idx?: WebGLBuffer;
  shot?: WebGLBuffer;
  woodOf?: Float32Array;
  shotOf?: Float32Array;
}

function makeSheet(g: Grid, step: number, local: (X: number, Y: number) => [number, number], k: number, hole?: Bbox): Sheet {
  const cols = Math.floor((g.cols - 1) / step) + 1;
  const rows = Math.floor((g.rows - 1) / step) + 1;
  const n = cols * rows;
  const cw = ((g.bbox[2] - g.bbox[0]) / g.cols) * k * step;
  const ch = ((g.bbox[3] - g.bbox[1]) / g.rows) * k * step;
  const [x, y, h] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let r = 0, i = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, i++) {
      const [X, Y] = cellCenter(g, c * step, r * step);
      [x[i], y[i]] = local(X, Y);
      h[i] = g.h[r * step * g.cols + c * step];
    }
  const land = new Float32Array(n * 4);
  for (let r = 0, i = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, i++) {
      const e = c + 1 < cols ? i + 1 : i;
      const w = c ? i - 1 : i;
      const s = r + 1 < rows ? i + cols : i;
      const u = r ? i - cols : i;
      const gx = (h[e] - h[w]) / (Math.max(1, e - w) * cw);
      const gy = (h[u] - h[s]) / (Math.max(1, (s - u) / cols) * ch);
      land.set([x[i], y[i], h[i], Math.atan(Math.hypot(gx, gy)) / RAD], i * 4);
    }
  // Triangles ; pour les montagnes autour, sans l'intérieur de la zone (déjà peinte plus finement).
  const idx = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let q = 0;
  const inHole = (c: number, r: number) => {
    const [X, Y] = cellCenter(g, c * step, r * step);
    return X > hole![0] && X < hole![2] && Y > hole![1] && Y < hole![3];
  };
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      if (hole && inHole(c, r) && inHole(c + 1, r + 1)) continue;
      const a = r * cols + c;
      idx[q++] = a;
      idx[q++] = a + 1;
      idx[q++] = a + cols;
      idx[q++] = a + 1;
      idx[q++] = a + cols + 1;
      idx[q++] = a + cols;
    }
  return { cols, rows, cw, ch, x, y, h, land, idx: idx.slice(0, q) };
}

/** `near`, `low` : devant cette profondeur, le relief s'aplanit jusqu'à cette altitude (il boucherait la vue). */
function shoot(s: Sheet, view: View, sun: [number, number, number], near = -Infinity, low = 0): Shot {
  const { cols, rows, x, y, h, cw, ch } = s;
  const n = cols * rows;
  const hd = new Float32Array(n);
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = depthOf(view, x[i], y[i]);
    hd[i] = displayHeight(view, t[i] < near ? low + (h[i] - low) * smooth(near - 0.12, near, t[i]) : h[i], t[i]);
  }
  const shadow = castShadows(hd, cols, rows, cw, ch, sun);
  const sl = Math.hypot(...sun);
  const [sx, sy, sz] = [sun[0] / sl, sun[1] / sl, sun[2] / sl];
  const data = new Float32Array(n * SHOT);
  for (let r = 0, i = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, i++) {
      const p = projectDisplay(view, x[i], y[i], hd[i]);
      const gx = (hd[c + 1 < cols ? i + 1 : i] - hd[c ? i - 1 : i]) / (2 * cw);
      const gy = (hd[r ? i - cols : i] - hd[r + 1 < rows ? i + cols : i]) / (2 * ch);
      const o = i * SHOT;
      data[o] = p.x;
      data[o + 1] = p.y;
      data[o + 2] = t[i];
      data[o + 3] = Math.max(0, (-gx * sx - gy * sy + sz) / Math.hypot(gx, gy, 1));
      data[o + 4] = shadow[i];
    }
  return { data };
}

/** Ce qui ne dépend que du relief téléchargé et de la zone. */
interface Base {
  terrain: PanoramaTerrain;
  area: Bbox;
  areaM: Bbox;
  k: number;
  local: (X: number, Y: number) => [number, number];
  main: Grid;
  back?: Grid;
  /** Altitudes basse et haute de la zone, fond des vallées autour. */
  h0: number;
  h1: number;
  valley: number;
  sheets: Map<string, Sheet>;
}

function makeBase(terrain: PanoramaTerrain, area: Bbox, around: boolean): Base {
  const { main } = terrain;
  const areaM = toMercBbox(area);
  const cX = (areaM[0] + areaM[2]) / 2;
  const cY = (areaM[1] + areaM[3]) / 2;
  const k = Math.cos(((area[1] + area[3]) / 2) * RAD);
  const inside: number[] = [];
  for (let r = 0; r < main.rows; r += 2)
    for (let c = 0; c < main.cols; c += 2) {
      const [X, Y] = cellCenter(main, c, r);
      if (X >= areaM[0] && X <= areaM[2] && Y >= areaM[1] && Y <= areaM[3]) inside.push(main.h[r * main.cols + c]);
    }
  inside.sort((a, b) => a - b);
  const pick = (l: number[], q: number) => l[Math.min(l.length - 1, Math.floor(q * l.length))] ?? 0;
  let back: Grid | undefined;
  let valley = pick(inside, 0.01);
  if (around && terrain.back) {
    // Là où les montagnes autour recouvrent la zone fine, on reprend ses altitudes (pas de marche au raccord).
    const src = terrain.back;
    back = { ...src, h: src.h.slice() };
    for (let r = 0; r < src.rows; r++)
      for (let c = 0; c < src.cols; c++) {
        const v = sample(main, ...cellCenter(src, c, r));
        if (Number.isFinite(v)) back.h[r * src.cols + c] = v;
      }
    const low: number[] = [];
    for (let i = 0; i < src.h.length; i += 37) low.push(src.h[i]);
    low.sort((a, b) => a - b);
    valley = pick(low, 0.08);
  }
  return { terrain, area, areaM, k, local: (X, Y) => [(X - cX) * k, (Y - cY) * k], main, back, h0: pick(inside, 0.01), h1: pick(inside, 0.995), valley, sheets: new Map() };
}

/** Une vue cadrée : où va chaque point, et ce qui le cache. */
export interface Stage {
  view: View;
  local: (X: number, Y: number) => [number, number];
  main: Grid;
  back?: Grid | undefined;
  toPx: (x: number, y: number) => [number, number];
  zOf: (t: number) => number;
  /** Profondeur (0 à 1, 2 = ciel) sous un pixel de l'image. */
  depthAt: (px: number, py: number) => number;
  W: number;
  H: number;
  /** Direction vers le soleil (est, nord, haut). */
  sun: [number, number, number];
}

interface Forest {
  mask: Float32Array;
  /** Forêt des versants voisins (inventée d'après le relief). */
  wild?: Float32Array;
  key: string;
}

/** Les arbres : position, altitude, taille et teinte tirées au sort (toujours pareil). */
interface Wood {
  key: string;
  n: number;
  x: Float32Array;
  y: Float32Array;
  h: Float32Array;
  size: Float32Array;
  tint: Float32Array;
}

const MAX_TREES = 260_000;
/** Largeur des versants voisins où les arbres sont peints un par un (m) ; plus loin, la forêt est une teinte. */
const RING = 3200;

/** Bruit doux répétable, de 0 à 1. */
function patchy(x: number, y: number): number {
  const at = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/**
 * Forêt des versants voisins, dont on ne connaît que le relief : sur les pentes, jusque vers
 * 1 850 m, avec des clairières. Elle s'efface en s'éloignant de la zone (la teinte prend le relais).
 */
function wildWood(base: Base): Float32Array {
  const g = base.back!;
  const b = base.main.bbox;
  const out = new Float32Array(g.cols * g.rows);
  const cw = ((g.bbox[2] - g.bbox[0]) / g.cols) * base.k;
  const ch = ((g.bbox[3] - g.bbox[1]) / g.rows) * base.k;
  for (let r = 1; r < g.rows - 1; r++)
    for (let c = 1; c < g.cols - 1; c++) {
      const [X, Y] = cellCenter(g, c, r);
      const away = Math.max(b[0] - X, X - b[2], b[1] - Y, Y - b[3]) * base.k;
      if (away > RING) continue;
      const i = r * g.cols + c;
      const slope = Math.atan(Math.hypot((g.h[i + 1] - g.h[i - 1]) / (2 * cw), (g.h[i - g.cols] - g.h[i + g.cols]) / (2 * ch))) / RAD;
      const [x, y] = base.local(X, Y);
      const p = patchy(x / 700, y / 700) * 0.6 + patchy(x / 260 + 9, y / 260) * 0.4 - 0.5;
      const high = 1 - smooth(1720, 1900, g.h[i] + p * 500);
      const steep = smooth(9, 16, slope + p * 16) * (1 - smooth(44, 54, slope));
      out[i] = high * steep * (1 - smooth(RING * 0.55, RING, away)) * smooth(-0.32, -0.2, p);
    }
  return out;
}

function plantTrees(base: Base, mask: Float32Array, wild: Float32Array | undefined, look: ForestLook, trees: number, key: string): Wood {
  const g = base.main;
  const fg: Grid = { ...g, h: mask };
  const crown = CROWN * trees;
  const [x0, y0, x1, y1] = g.bbox;
  // Assez serrés pour une forêt, mais jamais plus que ce qu'un téléphone peut dessiner.
  let step = (crown * 0.8) / Math.sqrt(look.density) / base.k;
  step = Math.max(step, Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_TREES));
  const rand = rng(1234567);
  const [x, y, h, size, tint]: number[][] = [[], [], [], [], []];
  const plant = (box: Bbox, step: number, cover: Grid, ground: Grid, skip?: Bbox) => {
    for (let Y = box[1] + step / 2; Y < box[3]; Y += step)
      for (let X = box[0] + step / 2; X < box[2]; X += step) {
        if (skip && X > skip[0] && X < skip[2] && Y > skip[1] && Y < skip[3]) continue;
        const jx = X + (rand() - 0.5) * step * 0.9;
        const jy = Y + (rand() - 0.5) * step * 0.9;
        const keep = rand();
        const s = rand();
        const v = rand();
        const d = sample(cover, jx, jy);
        if (!(d > 0.05) || keep > d * 0.88) continue;
        const [lx, ly] = base.local(jx, jy);
        x.push(lx);
        y.push(ly);
        h.push(sample(ground, jx, jy));
        size.push(crown * (1 + (s - 0.5) * 1.1 * look.variety));
        tint.push(v);
      }
  };
  plant(g.bbox, step, fg, g);
  if (wild && base.back) {
    const r = RING / base.k;
    plant([x0 - r, y0 - r, x1 + r, y1 + r], step * 1.15, { ...base.back, h: wild }, base.back, g.bbox);
  }
  return { key, n: x.length, x: Float32Array.from(x), y: Float32Array.from(y), h: Float32Array.from(h), size: Float32Array.from(size), tint: Float32Array.from(tint) };
}

/** Un arbre sur l'image : x, y, profondeur, largeur, hauteur / largeur, teinte. */
const TREE = 6;

/** Place les arbres pour une vue, rangés du fond vers l'avant. */
function shootTrees(wood: Wood, view: View, look: ForestLook): Float32Array {
  const { n } = wood;
  const t = new Float32Array(n);
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    t[i] = depthOf(view, wood.x[i], wood.y[i]);
    lo = Math.min(lo, t[i]);
    hi = Math.max(hi, t[i]);
  }
  // Rangement par tranches de profondeur : bien plus rapide qu'un tri, et assez fin.
  const BINS = 2048;
  const count = new Uint32Array(BINS + 1);
  const bin = new Uint16Array(n);
  const f = (BINS - 1) / Math.max(1e-6, hi - lo);
  for (let i = 0; i < n; i++) {
    bin[i] = Math.floor((hi - t[i]) * f);
    count[bin[i] + 1]++;
  }
  for (let b = 0; b < BINS; b++) count[b + 1] += count[b];
  const tall = look.shape === 'slim' ? 3.3 : look.shape === 'round' ? 1.25 : 2.2;
  const slim = look.shape === 'slim' ? 0.72 : 1;
  const out = new Float32Array(n * TREE);
  for (let i = 0; i < n; i++) {
    const p = projectDisplay(view, wood.x[i], wood.y[i], displayHeight(view, wood.h[i], t[i]));
    const o = count[bin[i]]++ * TREE;
    out[o] = p.x;
    out[o + 1] = p.y;
    out[o + 2] = t[i];
    out[o + 3] = wood.size[i] * widthAt(view, t[i]) * slim;
    out[o + 4] = tall + 0.4 * wood.tint[i];
    out[o + 5] = wood.tint[i];
  }
  return out;
}

/** Le dessin d'un arbre, en triangles (x, y, partie). Le côté gauche est au soleil. */
export function treeShape(shape: ForestLook['shape'], fine: boolean): Float32Array {
  const v: number[] = [];
  const tri = (part: number, ...p: number[]) => v.push(p[0], p[1], part, p[2], p[3], part, p[4], p[5], part);
  // Ombre couchée sur la neige, à l'opposé du soleil.
  tri(0, -0.3, 0, 0.3, 0, 1.55, -0.28);
  tri(0, -0.3, 0, 1.55, -0.28, 1.1, -0.3);
  if (shape === 'round') {
    // Une boule de feuillage sur un tronc court.
    tri(2, -0.05, 0, 0.05, 0, 0.05, 0.3);
    tri(2, -0.05, 0, 0.05, 0.3, -0.05, 0.3);
    const n = fine ? 7 : 4;
    const at = (a: number): [number, number] => [Math.sin(a) * 0.46, 0.6 + Math.cos(a) * 0.4];
    for (const side of [-1, 1])
      for (let i = 0; i < n; i++) tri(side < 0 ? 1 : 2, 0.06, 0.55, ...at((side * Math.PI * i) / n), ...at((side * Math.PI * (i + 1)) / n));
    if (fine) tri(3, -0.05, 0.98, -0.34, 0.84, -0.12, 0.84);
    return Float32Array.from(v);
  }
  const tiers = fine
    ? [
        [0.03, 0.5, 0.52],
        [0.3, 0.41, 0.76],
        [0.56, 0.29, 1],
      ]
    : [
        [0.04, 0.5, 0.72],
        [0.42, 0.36, 1],
      ];
  for (const [b, half, top] of tiers) {
    const dip = b - half * 0.05;
    tri(1, -half, b, 0, dip, 0, top);
    tri(2, 0, dip, half, b, 0, top);
    // Neige posée sur la branche, côté soleil.
    if (fine) tri(3, 0, top, -half * 0.8, b + (top - b) * 0.2, -half * 0.18, b + (top - b) * 0.42);
  }
  return Float32Array.from(v);
}

interface Drawn {
  key: string;
  shot: Shot;
}

/** Le cadre de l'image : échelle, et le point du dessin au milieu. */
interface Framing {
  s: number;
  xc: number;
  yc: number;
  W: number;
  H: number;
  /** Taille du cadre par rapport au cadre automatique. */
  fx: number;
  fy: number;
}

/** Une image prête à peindre. */
export interface Setup {
  S: PanoramaSettings;
  base: Base;
  view: View;
  sun: [number, number, number];
  frame: Framing;
  near: number;
  t0: number;
  dt: number;
  step: number;
  top: number;
}

export class PanoramaEngine {
  private canvas = document.createElement('canvas');
  private gl?: WebGLRenderingContext;
  private inst?: ANGLE_instanced_arrays;
  private programs = new Map<string, { p: WebGLProgram; at: (n: string) => number; un: (n: string) => WebGLUniformLocation | null }>();
  private base?: Base;
  private forest?: Forest;
  private wood?: Wood;
  private trees?: { key: string; data: Float32Array };
  private shots = new Map<string, Drawn>();
  private buffers = new Map<string, Buffers>();
  private depthCache?: { key: string; w: number; h: number; data: Float32Array };

  /** Ce dessin peut-il se faire en entier sans reprojeter le relief ? */
  fineReady(terrain: PanoramaTerrain, scene: PanoramaScene, S: PanoramaSettings): boolean {
    if (!this.base || this.base.terrain !== terrain || String(this.base.area) !== String(scene.area) || !!this.base.back !== (S.surroundings && !!terrain.back)) return false;
    return this.shots.get('main1')?.key === this.shotKey(S) && this.wood?.key === this.woodKey(scene, S) && this.trees?.key === this.treesKey(scene, S);
  }

  private shotKey(S: PanoramaSettings): string {
    return [S.bearing, S.near, S.far, S.exaggeration, S.peaks, S.converge, S.sun, S.backdrop.height].join();
  }
  private sceneIds = new WeakMap<PanoramaScene, number>();
  private sceneCount = 0;
  private forestKey(scene: PanoramaScene, S: PanoramaSettings): string {
    let id = this.sceneIds.get(scene);
    if (!id) this.sceneIds.set(scene, (id = ++this.sceneCount));
    return [id, S.forest.on, S.forest.minHeight, S.forest.clear, S.backdrop.forest > 0].join();
  }
  private woodKey(scene: PanoramaScene, S: PanoramaSettings): string {
    return [this.forestKey(scene, S), S.trees, S.forest.density, S.forest.variety].join();
  }
  private treesKey(scene: PanoramaScene, S: PanoramaSettings): string {
    return [this.woodKey(scene, S), this.shotKey(S), S.forest.shape].join();
  }

  private forestMask(base: Base, scene: PanoramaScene, S: PanoramaSettings): Forest {
    const key = this.forestKey(scene, S);
    if (this.forest?.key === key) return this.forest;
    const g = base.main;
    const { canopy } = base.terrain;
    let mask = new Float32Array(g.cols * g.rows);
    if (S.forest.on) {
      if (canopy) {
        const m = S.forest.minHeight;
        for (let i = 0; i < mask.length; i++) mask[i] = smooth(m, m + 5, canopy.h[i]);
      } else mask = fillPolygons(g, scene.forests) as Float32Array<ArrayBuffer>;
      if (scene.clearings.length) {
        const cut = fillPolygons(g, scene.clearings);
        for (let i = 0; i < mask.length; i++) mask[i] *= 1 - cut[i];
      }
      // Couloir dégagé autour des pistes et remontées, au bord un peu irrégulier.
      if (S.forest.clear > 0) {
        const cell = ((g.bbox[2] - g.bbox[0]) / g.cols) * base.k;
        const cut = rasterize(g, (ctx, px) => {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(1, (2 * S.forest.clear) / cell);
          ctx.beginPath();
          for (const w of [...scene.pistes, ...scene.lifts]) for (const l of w.lines) l.forEach((p, i) => (i ? ctx.lineTo(...px(p)) : ctx.moveTo(...px(p))));
          ctx.stroke();
        });
        for (let i = 0; i < mask.length; i++) mask[i] *= 1 - cut[i];
      }
    }
    const wild = S.forest.on && S.backdrop.forest > 0 && base.back ? wildWood(base) : undefined;
    return (this.forest = { mask, key, ...(wild ? { wild } : {}) });
  }

  private sheet(base: Base, which: 'main' | 'back', step: number): Sheet {
    const id = which + step;
    let s = base.sheets.get(id);
    if (!s) {
      s = makeSheet(which === 'main' ? base.main : base.back!, step, base.local, base.k, which === 'back' ? base.main.bbox : undefined);
      base.sheets.set(id, s);
    }
    return s;
  }

  private shot(base: Base, which: 'main' | 'back', step: number, S: PanoramaSettings, view: View, sun: [number, number, number], near: number): Shot {
    const id = which + step;
    const key = this.shotKey(S);
    const old = this.shots.get(id);
    if (old?.key === key) return old.shot;
    const shot = which === 'main' ? shoot(this.sheet(base, which, step), view, sun) : shoot(this.sheet(base, which, step), view, sun, near, base.h0);
    this.shots.set(id, { key, shot });
    return shot;
  }

  private setBase(terrain: PanoramaTerrain, scene: PanoramaScene, S: PanoramaSettings): Base {
    const around = S.surroundings && !!terrain.back;
    if (this.base && this.base.terrain === terrain && String(this.base.area) === String(scene.area) && !!this.base.back === around) return this.base;
    this.shots.clear();
    this.forest = undefined;
    this.wood = undefined;
    this.trees = undefined;
    this.depthCache = undefined;
    this.dropBuffers();
    return (this.base = makeBase(terrain, scene.area, around));
  }

  /**
   * Prépare une image : relief projeté (allégé ou entier), arbres, cadre. `ratio` : format de
   * l'image (0 : automatique). `pause` rend la main au navigateur entre deux étapes.
   */
  *plan(terrain: PanoramaTerrain, scene: PanoramaScene, S: PanoramaSettings, draft: boolean): Generator<string, Omit<Setup, 'frame' | 'top'> & { auto: Auto }> {
    const base = this.setBase(terrain, scene, S);
    const beta = S.bearing * RAD;
    let [fmin, fmax] = [Infinity, -Infinity];
    const a = base.areaM;
    for (const [X, Y] of [
      [a[0], a[1]],
      [a[2], a[1]],
      [a[0], a[3]],
      [a[2], a[3]],
    ]) {
      const { f } = viewAxes(beta, ...base.local(X, Y));
      fmin = Math.min(fmin, f);
      fmax = Math.max(fmax, f);
    }
    const view = makeView(S, base.h0, base.h1, fmin, fmax);
    // Direction du soleil : dans le repère du regard (droite, fond, haut), puis est, nord, haut.
    const A = S.sun * RAD;
    const sr = Math.sin(A) * Math.cos(SUN_ELEVATION);
    const sf = -Math.cos(A) * Math.cos(SUN_ELEVATION);
    const sun: [number, number, number] = [sr * Math.cos(beta) + sf * Math.sin(beta), -sr * Math.sin(beta) + sf * Math.cos(beta), Math.sin(SUN_ELEVATION)];
    const step = draft ? DRAFT_STEP : 1;
    const edge = edgeOf(base, view);
    const { near } = edge;
    // Le cadre se calcule toujours sur la grille allégée : il ne saute pas entre l'esquisse et l'image fine.
    const lite = [this.shot(base, 'main', DRAFT_STEP, S, view, sun, near), ...(base.back ? [this.shot(base, 'back', DRAFT_STEP, S, view, sun, near)] : [])];
    yield 'Forêts…';
    const { mask, wild } = this.forestMask(base, scene, S);
    const woodKey = this.woodKey(scene, S);
    if (this.wood?.key !== woodKey) this.wood = plantTrees(base, mask, wild, S.forest, S.trees, woodKey);
    const treesKey = this.treesKey(scene, S);
    if (this.trees?.key !== treesKey) this.trees = { key: treesKey, data: shootTrees(this.wood, view, S.forest) };
    if (!draft) {
      yield 'Relief et lumière…';
      this.shot(base, 'main', 1, S, view, sun, near);
      if (base.back) {
        yield 'Montagnes du fond…';
        this.shot(base, 'back', 1, S, view, sun, near);
      }
    }
    const auto = autoFrame(edge, lite, S.peakLabels);
    return { S, base, view, sun, near: near - FRONT, t0: auto.t0, dt: auto.dt, step, auto };
  }

  /** Cadre de l'image : toute la zone, puis le zoom et le déplacement demandés. */
  frame(auto: Auto, S: PanoramaSettings, W: number, H: number): Framing {
    const ratio = W / H;
    const visW = Math.max(auto.w, auto.h * ratio) / S.zoom;
    const visH = visW / ratio;
    return { s: W / visW, xc: auto.xc + S.panX * auto.w, yc: auto.yb - auto.h / 2 + S.panY * auto.h, W, H, fx: visW / auto.w, fy: visH / auto.h };
  }

  // ---------- Carte graphique ----------
  private open(w: number, h: number): WebGLRenderingContext {
    if (this.gl?.isContextLost()) this.forget();
    let gl = this.gl;
    if (!gl) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = w;
      this.canvas.height = h;
      gl = this.canvas.getContext('webgl', { depth: true, antialias: true, premultipliedAlpha: false, alpha: false }) ?? undefined;
      const inst = gl?.getExtension('ANGLE_instanced_arrays');
      if (!gl || !inst || !gl.getExtension('OES_element_index_uint')) throw new Error('Votre navigateur ne permet pas de peindre la perspective (WebGL indisponible).');
      this.gl = gl;
      this.inst = inst;
      for (const [id, vs, fs] of [
        ['ground', VS_GROUND, FS_GROUND],
        ['depth', VS_GROUND, FS_DEPTH],
        ['tree', VS_TREE, FS_TREE],
        ['sky', VS_FULL, FS_SKY],
        ['ridge', VS_FULL, FS_RIDGE],
      ])
        this.programs.set(id, this.program(gl, vs, fs));
    }
    const max = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, ...(gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array));
    if (w > max || h > max) throw new Error(`Image trop grande pour cet appareil (${max} pixels au plus) : choisissez une taille plus petite.`);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return gl;
  }

  private program(gl: WebGLRenderingContext, vs: string, fs: string) {
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Peinture impossible : ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Peinture impossible : ${gl.getProgramInfoLog(p)}`);
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      at: (n: string) => gl.getAttribLocation(p, n),
      un: (n: string) => {
        if (!uniforms.has(n)) uniforms.set(n, gl.getUniformLocation(p, n));
        return uniforms.get(n)!;
      },
    };
  }

  private fill(gl: WebGLRenderingContext, target: number, old: WebGLBuffer | undefined, data: AllowSharedBufferSource, usage: number): WebGLBuffer {
    const b = old ?? gl.createBuffer()!;
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, usage);
    return b;
  }

  /** Dessine le relief (ou sa profondeur) ; `ox`, `oy` : coin du morceau peint dans l'image entière. */
  private ground(gl: WebGLRenderingContext, prog: string, d: Setup, w: number, h: number, scale: number, ox: number, oy: number): void {
    const P = this.programs.get(prog)!;
    gl.useProgram(P.p);
    this.place(gl, P, d, w, h, scale, ox, oy);
    gl.uniform1f(P.un('u_cut'), -1e6);
    for (const which of ['main', 'back'] as const) {
      if (which === 'back' && !d.base.back) continue;
      const id = which + d.step;
      const sheet = this.sheet(d.base, which, d.step);
      const shot = this.shots.get(id)!.shot;
      const b = this.buffers.get(id) ?? {};
      this.buffers.set(id, b);
      b.land ??= this.fill(gl, gl.ARRAY_BUFFER, undefined, sheet.land, gl.STATIC_DRAW);
      b.idx ??= this.fill(gl, gl.ELEMENT_ARRAY_BUFFER, undefined, sheet.idx, gl.STATIC_DRAW);
      if (b.shotOf !== shot.data) {
        b.shot = this.fill(gl, gl.ARRAY_BUFFER, b.shot, shot.data, gl.DYNAMIC_DRAW);
        b.shotOf = shot.data;
      }
      if (sheet.wood?.key !== this.forest!.key) sheet.wood = this.woodOf(which, which === 'main' ? d.base.main : d.base.back!, sheet, d.step);
      if (sheet.wood && b.woodOf !== sheet.wood.data) {
        b.wood = this.fill(gl, gl.ARRAY_BUFFER, b.wood, sheet.wood.data, gl.STATIC_DRAW);
        b.woodOf = sheet.wood.data;
      }
      const on: number[] = [];
      const attr = (name: string, buf: WebGLBuffer | undefined, size: number, stride: number, off: number) => {
        const loc = P.at(name);
        if (loc < 0) return;
        if (!buf) {
          gl.disableVertexAttribArray(loc);
          gl.vertexAttrib1f(loc, 0);
          return;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
        on.push(loc);
      };
      attr('a_pos', b.shot, 3, SHOT * 4, 0);
      attr('a_light', b.shot, 2, SHOT * 4, 12);
      attr('a_land', b.land, 4, 16, 0);
      attr('a_wood', b.wood, 1, 4, 0);
      gl.uniform1f(P.un('u_back'), which === 'back' ? 1 : 0);
      // Devant la zone, les montagnes autour boucheraient la vue.
      gl.uniform1f(P.un('u_cut'), which === 'back' ? d.near : -1e6);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
      gl.drawElements(gl.TRIANGLES, sheet.idx.length, gl.UNSIGNED_INT, 0);
      for (const l of on) gl.disableVertexAttribArray(l);
    }
  }

  private woodOf(which: 'main' | 'back', g: Grid, s: Sheet, step: number): { key: string; data: Float32Array } {
    const out = new Float32Array(s.cols * s.rows);
    const mask = which === 'main' ? this.forest!.mask : this.forest!.wild;
    if (!mask) return { key: this.forest!.key, data: out };
    for (let r = 0, i = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++, i++) out[i] = mask[r * step * g.cols + c * step];
    return { key: this.forest!.key, data: out };
  }

  private place(gl: WebGLRenderingContext, P: { un: (n: string) => WebGLUniformLocation | null }, d: Setup, w: number, h: number, scale: number, ox: number, oy: number): void {
    const f = d.frame;
    gl.uniform2f(P.un('u_size'), w, h);
    gl.uniform3f(P.un('u_frame'), f.s * scale, (f.W / 2 - f.xc * f.s) * scale - ox, (f.H / 2 - f.yc * f.s) * scale - oy);
    gl.uniform2f(P.un('u_depth'), d.t0, d.dt);
  }

  private depthTarget(gl: WebGLRenderingContext, w: number, h: number): { tex: WebGLTexture; free: () => void } {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const rb = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    return {
      tex,
      free: () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fb);
        gl.deleteRenderbuffer(rb);
        gl.deleteTexture(tex);
      },
    };
  }

  private clear(gl: WebGLRenderingContext, w: number, h: number): void {
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  /** Profondeur de l'image (0 = tout près, 1 = au plus loin, 2 = ciel), sur une grille d'au plus `max` pixels de large. */
  depth(d: Setup, max = 1200): { w: number; h: number; data: Float32Array } {
    const f = d.frame;
    const k = Math.min(1, max / f.W);
    const w = Math.max(2, Math.round(f.W * k));
    const h = Math.max(2, Math.round(f.H * k));
    const key = [this.shotKey(d.S), d.step, f.s * k, f.xc, f.yc, w, h].join();
    if (this.depthCache?.key === key) return this.depthCache;
    const gl = this.open(Math.max(2, this.canvas.width), Math.max(2, this.canvas.height));
    const target = this.depthTarget(gl, w, h);
    this.clear(gl, w, h);
    this.ground(gl, 'depth', d, w, h, k, 0, 0);
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    target.free();
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = (h - 1 - y) * w;
      for (let x = 0; x < w; x++) {
        const i = (row + x) * 4;
        data[y * w + x] = px[i + 3] === 0 ? 2 : px[i] / 255 + px[i + 1] / 65025 + px[i + 2] / 16581375;
      }
    }
    this.depthCache = { key, w, h, data };
    return this.depthCache;
  }

  /** Peint l'image (ou un morceau : coin `ox`, `oy`, taille `w` × `h`, l'image entière agrandie de `scale`). */
  paint(d: Setup, w: number, h: number, scale = 1, ox = 0, oy = 0): HTMLCanvasElement {
    const { S, frame: f } = d;
    const pal = paletteOf(S.colors, S.frost);
    const gl = this.open(w, h);
    // 1. La profondeur de ce morceau : les traits de crête s'y lisent.
    const ridges = S.backdrop.ridges > 0;
    let target: ReturnType<PanoramaEngine['depthTarget']> | undefined;
    if (ridges) {
      target = this.depthTarget(gl, w, h);
      this.clear(gl, w, h);
      this.ground(gl, 'depth', d, w, h, scale, ox, oy);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    this.clear(gl, w, h);
    const side = Math.sin(S.sun * RAD) <= 0 ? 1 : -1;
    const rgb = (P: { un: (n: string) => WebGLUniformLocation | null }, list: Record<string, readonly number[]>) => {
      for (const [n, c] of Object.entries(list)) gl.uniform3f(P.un(n), c[0], c[1], c[2]);
    };
    // 2. Le ciel, derrière tout.
    const sky = this.programs.get('sky')!;
    gl.useProgram(sky.p);
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform2f(sky.un('u_origin'), ox, oy);
    gl.uniform2f(sky.un('u_size'), w, h);
    const top = d.top * scale;
    gl.uniform4f(sky.un('u_sky'), f.W * scale, top, Math.min(f.H * scale, top + 0.18 * f.H * scale), S.backdrop.clouds);
    gl.uniform1f(sky.un('u_side'), side);
    rgb(sky, { u_top: pal.sky[0], u_middle: pal.sky[1], u_low: pal.sky[2] });
    this.quad(gl, sky.at('a_corner'));
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    // 3. Le relief.
    const P = this.programs.get('ground')!;
    gl.useProgram(P.p);
    const sl = Math.hypot(d.sun[0], d.sun[1]) || 1;
    gl.uniform2f(P.un('u_sunDir'), d.sun[0] / sl, d.sun[1] / sl);
    gl.uniform1f(P.un('u_haze'), S.haze);
    gl.uniform1f(P.un('u_mist'), S.backdrop.mist);
    gl.uniform1f(P.un('u_wild'), S.forest.on ? S.backdrop.forest : 0);
    gl.uniform1f(P.un('u_floor'), S.forest.floor);
    gl.uniform3f(P.un('u_alt'), d.base.h0, d.base.h1, d.base.valley);
    rgb(P, {
      u_lit: pal.lit,
      u_mid: pal.mid,
      u_shade: pal.shade,
      u_deep: pal.deep,
      u_rockLit: pal.rockLit,
      u_rockShade: pal.rockShade,
      u_treeLit: pal.treeLit,
      u_treeShade: pal.treeShade,
      u_hazeCol: pal.haze,
      u_farCol: pal.sky[2],
    });
    this.ground(gl, 'ground', d, w, h, scale, ox, oy);
    // 4. Les sapins, du fond vers l'avant.
    this.drawTrees(gl, d, w, h, scale, ox, oy, side, (T) => rgb(T, { u_treeLit: pal.treeLit, u_treeShade: pal.treeShade, u_shadow: pal.treeShadow, u_lit: pal.lit, u_hazeCol: pal.haze }));
    // 5. Les crêtes.
    if (target) {
      const R = this.programs.get('ridge')!;
      gl.useProgram(R.p);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.tex);
      gl.uniform1i(R.un('u_tex'), 0);
      const thick = Math.max(1, (f.W * scale) / 1800);
      gl.uniform2f(R.un('u_texel'), thick / w, thick / h);
      gl.uniform4f(R.un('u_line'), pal.ridge[0], pal.ridge[1], pal.ridge[2], S.backdrop.ridges);
      gl.uniform2f(R.un('u_depth'), d.t0, d.dt);
      gl.uniform2f(R.un('u_size'), w, h);
      gl.uniform2f(R.un('u_origin'), 0, 0);
      this.quad(gl, R.at('a_corner'));
      gl.disable(gl.BLEND);
      target.free();
    }
    return this.canvas;
  }

  private quad(gl: WebGLRenderingContext, loc: number): void {
    const b = this.buffers.get('quad') ?? {};
    b.land ??= this.fill(gl, gl.ARRAY_BUFFER, undefined, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.buffers.set('quad', b);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.land);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(loc);
  }

  private drawTrees(gl: WebGLRenderingContext, d: Setup, w: number, h: number, scale: number, ox: number, oy: number, side: number, tint: (T: { un: (n: string) => WebGLUniformLocation | null }) => void): void {
    const all = this.trees?.data;
    if (!all?.length) return;
    const { S, frame: f } = d;
    // Seulement les arbres du cadre (les autres coûteraient pour rien).
    const s = f.s * scale;
    const cx = (f.W / 2 - f.xc * f.s) * scale - ox;
    const cy = (f.H / 2 - f.yc * f.s) * scale - oy;
    const seen = new Float32Array(all.length);
    let n = 0;
    for (let i = 0; i < all.length; i += TREE) {
      if (all[i + 2] < d.near) continue;
      const tw = all[i + 3] * s;
      const x = all[i] * s + cx;
      const y = all[i + 1] * s + cy;
      if (x < -2 * tw || x > w + 2 * tw || y < -tw || y > h + 4 * tw) continue;
      for (let j = 0; j < TREE; j++) seen[n + j] = all[i + j];
      n += TREE;
    }
    if (!n) return;
    const T = this.programs.get('tree')!;
    const inst = this.inst!;
    gl.useProgram(T.p);
    this.place(gl, T, d, w, h, scale, ox, oy);
    gl.uniform1f(T.un('u_side'), side);
    gl.uniform2f(T.un('u_alpha'), S.forest.shadow * 0.8, 0.25 + 0.6 * S.frost);
    gl.uniform1f(T.un('u_haze'), S.haze);
    tint(T);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    // Dessin plus fouillé quand les arbres sont assez grands pour qu'on le voie.
    const fine = CROWN * S.trees * s > 9;
    const id = `tree-${S.forest.shape}-${fine}`;
    const b = this.buffers.get(id) ?? {};
    const shape = treeShape(S.forest.shape, fine);
    b.land ??= this.fill(gl, gl.ARRAY_BUFFER, undefined, shape, gl.STATIC_DRAW);
    this.buffers.set(id, b);
    const each = this.buffers.get('trees') ?? {};
    each.shot = this.fill(gl, gl.ARRAY_BUFFER, each.shot, seen.subarray(0, n), gl.STREAM_DRAW);
    this.buffers.set('trees', each);
    const [aShape, aTree, aVary] = [T.at('a_shape'), T.at('a_tree'), T.at('a_vary')];
    gl.bindBuffer(gl.ARRAY_BUFFER, b.land);
    gl.enableVertexAttribArray(aShape);
    gl.vertexAttribPointer(aShape, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, each.shot);
    for (const [loc, size, off] of [
      [aTree, 4, 0],
      [aVary, 2, 16],
    ]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, TREE * 4, off);
      inst.vertexAttribDivisorANGLE(loc, 1);
    }
    inst.drawArraysInstancedANGLE(gl.TRIANGLES, 0, shape.length / 3, n / TREE);
    for (const loc of [aTree, aVary]) inst.vertexAttribDivisorANGLE(loc, 0);
    for (const loc of [aShape, aTree, aVary]) gl.disableVertexAttribArray(loc);
    gl.disable(gl.BLEND);
    gl.depthFunc(gl.LESS);
  }

  private dropBuffers(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) for (const b of this.buffers.values()) for (const x of [b.land, b.wood, b.idx, b.shot]) if (x) gl.deleteBuffer(x);
    this.buffers.clear();
  }

  private forget(): void {
    this.gl = undefined;
    this.inst = undefined;
    this.buffers.clear();
    this.programs.clear();
  }

  /** Libère la carte graphique (l'onglet est quitté, ou l'image est finie). Le reste est gardé. */
  release(): void {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.forget();
    this.canvas.width = this.canvas.height = 1;
  }
}

/** Le cadre automatique : toute la zone et une petite marge ; en hauteur, jusqu'aux sommets du fond. */
interface Auto {
  xc: number;
  /** Bas du cadre. */
  yb: number;
  w: number;
  h: number;
  t0: number;
  dt: number;
}

/** Emprise de la zone (avec une petite marge) une fois dessinée, et sa profondeur la plus proche. */
function edgeOf(base: Base, view: View): { xmin: number; xmax: number; ymin: number; ymax: number; near: number } {
  const frame = grow(base.areaM, 0.16);
  let [xmin, xmax, ymin, ymax, near] = [Infinity, -Infinity, Infinity, -Infinity, Infinity];
  for (let j = 0; j <= 30; j++)
    for (let i = 0; i <= 30; i++) {
      const X = frame[0] + ((frame[2] - frame[0]) * i) / 30;
      const Y = frame[1] + ((frame[3] - frame[1]) * j) / 30;
      const h = sample(base.main, X, Y);
      if (!Number.isFinite(h)) continue;
      const [x, y] = base.local(X, Y);
      const p = projectDisplay(view, x, y, displayHeight(view, h, depthOf(view, x, y)));
      xmin = Math.min(xmin, p.x);
      xmax = Math.max(xmax, p.x);
      ymin = Math.min(ymin, p.y);
      ymax = Math.max(ymax, p.y);
      near = Math.min(near, p.t);
    }
  return { xmin, xmax, ymin, ymax, near };
}

function autoFrame(edge: ReturnType<typeof edgeOf>, shots: Shot[], sky: boolean): Auto {
  const { xmin, xmax, ymax, near } = edge;
  let { ymin } = edge;
  let [t0, t1] = [Infinity, -Infinity];
  shots.forEach((s, which) => {
    const d = s.data;
    for (let i = 0; i < d.length; i += SHOT) {
      const t = d[i + 2];
      if (t < t0 && (!which || t >= near - FRONT)) t0 = t;
      if (t > t1) t1 = t;
      if (t >= near && d[i] >= xmin && d[i] <= xmax && d[i + 1] < ymin) ymin = d[i + 1];
    }
  });
  const w = xmax - xmin;
  // Avec les noms des sommets, un peu plus de ciel pour les écrire.
  const h = Math.min(1.25 * w, Math.max(0.45 * w, ymax - ymin + (sky ? 0.12 : 0.07) * w));
  return { xc: (xmin + xmax) / 2, yb: ymax, w, h, t0: t0 - 0.01, dt: t1 - t0 + 0.02 };
}

export type { Auto, Framing };
