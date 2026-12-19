/**
 * Peinture du panorama : le relief vu « à plusieurs perspectives » (voir projection.ts),
 * peint comme une carte alpine classique à la gouache et à l'aérographe :
 * - neige ensoleillée lumineuse, ombres bleues nettes (ombres portées comprises) ;
 * - parois rocheuses texturées (strates, couloirs, vires enneigées) là où c'est raide ;
 * - forêts de sapins sombres peints un par un, avec leur ombre sur la neige ;
 * - brume bleutée sur les lointains, ciel dégradé, grain du papier, crêtes cernées ;
 * - pistes, remontées et leurs noms par-dessus (cachés derrière les crêtes).
 *
 * Le relief est dessiné par la carte graphique (WebGL) ; le reste sur un canevas 2D.
 */
import type { Position } from 'geojson';
import { PISTE_DIFFICULTIES } from '../osm/categories';
import type { Landmarks } from './landmarks';
import { depthOf, displayHeight, hexOf, makeView, paletteOf, projectDisplay, viewAxes, widthAt, type Palette, type PanoramaSettings, type View } from './projection';
import { castShadows, cellCenter, grow, mercX, mercY, sample, toMercBbox, type Bbox, type Grid, type PanoramaTerrain } from './terrain';

export interface PanoramaWay {
  name: string;
  kind: string;
  lines: Position[][];
}

/** Ce que l'on peint en plus du relief (coordonnées en longitude, latitude). */
export interface PanoramaScene {
  /** La zone peinte. */
  area: Bbox;
  pistes: PanoramaWay[];
  lifts: PanoramaWay[];
  /** Zones de forêt dessinées sur le plan (utilisées si la hauteur des arbres manque). */
  forests: Position[][][];
  /** Zones où la forêt est effacée. */
  clearings: Position[][][];
  /** Secteurs du domaine : nom et point central (pour « SECTEUR LAC »…). */
  sectors?: { name: string; at: Position }[];
  /** La station elle-même (cartouche avec son altitude). */
  resort?: { name: string; at: Position };
  /** Sommets et villages autour (OpenStreetMap). */
  landmarks?: Landmarks;
}

const RAD = Math.PI / 180;
const SUN_ELEVATION = 32 * RAD;


const VS = `
attribute vec3 a_pos;
attribute vec4 a_a;
attribute vec4 a_b;
uniform vec2 u_size;
varying vec4 v_a;
varying vec4 v_b;
void main() {
  v_a = a_a;
  v_b = a_b;
  gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, a_pos.z, 1.0);
}`;

/** Peinture du relief : v_a = (lumière, ombre portée, pente en degrés, forêt), v_b = (profondeur, altitude 0–1, x, y en mètres). */
const FS_PAINT = `
precision highp float;
varying vec4 v_a;
varying vec4 v_b;
uniform float u_haze;
uniform vec3 u_lit;
uniform vec3 u_mid;
uniform vec3 u_shade;
uniform vec3 u_deep;
uniform vec3 u_rockLit;
uniform vec3 u_rockShade;
uniform vec3 u_hazeCol;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; }
  return s;
}
void main() {
  float lam = v_a.x;
  float shadow = v_a.y;
  float slope = v_a.z;
  float forest = v_a.w;
  float t = v_b.x;
  float hn = v_b.y;
  vec2 w = v_b.zw;
  // Coups de pinceau : grandes variations douces de la lumière.
  float brush = fbm(w * 0.004) - 0.5;
  float l = lam * (1.0 - 0.9 * shadow) + brush * 0.08;
  // Neige : lumière chaude, terminateur net, ombres bleues (aérographe dans les dégradés).
  vec3 lit = u_lit;
  vec3 mid = u_mid;
  vec3 shade = u_shade;
  vec3 deep = u_deep;
  float sun = smoothstep(0.17, 0.24, l);
  vec3 inShade = mix(deep, shade, smoothstep(-0.05, 0.17, l + brush * 0.1));
  vec3 inSun = mix(mid, lit, smoothstep(0.3, 0.85, l));
  vec3 snow = mix(inShade, inSun, sun);
  // Fines traînées dans le sens de la pente (aérographe).
  snow *= 1.0 + (noise(vec2(w.x * 0.05, w.y * 0.05)) - 0.5) * 0.035;
  // Rochers : là où c'est trop raide pour la neige.
  float rock = smoothstep(36.0, 43.0, slope + (fbm(w * 0.02) - 0.5) * 8.0) * (1.0 - forest);
  float strata = smoothstep(0.3, 0.7, fract(hn * 11.0 + fbm(w * 0.012) * 1.4));
  float gully = fbm(vec2(w.x * 0.035, w.y * 0.035) + 3.0);
  vec3 rockLit = u_rockLit;
  vec3 rockShade = u_rockShade;
  vec3 rockc = mix(rockShade, rockLit, smoothstep(0.12, 0.5, l));
  rockc *= (0.8 + 0.25 * strata) * (0.78 + 0.4 * gully);
  // Vires et couloirs enneigés dans les rochers.
  float ledge = smoothstep(0.58, 0.66, fbm(w * 0.028 + 7.0)) * (1.0 - smoothstep(48.0, 62.0, slope));
  rock *= 1.0 - ledge * 0.9;
  vec3 col = mix(snow, rockc, rock);
  // Sous-bois : la neige entre les sapins est plus sombre.
  col = mix(col, col * vec3(0.66, 0.74, 0.78), forest * 0.4);
  // Brume bleutée sur les lointains.
  float hz = u_haze * clamp((t - 0.15) / 2.4, 0.0, 1.0);
  col = mix(col, u_hazeCol, hz * 0.9);
  // Grain de la peinture.
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.022;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Profondeur codée en couleur (pour savoir ensuite ce qui est caché derrière les crêtes). */
const FS_DEPTH = `
precision highp float;
varying vec4 v_a;
varying vec4 v_b;
void main() {
  float z = gl_FragCoord.z;
  vec3 enc = fract(z * vec3(1.0, 255.0, 65025.0));
  enc -= enc.yzz * vec3(1.0 / 255.0, 1.0 / 255.0, 0.0);
  gl_FragColor = vec4(enc, 1.0);
}`;

const VS_TREE = `
attribute vec3 a_pos;
attribute vec4 a_col;
uniform vec2 u_size;
varying vec4 v_col;
void main() {
  v_col = a_col;
  gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, a_pos.z, 1.0);
}`;
const FS_TREE = `
precision mediump float;
varying vec4 v_col;
void main() { gl_FragColor = v_col; }`;

/** Petit générateur pseudo-aléatoire répétable (le même panorama à chaque fois). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Remplit un masque (0 à 1, une valeur par case de la grille) avec des zones en longitude, latitude. */
function rasterize(g: Grid, polys: Position[][][]): Float32Array {
  const out = new Float32Array(g.cols * g.rows);
  if (!polys.length) return out;
  const cv = document.createElement('canvas');
  cv.width = g.cols;
  cv.height = g.rows;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const [x0, y0, x1, y1] = g.bbox;
  const px = (p: Position) => [((mercX(p[0]) - x0) / (x1 - x0)) * g.cols, ((y1 - mercY(p[1])) / (y1 - y0)) * g.rows] as const;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  for (const poly of polys)
    for (const ring of poly) {
      ring.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
  ctx.fill('evenodd');
  const data = ctx.getImageData(0, 0, g.cols, g.rows).data;
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] / 255;
  return out;
}

interface Mesh {
  /** px, py, z, lumière, ombre, pente, forêt, profondeur, altitude 0–1, x, y */
  data: Float32Array;
  cols: number;
  rows: number;
  /** Triangles gardés, par tranches de lignes (indices sur 16 bits). */
  bands: { first: number; idx: Uint16Array }[];
}
const STRIDE = 11;

/** Un nom écrit sur le panorama : son identifiant (pour le déplacer) et sa boîte, en pixels. */
export interface PanoramaLabel {
  id: string;
  box: [number, number, number, number];
}

/** Taille du cadre peint par rapport au cadre automatique (pour déplacer la caméra au doigt). */
export interface PanoramaFrame {
  fx: number;
  fy: number;
  /** Les noms posés (sommets, secteurs, villages), pour les déplacer au doigt. */
  labels?: PanoramaLabel[];
  /** Les sommets que l'on voit sur l'image (du plus haut au plus bas), nommés ou non. */
  peaks?: { name: string; ele: number }[];
  /** Les villages que l'on voit sur l'image. */
  places?: string[];
}

export interface PaintResult {
  canvas: HTMLCanvasElement;
}

/**
 * Peint le panorama. `say` reçoit des messages d'avancement. Renvoie l'image (canevas).
 */
export async function paintPanorama(
  terrain: PanoramaTerrain,
  scene: PanoramaScene,
  S: PanoramaSettings,
  width: number,
  say: (msg: string) => void = () => {},
  frameOut?: PanoramaFrame,
): Promise<HTMLCanvasElement> {
  const W = Math.round(width);
  const { main } = terrain;
  const back = S.surroundings ? terrain.back : undefined;
  const areaM = toMercBbox(scene.area);
  const cX = (areaM[0] + areaM[2]) / 2;
  const cY = (areaM[1] + areaM[3]) / 2;
  const k = Math.cos(((scene.area[1] + scene.area[3]) / 2) * RAD);
  const local = (X: number, Y: number): [number, number] => [(X - cX) * k, (Y - cY) * k];

  // Étendue de la zone dans le sens du regard, altitudes basse et haute.
  const beta = S.bearing * RAD;
  let fmin = Infinity;
  let fmax = -Infinity;
  for (const [X, Y] of [
    [areaM[0], areaM[1]],
    [areaM[2], areaM[1]],
    [areaM[0], areaM[3]],
    [areaM[2], areaM[3]],
  ]) {
    const [x, y] = local(X, Y);
    const { f } = viewAxes(beta, x, y);
    fmin = Math.min(fmin, f);
    fmax = Math.max(fmax, f);
  }
  const inside: number[] = [];
  for (let r = 0; r < main.rows; r++)
    for (let c = 0; c < main.cols; c++) {
      const [X, Y] = cellCenter(main, c, r);
      if (X >= areaM[0] && X <= areaM[2] && Y >= areaM[1] && Y <= areaM[3]) inside.push(main.h[r * main.cols + c]);
    }
  inside.sort((a, b) => a - b);
  const pick = (q: number) => inside[Math.min(inside.length - 1, Math.floor(q * inside.length))] ?? 0;
  const view = makeView(S, pick(0.01), pick(0.995), fmin, fmax);
  const pal = paletteOf(S.colors, S.frost);

  // Direction du soleil : dans le repère du regard (droite, fond, haut), puis est, nord, haut.
  const A = S.sun * RAD;
  const sr = Math.sin(A) * Math.cos(SUN_ELEVATION);
  const sf = -Math.cos(A) * Math.cos(SUN_ELEVATION);
  const sunW: [number, number, number] = [sr * Math.cos(beta) + sf * Math.sin(beta), -sr * Math.sin(beta) + sf * Math.cos(beta), Math.sin(SUN_ELEVATION)];

  // Forêt : hauteur des arbres (IGN), sinon les zones de forêt du plan ; moins les zones effacées.
  say('Forêts…');
  await tick();
  const forest = new Float32Array(main.cols * main.rows);
  if (terrain.canopy) terrain.canopy.h.forEach((v, i) => (forest[i] = smooth(2, 7, v)));
  else forest.set(rasterize(main, scene.forests));
  if (scene.clearings.length) {
    const cut = rasterize(main, scene.clearings);
    forest.forEach((v, i) => (forest[i] = v * (1 - cut[i])));
  }

  say('Relief et lumière…');
  await tick();
  const mainMesh = buildMesh(main, view, local, k, sunW, forest);
  let tMainMin = Infinity;
  for (let i = 0; i < mainMesh.data.length; i += STRIDE) tMainMin = Math.min(tMainMin, mainMesh.data[i + 7]);
  // Montagnes autour : là où elles recouvrent la zone fine, on reprend ses altitudes (pas de marche au raccord).
  let backGrid: Grid | undefined;
  if (back) {
    backGrid = { ...back, h: back.h.slice() };
    for (let r = 0; r < back.rows; r++)
      for (let c = 0; c < back.cols; c++) {
        const [X, Y] = cellCenter(back, c, r);
        const v = sample(main, X, Y);
        if (Number.isFinite(v)) backGrid.h[r * back.cols + c] = v;
      }
  }
  const backMesh = backGrid ? buildMesh(backGrid, view, local, k, sunW, undefined) : undefined;

  // Cadrage : la zone choisie et une petite marge ; en hauteur, jusqu'aux sommets du fond.
  const frame = grow(areaM, 0.16);
  let xmin = Infinity;
  let xmax = -Infinity;
  let ymin = Infinity;
  let ymax = -Infinity;
  let tNear = Infinity;
  for (let j = 0; j <= 30; j++)
    for (let i = 0; i <= 30; i++) {
      const X = frame[0] + ((frame[2] - frame[0]) * i) / 30;
      const Y = frame[1] + ((frame[3] - frame[1]) * j) / 30;
      const h = sample(main, X, Y);
      if (!Number.isFinite(h)) continue;
      const [x, y] = local(X, Y);
      const p = projectDisplay(view, x, y, displayHeight(view, h, depthOf(view, x, y)));
      xmin = Math.min(xmin, p.x);
      xmax = Math.max(xmax, p.x);
      ymin = Math.min(ymin, p.y);
      ymax = Math.max(ymax, p.y);
      tNear = Math.min(tNear, p.t);
    }
  for (const m of [mainMesh, backMesh]) {
    if (!m) continue;
    for (let i = 0; i < m.data.length; i += STRIDE) {
      const x = m.data[i];
      if (x >= xmin && x <= xmax && m.data[i + 7] >= tNear) ymin = Math.min(ymin, m.data[i + 1]);
    }
  }
  // Cadre automatique (en mètres dessinés) : toute la zone, un peu de ciel au-dessus.
  const autoW = xmax - xmin;
  const s0 = W / autoW;
  // Avec les noms des sommets, un peu plus de ciel pour les écrire.
  const autoH = Math.min(1.25 * W, Math.max(0.45 * W, (ymax - ymin) * s0 + (S.peakLabels ? 0.12 : 0.07) * W)) / s0;
  // Format choisi (ex. celui de la feuille) : le cadre automatique y tient en entier, puis la caméra zoome et se déplace.
  const ratio = S.ratio > 0 ? S.ratio : autoW / autoH;
  const visW = Math.max(autoW, autoH * ratio) / S.zoom;
  const visH = visW / ratio;
  const s = W / visW;
  const H = Math.round(Math.min(2 * W, W / ratio));
  const xc = (xmin + xmax) / 2 + S.panX * autoW;
  const yc = ymax - autoH / 2 + S.panY * autoH;
  const toPx = (x: number, y: number): [number, number] => [W / 2 + (x - xc) * s, H / 2 + (y - yc) * s];
  if (frameOut) {
    frameOut.fx = visW / autoW;
    frameOut.fy = visH / autoH;
  }

  // Profondeurs : de la plus proche à la plus lointaine, ramenées entre -1 et 1.
  const tmin = tMainMin;
  let tmax = -Infinity;
  for (const m of [mainMesh, backMesh])
    if (m) for (let i = 0; i < m.data.length; i += STRIDE) tmax = Math.max(tmax, m.data[i + 7]);
  const zOf = (t: number) => Math.min(1, Math.max(-1, ((t - tmin) / (tmax - tmin + 1e-6)) * 2 - 1));
  for (const m of [mainMesh, backMesh]) {
    if (!m) continue;
    for (let i = 0; i < m.data.length; i += STRIDE) {
      const [px, py] = toPx(m.data[i], m.data[i + 1]);
      m.data[i] = px;
      m.data[i + 1] = py;
      m.data[i + 2] = zOf(m.data[i + 7]);
    }
  }
  if (backMesh) cutBack(backMesh, backGrid!, main, tNear - 0.05);
  cutBack(mainMesh, main, undefined, -Infinity);

  say('Sapins…');
  await tick();
  const trees = buildTrees(main, forest, view, local, k, S, pal, s, toPx, zOf, tNear - 0.05, W, H);

  say('Peinture…');
  await tick();
  const gl = new GlPainter(W, H);
  try {
    const depth = gl.depth([mainMesh, backMesh]);
    const paint = gl.paint([mainMesh, backMesh], trees, S.haze, pal);
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d')!;
    drawSky(ctx, W, H, depth, pal);
    ctx.drawImage(paint, 0, 0);
    drawRidges(ctx, W, H, depth, pal);
    const boxes: [number, number, number, number][] = [];
    if (S.pistes) {
      say('Pistes et remontées…');
      await tick();
      drawWays(ctx, scene, S, view, local, main, backGrid, toPx, zOf, depth, W, H, boxes);
    }
    drawPaper(ctx, W, H);
    const labels = drawLandmarks(ctx, scene, S, pal, view, local, main, backGrid, toPx, zOf, depth, W, H, boxes);
    if (frameOut) Object.assign(frameOut, labels);
    return out;
  } finally {
    gl.dispose();
  }
}

/** Sommets du relief : position projetée, lumière, ombre, pente, forêt. */
function buildMesh(
  g: Grid,
  view: View,
  local: (X: number, Y: number) => [number, number],
  k: number,
  sunW: [number, number, number],
  forest: Float32Array | undefined,
): Mesh {
  const { cols, rows, h } = g;
  const n = cols * rows;
  const hd = new Float32Array(n);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [x, y] = local(...cellCenter(g, c, r));
      hd[r * cols + c] = displayHeight(view, h[r * cols + c], depthOf(view, x, y));
    }
  const cw = ((g.bbox[2] - g.bbox[0]) / cols) * k;
  const ch = ((g.bbox[3] - g.bbox[1]) / rows) * k;
  const shadow = castShadows(hd, cols, rows, cw, ch, sunW);
  const sl = Math.hypot(...sunW);
  const sun = sunW.map((v) => v / sl);
  const data = new Float32Array(n * STRIDE);
  const at = (arr: Float32Array, c: number, r: number) => arr[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const [X, Y] = cellCenter(g, c, r);
      const [x, y] = local(X, Y);
      const p = projectDisplay(view, x, y, hd[i]);
      // Pente du relief rehaussé (pour la lumière) et du relief réel (pour les rochers).
      const gx = (at(hd, c + 1, r) - at(hd, c - 1, r)) / (2 * cw);
      const gy = (at(hd, c, r - 1) - at(hd, c, r + 1)) / (2 * ch);
      const nl = Math.hypot(gx, gy, 1);
      const lam = Math.max(0, (-gx * sun[0] - gy * sun[1] + sun[2]) / nl);
      const rx = (at(h, c + 1, r) - at(h, c - 1, r)) / (2 * cw);
      const ry = (at(h, c, r - 1) - at(h, c, r + 1)) / (2 * ch);
      const o = i * STRIDE;
      data[o] = p.x;
      data[o + 1] = p.y;
      data[o + 2] = 0;
      data[o + 3] = lam;
      data[o + 4] = shadow[i];
      data[o + 5] = Math.atan(Math.hypot(rx, ry)) / RAD;
      data[o + 6] = forest ? forest[i] : 0;
      data[o + 7] = p.t;
      data[o + 8] = (h[i] - view.h0) / (view.h1 - view.h0);
      data[o + 9] = x;
      data[o + 10] = y;
    }
  return { data, cols, rows, bands: [] };
}

/**
 * Garde les triangles à peindre, par tranches de lignes. Pour les montagnes autour :
 * ni ce qui est déjà dans la zone (plus fine), ni ce qui est devant elle.
 */
function cutBack(m: Mesh, g: Grid, inner: Grid | undefined, tMin: number): void {
  const { cols, rows, data } = m;
  const per = Math.max(2, Math.floor(65535 / cols));
  const ib = inner ? inner.bbox : undefined;
  for (let r0 = 0; r0 < rows - 1; r0 += per - 1) {
    const r1 = Math.min(rows - 1, r0 + per - 1);
    const idx: number[] = [];
    for (let r = r0; r < r1; r++)
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const quad = [a, a + 1, a + cols, a + cols + 1];
        if (quad.some((q) => data[q * STRIDE + 7] < tMin)) continue;
        if (ib) {
          const inside = [
            [c, r],
            [c + 1, r + 1],
          ].every(([cc, rr]) => {
            const [X, Y] = cellCenter(g, cc, rr);
            return X > ib[0] && X < ib[2] && Y > ib[1] && Y < ib[3];
          });
          if (inside) continue;
        }
        const base = r0 * cols;
        idx.push(a - base, a + 1 - base, a + cols - base, a + 1 - base, a + cols + 1 - base, a + cols - base);
      }
    if (idx.length) m.bands.push({ first: r0 * cols, idx: new Uint16Array(idx) });
  }
}

interface Trees {
  pos: Float32Array;
  col: Uint8Array;
  count: number;
}

/** Sapins peints un par un (deux étages, côté soleil clair, côté ombre sombre, ombre sur la neige). */
function buildTrees(
  main: Grid,
  forest: Float32Array,
  view: View,
  local: (X: number, Y: number) => [number, number],
  k: number,
  S: PanoramaSettings,
  pal: Palette,
  s: number,
  toPx: (x: number, y: number) => [number, number],
  zOf: (t: number) => number,
  tMin: number,
  W: number,
  H: number,
): Trees {
  const fg: Grid = { ...main, h: forest };
  const crown = 24 * S.trees; // largeur d'un sapin peint, en mètres (bien plus gros que nature)
  const spacing = crown * 0.8;
  const step = spacing / k;
  const rand = rng(1234567);
  const sunRight = Math.sin(S.sun * RAD);
  const list: { px: number; py: number; z: number; t: number; w: number; h: number; v: number }[] = [];
  const [x0, y0, x1, y1] = main.bbox;
  for (let Y = y0 + step / 2; Y < y1; Y += step)
    for (let X = x0 + step / 2; X < x1; X += step) {
      const jx = X + (rand() - 0.5) * step * 0.9;
      const jy = Y + (rand() - 0.5) * step * 0.9;
      const keep = rand();
      const size = rand();
      const v = rand();
      const d = sample(fg, jx, jy);
      if (!(d > 0.05) || keep > d * 0.85) continue;
      const h = sample(main, jx, jy);
      const [x, y] = local(jx, jy);
      const p = projectDisplay(view, x, y, displayHeight(view, h, depthOf(view, x, y)));
      if (p.t < tMin) continue;
      const [px, py] = toPx(p.x, p.y);
      const w = crown * s * widthAt(view, p.t) * (0.75 + 0.5 * size);
      if (px < -w || px > W + w || py < -w || py > H + 3 * w) continue;
      list.push({ px, py, z: zOf(p.t - 0.004), t: p.t, w, h: w * (2.2 + 0.4 * v), v });
    }
  list.sort((a, b) => b.t - a.t); // du fond vers l'avant
  const VERTS = 18;
  const pos = new Float32Array(list.length * VERTS * 3);
  const col = new Uint8Array(list.length * VERTS * 4);
  let n = 0;
  const hazeK = (t: number) => S.haze * Math.min(1, Math.max(0, (t - 0.15) / 2.4)) * 0.9;
  const mix = (c: [number, number, number], t: number, d: number): [number, number, number] => {
    const hz = hazeK(t);
    return [0, 1, 2].map((i) => c[i] * d * (1 - hz) + pal.haze[i] * hz) as [number, number, number];
  };
  const put = (x: number, y: number, z: number, c: [number, number, number], a: number) => {
    pos[n * 3] = x;
    pos[n * 3 + 1] = y;
    pos[n * 3 + 2] = z;
    col[n * 4] = Math.round(Math.min(1, c[0]) * 255);
    col[n * 4 + 1] = Math.round(Math.min(1, c[1]) * 255);
    col[n * 4 + 2] = Math.round(Math.min(1, c[2]) * 255);
    col[n * 4 + 3] = Math.round(a * 255);
    n++;
  };
  for (const tr of list) {
    const { px, py, z, w, h, t } = tr;
    const dark = 0.85 + 0.3 * tr.v;
    const lit = mix(pal.treeLit, t, dark);
    const shade = mix(pal.treeShade, t, dark);
    const shadowC = mix(pal.treeShadow, t, 1);
    // Ombre portée sur la neige, du côté opposé au soleil.
    const dir = sunRight <= 0 ? 1 : -1;
    const sx = dir * w * 1.3;
    put(px - w * 0.3, py, z, shadowC, 0.4);
    put(px + w * 0.3, py, z, shadowC, 0.4);
    put(px + sx + w * 0.25, py + w * 0.28, z, shadowC, 0.4);
    put(px - w * 0.3, py, z, shadowC, 0.4);
    put(px + sx + w * 0.25, py + w * 0.28, z, shadowC, 0.4);
    put(px + sx - w * 0.2, py + w * 0.3, z, shadowC, 0.4);
    // Deux étages : moitié côté soleil claire, moitié à l'ombre sombre.
    const left = sunRight <= 0 ? lit : shade;
    const right = sunRight <= 0 ? shade : lit;
    for (const [b, hw, top] of [
      [py - h * 0.04, w * 0.5, py - h * 0.72],
      [py - h * 0.42, w * 0.36, py - h],
    ]) {
      put(px - hw, b, z, left, 1);
      put(px, b + hw * 0.12, z, left, 1);
      put(px, top, z, left, 1);
      put(px, b + hw * 0.12, z, right, 1);
      put(px + hw, b, z, right, 1);
      put(px, top, z, right, 1);
    }
  }
  return { pos, col, count: n };
}

/** Le moteur WebGL (un seul canevas, jeté après usage). */
class GlPainter {
  readonly canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext;
  private progPaint: WebGLProgram;
  private progDepth: WebGLProgram;
  private progTree: WebGLProgram;

  constructor(
    private W: number,
    private H: number,
  ) {
    this.canvas.width = W;
    this.canvas.height = H;
    const gl = this.canvas.getContext('webgl', { depth: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: false, alpha: true });
    if (!gl) throw new Error('Votre navigateur ne permet pas de peindre le panorama (WebGL indisponible).');
    const max = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, ...(gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array));
    if (W > max || H > max) throw new Error(`Image trop grande pour cet appareil (${max} pixels au plus) : choisissez une taille plus petite.`);
    this.gl = gl;
    this.progPaint = this.program(VS, FS_PAINT);
    this.progDepth = this.program(VS, FS_DEPTH);
    this.progTree = this.program(VS_TREE, FS_TREE);
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Peinture impossible : ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Peinture impossible : ${gl.getProgramInfoLog(p)}`);
    return p;
  }

  private drawMeshes(prog: WebGLProgram, meshes: (Mesh | undefined)[]): void {
    const gl = this.gl;
    gl.useProgram(prog);
    gl.uniform2f(gl.getUniformLocation(prog, 'u_size'), this.W, this.H);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    const aA = gl.getAttribLocation(prog, 'a_a');
    const aB = gl.getAttribLocation(prog, 'a_b');
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    for (const m of meshes) {
      if (!m) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      for (const band of m.bands) {
        const off = band.first * STRIDE * 4;
        for (const [loc, size, at] of [
          [aPos, 3, 0],
          [aA, 4, 3],
          [aB, 4, 7],
        ]) {
          if (loc < 0) continue;
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off + at * 4);
        }
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, band.idx, gl.DYNAMIC_DRAW);
        gl.drawElements(gl.TRIANGLES, band.idx.length, gl.UNSIGNED_SHORT, 0);
      }
    }
    for (const loc of [aPos, aA, aB]) if (loc >= 0) gl.disableVertexAttribArray(loc);
    gl.deleteBuffer(vbo);
    gl.deleteBuffer(ibo);
  }

  /**
   * Profondeur de chaque pixel (0 = tout près, 1 = au plus loin ; 2 = ciel), ligne 0 en haut.
   */
  depth(meshes: (Mesh | undefined)[]): Float32Array {
    const gl = this.gl;
    const { W, H } = this;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    this.drawMeshes(this.progDepth, meshes);
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteRenderbuffer(rb);
    gl.deleteTexture(tex);
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const row = (H - 1 - y) * W;
      for (let x = 0; x < W; x++) {
        const i = (row + x) * 4;
        out[y * W + x] = px[i + 3] === 0 ? 2 : px[i] / 255 + px[i + 1] / 65025 + px[i + 2] / 16581375;
      }
    }
    return out;
  }

  /** Le relief peint puis les sapins (image avec un fond transparent à la place du ciel). */
  paint(meshes: (Mesh | undefined)[], trees: Trees, haze: number, pal: Palette): HTMLCanvasElement {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progPaint);
    gl.uniform1f(gl.getUniformLocation(this.progPaint, 'u_haze'), haze);
    for (const [name, c] of [
      ['u_lit', pal.lit],
      ['u_mid', pal.mid],
      ['u_shade', pal.shade],
      ['u_deep', pal.deep],
      ['u_rockLit', pal.rockLit],
      ['u_rockShade', pal.rockShade],
      ['u_hazeCol', pal.haze],
    ] as const)
      gl.uniform3f(gl.getUniformLocation(this.progPaint, name), c[0], c[1], c[2]);
    this.drawMeshes(this.progPaint, meshes);
    if (trees.count) {
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const p = this.progTree;
      gl.useProgram(p);
      gl.uniform2f(gl.getUniformLocation(p, 'u_size'), this.W, this.H);
      const aPos = gl.getAttribLocation(p, 'a_pos');
      const aCol = gl.getAttribLocation(p, 'a_col');
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, trees.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      const cb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cb);
      gl.bufferData(gl.ARRAY_BUFFER, trees.col, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(aCol);
      gl.vertexAttribPointer(aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, trees.count);
      gl.disableVertexAttribArray(aPos);
      gl.disableVertexAttribArray(aCol);
      gl.deleteBuffer(vb);
      gl.deleteBuffer(cb);
    }
    return this.canvas;
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Ciel à l'aérographe : bleu profond en haut, pâle vers l'horizon, quelques nuées. */
function drawSky(ctx: CanvasRenderingContext2D, W: number, H: number, depth: Float32Array, pal: Palette): void {
  // Ligne des sommets (le plus haut pixel de relief).
  let top = H;
  for (let i = 0; i < depth.length; i += 7)
    if (depth[i] < 2) {
      top = Math.floor(i / W);
      break;
    }
  const horizon = Math.min(H, top + 0.18 * H);
  const g = ctx.createLinearGradient(0, 0, 0, horizon);
  g.addColorStop(0, hexOf(pal.sky[0]));
  g.addColorStop(0.5, hexOf(pal.sky[1]));
  g.addColorStop(1, hexOf(pal.sky[2]));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Nuées très douces près de l'horizon.
  const rand = rng(42);
  for (let i = 0; i < 6; i++) {
    const cx = rand() * W;
    const cy = top * (0.45 + 0.45 * rand());
    const rx = W * (0.12 + 0.14 * rand());
    const ry = rx * 0.16;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    cg.addColorStop(0, 'rgba(255,255,255,0.32)');
    cg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    ctx.restore();
  }
}

/** Crêtes et lignes de relief cernées d'un trait bleu sombre (là où un plan cache le suivant). */
function drawRidges(ctx: CanvasRenderingContext2D, W: number, H: number, depth: Float32Array, pal: Palette): void {
  const rc = pal.ridge.map((v) => Math.round(v * 255));
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const thick = Math.max(1, Math.round(W / 1800));
  const jump = 0.012;
  for (let y = thick; y < H; y++)
    for (let x = 0; x < W; x++) {
      const z = depth[y * W + x];
      if (z >= 2) continue;
      const above = depth[(y - thick) * W + x];
      const side = x >= thick ? depth[y * W + x - thick] : z;
      const side2 = x + thick < W ? depth[y * W + x + thick] : z;
      const gap = Math.max(above, side, side2) - z;
      if (gap < jump) continue;
      const a = above >= 2 ? 0.55 : Math.min(0.5, 0.2 + gap * 6);
      const i = (y * W + x) * 4;
      d[i] = rc[0];
      d[i + 1] = rc[1];
      d[i + 2] = rc[2];
      d[i + 3] = Math.round(a * 255);
    }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  cv.getContext('2d')!.putImageData(img, 0, 0);
  ctx.drawImage(cv, 0, 0);
}

/** Grain du papier, très léger. */
function drawPaper(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  const n = 256;
  const cv = document.createElement('canvas');
  cv.width = n;
  cv.height = n;
  const c2 = cv.getContext('2d')!;
  const img = c2.createImageData(n, n);
  const rand = rng(7);
  for (let i = 0; i < n * n; i++) {
    const v = 110 + rand() * 120;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  c2.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = ctx.createPattern(cv, 'repeat')!;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/** Pistes et remontées, cachées derrière les crêtes, avec leurs noms. */
function drawWays(
  ctx: CanvasRenderingContext2D,
  scene: PanoramaScene,
  S: PanoramaSettings,
  view: View,
  local: (X: number, Y: number) => [number, number],
  main: Grid,
  back: Grid | undefined,
  toPx: (x: number, y: number) => [number, number],
  zOf: (t: number) => number,
  depth: Float32Array,
  W: number,
  H: number,
  boxes: [number, number, number, number][],
): void {
  const heightAt = (X: number, Y: number) => {
    const v = sample(main, X, Y);
    return Number.isFinite(v) ? v : back ? sample(back, X, Y) : NaN;
  };
  const visible = (px: number, py: number, z: number) => {
    const x = Math.round(px);
    const y = Math.round(py);
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    const d = (z + 1) / 2;
    const here = depth[y * W + x];
    const below = y + 1 < H ? depth[(y + 1) * W + x] : here;
    return d <= Math.max(here, below) + 0.004;
  };
  type Pt = { x: number; y: number; on: boolean };
  /** Une ligne découpée tous les 6 m, posée sur le relief (ou tendue au-dessus, pour un câble). */
  const trace = (line: Position[], cable: boolean): Pt[] => {
    const pts: { X: number; Y: number }[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const X0 = mercX(line[i][0]);
      const Y0 = mercY(line[i][1]);
      const X1 = mercX(line[i + 1][0]);
      const Y1 = mercY(line[i + 1][1]);
      const [a, b] = local(X0, Y0);
      const [c, d] = local(X1, Y1);
      const n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b) / 6));
      for (let k = 0; k < n; k++) pts.push({ X: X0 + ((X1 - X0) * k) / n, Y: Y0 + ((Y1 - Y0) * k) / n });
    }
    const last = line[line.length - 1];
    pts.push({ X: mercX(last[0]), Y: mercY(last[1]) });
    const ground = pts.map((p) => displayHeight(view, heightAt(p.X, p.Y), depthOf(view, ...local(p.X, p.Y))));
    const h0 = ground[0];
    const h1 = ground[ground.length - 1];
    return pts.map((p, i) => {
      let hd = ground[i];
      if (!Number.isFinite(hd)) return { x: 0, y: 0, on: false };
      // Câble : tendu entre les deux gares, toujours au-dessus du sol.
      if (cable) hd = Math.max(h0 + ((h1 - h0) * i) / Math.max(1, pts.length - 1), hd + 10 * view.exaggeration) + 4;
      const [x, y] = local(p.X, p.Y);
      const q = projectDisplay(view, x, y, hd + 2);
      const [px, py] = toPx(q.x, q.y);
      return { x: px, y: py, on: visible(px, py, zOf(q.t)) };
    });
  };
  const runs = (pts: Pt[]): Pt[][] => {
    const out: Pt[][] = [];
    let cur: Pt[] = [];
    for (const p of pts) {
      if (p.on) cur.push(p);
      else if (cur.length) {
        out.push(cur);
        cur = [];
      }
    }
    if (cur.length) out.push(cur);
    return out.filter((r) => r.length > 1);
  };
  const stroke = (parts: Pt[][], color: string, width: number, halo: number) => {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [c, w] of [
      ['rgba(255,255,255,0.85)', width + halo],
      [color, width],
    ] as const) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.beginPath();
      for (const r of parts) {
        ctx.moveTo(r[0].x, r[0].y);
        for (const p of r.slice(1)) ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  };
  const pw = Math.max(2, W / 560);
  const lw = Math.max(1.3, W / 1300);
  const labels: { text: string; color: string; parts: Pt[][]; lift: boolean }[] = [];
  for (const piste of scene.pistes) {
    const color = PISTE_DIFFICULTIES[piste.kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#8a8a8a';
    const parts = piste.lines.filter((l) => l.length > 1).flatMap((l) => runs(trace(l, false)));
    stroke(parts, color, pw, pw * 0.9);
    if (piste.name) labels.push({ text: piste.name, color, parts, lift: false });
  }
  for (const lift of scene.lifts) {
    const parts: Pt[][] = [];
    const ends: Pt[] = [];
    for (const l of lift.lines) {
      if (l.length < 2) continue;
      const pts = trace([l[0], l[l.length - 1]], true);
      parts.push(...runs(pts));
      ends.push(pts[0], pts[pts.length - 1]);
    }
    stroke(parts, '#1b1b1f', lw, lw * 1.4);
    ctx.fillStyle = '#1b1b1f';
    const g = lw * 2.6;
    for (const e of ends) if (e.on) ctx.fillRect(e.x - g / 2, e.y - g / 2, g, g);
    if (lift.name) labels.push({ text: lift.name, color: '#1b1b1f', parts, lift: true });
  }
  if (!S.labels) return;
  // Noms : au milieu du plus long tronçon visible, sans chevauchement.
  const fs = Math.max(11, Math.round(W / 115));
  const length = (r: Pt[]) => r.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - r[i].x, p.y - r[i].y), 0);
  labels.sort((a, b) => Math.max(0, ...b.parts.map(length)) - Math.max(0, ...a.parts.map(length)));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const lab of labels) {
    const best = lab.parts.reduce<Pt[] | undefined>((b, r) => (!b || length(r) > length(b) ? r : b), undefined);
    if (!best || length(best) < fs * 2) continue;
    ctx.font = `${lab.lift ? 'italic 600' : '700'} ${fs}px Georgia, 'Times New Roman', serif`;
    const tw = ctx.measureText(lab.text).width;
    const mid = best[Math.floor(best.length / 2)];
    const x = Math.min(W - tw / 2 - 4, Math.max(tw / 2 + 4, mid.x));
    const y = mid.y - fs * 0.9;
    const box: [number, number, number, number] = [x - tw / 2 - 3, y - fs * 0.65, x + tw / 2 + 3, y + fs * 0.65];
    if (y < fs || boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    ctx.lineWidth = fs * 0.3;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeText(lab.text, x, y);
    ctx.fillStyle = lab.color;
    ctx.fillText(lab.text, x, y);
  }
}

/** Boîte [gauche, haut, droite, bas] en pixels. */
type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** Rectangle aux coins arrondis. */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Les repères écrits par-dessus, comme sur les plans des pistes :
 * - les sommets du fond, nommés en haut de l'image avec leur altitude, reliés par un trait ;
 * - les noms des secteurs, en grandes capitales ;
 * - les villages et la station dans un cartouche bleu, avec leur altitude.
 * Chaque nom peut avoir été déplacé à la main (`S.offsets`).
 */
function drawLandmarks(
  ctx: CanvasRenderingContext2D,
  scene: PanoramaScene,
  S: PanoramaSettings,
  pal: Palette,
  view: View,
  local: (X: number, Y: number) => [number, number],
  main: Grid,
  back: Grid | undefined,
  toPx: (x: number, y: number) => [number, number],
  zOf: (t: number) => number,
  depth: Float32Array,
  W: number,
  H: number,
  taken: Box[],
): Required<Pick<PanoramaFrame, 'labels' | 'peaks' | 'places'>> {
  const labels: PanoramaLabel[] = [];
  const peaksSeen: { name: string; ele: number }[] = [];
  const placesSeen: string[] = [];
  const ink = hexOf(pal.ridge.map((v) => v * 0.8) as [number, number, number]);
  /** Un point (longitude, latitude) sur l'image : position, altitude du relief, et s'il est visible. */
  const place = (lng: number, lat: number, slack = 0.006) => {
    const X = mercX(lng);
    const Y = mercY(lat);
    let h = sample(main, X, Y);
    let tol = slack;
    if (!Number.isFinite(h) && back) {
      h = sample(back, X, Y);
      tol = slack * 2;
    }
    if (!Number.isFinite(h)) return undefined;
    const [x, y] = local(X, Y);
    const p = projectDisplay(view, x, y, displayHeight(view, h, depthOf(view, x, y)));
    const [px, py] = toPx(p.x, p.y);
    const ix = Math.round(px);
    if (ix < 0 || ix >= W || py < 0 || py >= H) return { px, py, h, on: false };
    const d = (zOf(p.t) + 1) / 2;
    // Visible si rien n'est devant (on regarde juste sous le point, et un peu à côté).
    let on = false;
    for (const dy of [1, 3, 6]) {
      const iy = Math.min(H - 1, Math.round(py) + dy);
      if (depth[iy * W + ix] >= d - tol) on = true;
    }
    return { px, py, h, on };
  };
  const offset = (id: string): [number, number] => {
    const o = S.offsets[id];
    return o ? [o[0] * W, o[1] * W] : [0, 0];
  };
  const halo = (text: string, x: number, y: number, fill: string, width: number) => {
    ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  };
  const lm = scene.landmarks;

  // ---------- Sommets ----------
  if (lm?.peaks.length) {
    const fs = Math.max(10, Math.round(W / 92));
    const seen: { name: string; ele: number; px: number; py: number }[] = [];
    for (const pk of lm.peaks) {
      const at = place(pk.lng, pk.lat);
      if (!at?.on) continue;
      const ele = Math.round(pk.ele ?? at.h);
      if (seen.some((o) => o.name === pk.name)) continue;
      seen.push({ name: pk.name, ele, px: at.px, py: at.py });
    }
    seen.sort((a, b) => b.ele - a.ele);
    peaksSeen.push(...seen.map(({ name, ele }) => ({ name, ele })));
    if (S.peakLabels) {
      const hidden = new Set(S.hiddenPeaks);
      const chosen = seen.filter((p) => !hidden.has(p.name)).slice(0, S.peakCount);
      const placed: Box[] = [];
      const rowH = fs * 2.75;
      const top = fs * 0.7;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const pk of chosen) {
        const name = pk.name.toUpperCase();
        ctx.font = `700 ${fs}px 'Helvetica Neue', Arial, sans-serif`;
        const tw = Math.max(ctx.measureText(name).width, fs * 3.2) + fs * 0.6;
        const bh = fs * 2.35;
        const id = `peak:${pk.name}`;
        const [ox, oy] = offset(id);
        let box: Box | undefined;
        for (let r = 0; r < 4 && !box; r++)
          for (const shift of [0, -0.55, 0.55, -1.1, 1.1]) {
            const cx = Math.min(W - tw / 2 - 2, Math.max(tw / 2 + 2, pk.px + shift * tw));
            const y = top + r * rowH;
            const b: Box = [cx - tw / 2, y, cx + tw / 2, y + bh];
            if (b[3] > pk.py - fs * 0.8) break;
            if (placed.some((o) => overlaps(o, b))) continue;
            box = b;
            break;
          }
        // Sommet trop haut sur l'image : le nom va juste au-dessus.
        if (!box) {
          const y = Math.max(2, pk.py - bh - fs);
          const cx = Math.min(W - tw / 2 - 2, Math.max(tw / 2 + 2, pk.px));
          const b: Box = [cx - tw / 2, y, cx + tw / 2, y + bh];
          if (placed.some((o) => overlaps(o, b)) && !S.offsets[id]) continue;
          box = b;
        }
        box = [box[0] + ox, box[1] + oy, box[2] + ox, box[3] + oy];
        placed.push(box);
        const cx = (box[0] + box[2]) / 2;
        // Trait vertical du sommet jusqu'au nom.
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = Math.max(1, fs / 11);
        const y0 = pk.py - fs * 0.25;
        const below = box[1] > pk.py;
        const yb = below ? box[1] - fs * 0.15 : box[3] + fs * 0.15;
        ctx.beginPath();
        ctx.moveTo(pk.px, y0);
        if (!below) ctx.lineTo(pk.px, Math.min(y0, yb + fs * 0.6));
        ctx.lineTo(cx, yb);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(pk.px, pk.py - fs * 0.15, Math.max(1.5, fs / 6), 0, 2 * Math.PI);
        ctx.fill();
        ctx.font = `700 ${fs}px 'Helvetica Neue', Arial, sans-serif`;
        halo(name, cx, box[1], ink, fs * 0.32);
        ctx.font = `500 ${Math.round(fs * 0.9)}px 'Helvetica Neue', Arial, sans-serif`;
        halo(`${pk.ele.toLocaleString('fr-FR')} m`, cx, box[1] + fs * 1.15, ink, fs * 0.3);
        labels.push({ id, box });
      }
    }
  }

  // ---------- Secteurs ----------
  if (S.sectorLabels && scene.sectors?.length) {
    const fs = Math.max(13, Math.round(W / 52));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${fs}px 'Helvetica Neue', Arial, sans-serif`;
    const placed: Box[] = [];
    for (const sec of scene.sectors) {
      const at = place(sec.at[0], sec.at[1], 0.03);
      if (!at) continue;
      const id = `sector:${sec.name}`;
      const [ox, oy] = offset(id);
      const text = `SECTEUR ${sec.name.toUpperCase()}`;
      const tw = ctx.measureText(text).width;
      const x = Math.min(W - tw / 2 - 4, Math.max(tw / 2 + 4, at.px)) + ox;
      let y = at.py - fs * 1.6 + oy;
      // Deux secteurs proches sur l'image : le second monte un peu (sauf s'il a été placé à la main).
      const boxAt = (yy: number): Box => [x - tw / 2, yy - fs * 0.6, x + tw / 2, yy + fs * 0.6];
      for (let i = 0; i < 4 && !S.offsets[id] && placed.some((b) => overlaps(b, boxAt(y))); i++) y -= fs * 1.25;
      if (y < -fs || y > H + fs) continue;
      halo(text, x, y, ink, fs * 0.38);
      placed.push(boxAt(y));
      labels.push({ id, box: boxAt(y) });
    }
  }

  // ---------- Villages et station ----------
  if (S.placeLabels) {
    const fs = Math.max(11, Math.round(W / 88));
    const hidden = new Set(S.hiddenPlaces);
    const list = [
      ...(scene.resort ? [{ name: scene.resort.name, lng: scene.resort.at[0], lat: scene.resort.at[1], ele: undefined as number | undefined, rank: -1 }] : []),
      ...(lm?.places ?? []),
    ];
    const placed: Box[] = [];
    let count = 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pl of list) {
      if (count >= 8 || (pl.rank ?? 3) >= 3) continue;
      if (placesSeen.includes(pl.name)) continue;
      const at = place(pl.lng, pl.lat, 0.02);
      if (!at?.on) continue;
      placesSeen.push(pl.name);
      if (hidden.has(pl.name)) continue;
      const ele = Math.round((pl.ele ?? at.h) / 10) * 10;
      const text = `${pl.name.toUpperCase()} (${ele.toLocaleString('fr-FR')} M)`;
      ctx.font = `700 ${fs}px 'Helvetica Neue', Arial, sans-serif`;
      const tw = ctx.measureText(text).width + fs * 1.2;
      const bh = fs * 1.9;
      const id = `place:${pl.name}`;
      const [ox, oy] = offset(id);
      const cx = Math.min(W - tw / 2 - 3, Math.max(tw / 2 + 3, at.px)) + ox;
      // Au-dessus du village ; s'il y a déjà un nom (secteur, autre village), plus haut ou en dessous.
      const others = [...placed, ...labels.map((l) => l.box)];
      const tries = S.offsets[id] ? [at.py - fs * 2.2 - bh] : [at.py - fs * 2.2 - bh, at.py - fs * 3.4 - 2 * bh, at.py + fs * 1.6];
      const y0 = tries.find((t) => !others.some((o) => overlaps(o, [cx - tw / 2, t + oy, cx + tw / 2, t + oy + bh])));
      if (y0 === undefined) continue;
      const y = y0 + oy;
      const box: Box = [cx - tw / 2, y, cx + tw / 2, y + bh];
      placed.push(box);
      count++;
      // Petit trait et point jusqu'au village.
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, fs / 6);
      ctx.beginPath();
      ctx.moveTo(cx, box[1] > at.py ? box[1] : box[3]);
      ctx.lineTo(at.px, at.py);
      ctx.stroke();
      ctx.fillStyle = '#1d4f9c';
      ctx.beginPath();
      ctx.arc(at.px, at.py, Math.max(2, fs / 4), 0, 2 * Math.PI);
      ctx.fill();
      ctx.save();
      ctx.shadowColor = 'rgba(10, 30, 70, 0.35)';
      ctx.shadowBlur = fs * 0.4;
      ctx.shadowOffsetY = fs * 0.1;
      roundRect(ctx, box[0], box[1], tw, bh, fs * 0.35);
      ctx.fillStyle = '#1d4f9c';
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = Math.max(1, fs / 8);
      roundRect(ctx, box[0], box[1], tw, bh, fs * 0.35);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, cx, y + bh / 2 + fs * 0.05);
      labels.push({ id, box });
    }
  }
  taken.push(...labels.map((l) => l.box));
  return { labels, peaks: peaksSeen, places: placesSeen };
}
