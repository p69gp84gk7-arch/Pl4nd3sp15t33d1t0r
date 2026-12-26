/**
 * Le relief du panorama : des grilles d'altitudes régulières (en mètres Web Mercator).
 *
 * - la zone peinte : altitudes LiDAR de l'IGN (fines), et hauteur des arbres (pour la forêt) ;
 * - les montagnes autour (au fond et sur les côtés, Espagne comprise) : relief mondial
 *   plus grossier (tuiles « Terrarium »), suffisant pour des lointains.
 *
 * On calcule aussi, sur une grille, les ombres portées par le soleil.
 */
import { decodeTerrarium, ELEVATION_LAYERS, fetchGrid, isNoData, tileBounds3857 } from '../map/ignElevation';

const EARTH = 6378137;
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

export type Bbox = [number, number, number, number];

/** Grille d'altitudes : la ligne 0 est au nord, la colonne 0 à l'ouest. */
export interface Grid {
  /** Emprise en mètres Web Mercator (ouest, sud, est, nord). */
  bbox: Bbox;
  cols: number;
  rows: number;
  h: Float32Array;
}

export const mercX = (lng: number) => (EARTH * lng * Math.PI) / 180;
export const mercY = (lat: number) => EARTH * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export const lngOf = (x: number) => (x / EARTH) * (180 / Math.PI);
export const latOf = (y: number) => (2 * Math.atan(Math.exp(y / EARTH)) - Math.PI / 2) * (180 / Math.PI);

/** Emprise en mètres Web Mercator → longitudes, latitudes. */
export function toLngLatBbox(b: Bbox): Bbox {
  return [lngOf(b[0]), latOf(b[1]), lngOf(b[2]), latOf(b[3])];
}

/**
 * Emprise des montagnes autour d'une zone (mètres Web Mercator) : trois fois sa taille
 * de chaque côté, et au moins 30 km (en Mercator) de rayon pour voir les grands sommets du fond.
 */
export function surroundingsBox(area: Bbox): Bbox {
  const areaM = toMercBbox(area);
  const zone = grow(areaM, 0.45);
  const size = Math.max(areaM[2] - areaM[0], areaM[3] - areaM[1]);
  const cx = (zone[0] + zone[2]) / 2;
  const cy = (zone[1] + zone[3]) / 2;
  const half = Math.max(size * 3, 30000);
  return [cx - half, cy - half, cx + half, cy + half];
}

/** Emprise (longitudes, latitudes) → mètres Web Mercator. */
export function toMercBbox(b: Bbox): Bbox {
  return [mercX(b[0]), mercY(b[1]), mercX(b[2]), mercY(b[3])];
}

/** Agrandit une emprise de `k` fois sa taille de chaque côté. */
export function grow(b: Bbox, k: number): Bbox {
  const dx = (b[2] - b[0]) * k;
  const dy = (b[3] - b[1]) * k;
  return [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
}

/** Position (colonne, ligne) fractionnaire d'un point de la grille. */
function cell(g: Grid, X: number, Y: number): [number, number] {
  const c = ((X - g.bbox[0]) / (g.bbox[2] - g.bbox[0])) * g.cols - 0.5;
  const r = ((g.bbox[3] - Y) / (g.bbox[3] - g.bbox[1])) * g.rows - 0.5;
  return [c, r];
}

/** Valeur de la grille en un point (interpolée), NaN en dehors. */
export function sample(g: Grid, X: number, Y: number): number {
  const [c, r] = cell(g, X, Y);
  if (c < -0.5 || r < -0.5 || c > g.cols - 0.5 || r > g.rows - 0.5) return NaN;
  const c0 = Math.max(0, Math.min(g.cols - 2, Math.floor(c)));
  const r0 = Math.max(0, Math.min(g.rows - 2, Math.floor(r)));
  const fx = Math.max(0, Math.min(1, c - c0));
  const fy = Math.max(0, Math.min(1, r - r0));
  const i = r0 * g.cols + c0;
  const a = g.h[i] + (g.h[i + 1] - g.h[i]) * fx;
  const b = g.h[i + g.cols] + (g.h[i + g.cols + 1] - g.h[i + g.cols]) * fx;
  return a + (b - a) * fy;
}

/** Centre (en mètres Web Mercator) d'une case de la grille. */
export function cellCenter(g: Grid, c: number, r: number): [number, number] {
  return [g.bbox[0] + ((c + 0.5) / g.cols) * (g.bbox[2] - g.bbox[0]), g.bbox[3] - ((r + 0.5) / g.rows) * (g.bbox[3] - g.bbox[1])];
}

/** Bouche les trous d'une grille avec la valeur voisine connue (lignes puis colonnes). */
export function fillHoles(g: Grid): void {
  const { cols, rows, h } = g;
  const ok = (v: number) => !isNoData(v);
  if (!h.some(ok)) {
    h.fill(0);
    return;
  }
  for (let pass = 0; pass < 2 && h.some((v) => !ok(v)); pass++) {
    for (let r = 0; r < rows; r++) {
      let last = NaN;
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (ok(h[i])) last = h[i];
        else if (ok(last)) h[i] = last;
      }
      last = NaN;
      for (let c = cols - 1; c >= 0; c--) {
        const i = r * cols + c;
        if (ok(h[i])) last = h[i];
        else if (ok(last)) h[i] = last;
      }
    }
    for (let c = 0; c < cols; c++) {
      let last = NaN;
      for (let r = 0; r < rows; r++) {
        const i = r * cols + c;
        if (ok(h[i])) last = h[i];
        else if (ok(last)) h[i] = last;
      }
      last = NaN;
      for (let r = rows - 1; r >= 0; r--) {
        const i = r * cols + c;
        if (ok(h[i])) last = h[i];
        else if (ok(last)) h[i] = last;
      }
    }
  }
}

/** Nombre de colonnes et de lignes pour une emprise, avec `max` points au plus sur le grand côté. */
export function gridSize(b: Bbox, max: number): [number, number] {
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const k = max / Math.max(w, h);
  return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))];
}

/** Lit le relief mondial (tuiles Terrarium) d'une emprise, au niveau de détail `z`. */
async function terrariumSampler(b: Bbox, z: number, signal?: AbortSignal): Promise<(X: number, Y: number) => number> {
  const half = Math.PI * EARTH;
  const tile = (2 * half) / 2 ** z;
  const x0 = Math.floor((b[0] + half) / tile);
  const x1 = Math.floor((b[2] + half) / tile);
  const y0 = Math.floor((half - b[3]) / tile);
  const y1 = Math.floor((half - b[1]) / tile);
  const tiles = new Map<string, Grid>();
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(
        (async () => {
          const res = await fetch(`${TERRARIUM}/${z}/${x}/${y}.png`, { signal });
          if (!res.ok) return;
          const bmp = await createImageBitmap(await res.blob());
          const cv = document.createElement('canvas');
          cv.width = bmp.width;
          cv.height = bmp.height;
          const ctx = cv.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(bmp, 0, 0);
          const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
          const data = new Float32Array(bmp.width * bmp.height);
          for (let i = 0; i < data.length; i++) data[i] = decodeTerrarium(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
          tiles.set(`${x}/${y}`, { bbox: tileBounds3857(z, x, y), cols: bmp.width, rows: bmp.height, h: data });
        })(),
      );
  await Promise.all(jobs);
  return (X, Y) => {
    const t = tiles.get(`${Math.floor((X + half) / tile)}/${Math.floor((half - Y) / tile)}`);
    return t ? sample(t, X, Y) : NaN;
  };
}

/** Relief mondial rééchantillonné sur une grille régulière ; `inner` : une emprise lue plus finement. */
export async function terrariumGrid(b: Bbox, cols: number, rows: number, z: number, signal?: AbortSignal, inner?: Bbox): Promise<Grid> {
  const [far, near] = await Promise.all([
    terrariumSampler(b, z, signal),
    inner ? terrariumSampler(inner, z + 1, signal).catch(() => undefined) : undefined,
  ]);
  const g: Grid = { bbox: b, cols, rows, h: new Float32Array(cols * rows).fill(NaN) };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [X, Y] = cellCenter(g, c, r);
      let v = NaN;
      if (near && inner && X > inner[0] && X < inner[2] && Y > inner[1] && Y < inner[3]) {
        v = near(X, Y);
        // Raccord en douceur au bord de la partie fine (sur 1,5 km).
        const edge = Math.min(X - inner[0], inner[2] - X, Y - inner[1], inner[3] - Y) / 1500;
        if (edge < 1) v = v * edge + far(X, Y) * (1 - edge);
      }
      g.h[r * cols + c] = Number.isFinite(v) ? v : far(X, Y);
    }
  return g;
}

/** Grille IGN (LiDAR HD, complété par le RGE ALTI). */
async function ignGrid(layer: string, b: Bbox, cols: number, rows: number, signal?: AbortSignal): Promise<Grid> {
  return { bbox: b, cols, rows, h: await fetchGrid(layer, b, cols, signal, rows) };
}

export interface PanoramaTerrain {
  /** La zone peinte (et une marge autour). */
  main: Grid;
  /** Hauteur des arbres sur la même grille (absente si l'IGN ne répond pas). */
  canopy?: Grid;
  /** Les montagnes autour (plus grossier). */
  back?: Grid;
}

/** Points sur le grand côté de la grille principale et de celle des montagnes autour. */
const MAIN_MAX = 900;
const BACK_MAX = 900;

/**
 * Télécharge le relief d'une zone (emprise en longitudes, latitudes).
 * `say` reçoit des messages d'avancement à afficher.
 */
export async function loadTerrain(area: Bbox, surroundings: boolean, say: (msg: string) => void, signal?: AbortSignal): Promise<PanoramaTerrain> {
  // Une large marge autour de la zone : le bord du relief fin reste hors du cadre.
  const areaM = toMercBbox(area);
  const zone = grow(areaM, 0.45);
  const [cols, rows] = gridSize(zone, MAIN_MAX);
  say('Relief de la zone (IGN)…');
  let main: Grid;
  try {
    main = await ignGrid(ELEVATION_LAYERS.terrain, zone, cols, rows, signal);
    if (main.h.some(isNoData)) {
      try {
        const alt = await ignGrid(ELEVATION_LAYERS.fallback, zone, cols, rows, signal);
        main.h.forEach((v, i) => isNoData(v) && (main.h[i] = alt.h[i]));
      } catch {
        /* on comble plus bas */
      }
    }
  } catch {
    say('IGN indisponible : relief mondial…');
    main = await terrariumGrid(zone, cols, rows, 13, signal);
  }
  if (main.h.some(isNoData)) {
    try {
      const world = await terrariumGrid(zone, cols, rows, 13, signal);
      main.h.forEach((v, i) => isNoData(v) && !isNoData(world.h[i]) && (main.h[i] = world.h[i]));
    } catch {
      /* rien */
    }
    fillHoles(main);
  }
  let canopy: Grid | undefined;
  say('Forêts (hauteur des arbres, IGN)…');
  try {
    canopy = await ignGrid(ELEVATION_LAYERS.canopy, zone, cols, rows, signal);
    canopy.h.forEach((v, i) => isNoData(v) && (canopy!.h[i] = 0));
  } catch {
    canopy = undefined;
  }
  let back: Grid | undefined;
  if (surroundings) {
    say('Montagnes autour…');
    const bb = surroundingsBox(area);
    const [bc, br] = gridSize(bb, BACK_MAX);
    try {
      // Plus fin à moins de 16 km : ce sont les versants que l'on voit derrière les pistes.
      const [mx, my] = [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2];
      back = await terrariumGrid(bb, bc, br, 11, signal, [mx - 16000, my - 16000, mx + 16000, my + 16000]);
      fillHoles(back);
    } catch {
      back = undefined;
    }
  }
  return { main, canopy, back };
}

/**
 * Ombres portées : 1 là où le relief cache le soleil, 0 au soleil, entre les deux au bord.
 * `hd` : altitudes (rehaussées) ; `cw`, `ch` : taille d'une case en mètres (est, nord) ;
 * `sun` : direction vers le soleil (est, nord, haut), de longueur quelconque.
 *
 * On balaie la grille en s'éloignant du soleil : chaque case reçoit de sa voisine côté soleil
 * la hauteur de l'ombre, qui baisse avec la distance. Un seul passage, quelle que soit la
 * longueur des ombres : c'est ce qui permet de tourner la vue du doigt.
 */
export function castShadows(hd: Float32Array, cols: number, rows: number, cw: number, chh: number, sun: [number, number, number]): Float32Array {
  const n = cols * rows;
  const out = new Float32Array(n);
  const horiz = Math.hypot(sun[0], sun[1]);
  if (horiz < 1e-6 || sun[2] <= 0) return out;
  // Vers le soleil, en cases par mètre (les lignes descendent vers le sud).
  const dc = sun[0] / horiz / cw;
  const dr = -sun[1] / horiz / chh;
  const byCol = Math.abs(dc) >= Math.abs(dr);
  const lead = byCol ? dc : dr;
  const dir = lead > 0 ? 1 : -1;
  // Un pas d'une case sur l'axe principal : décalage sur l'autre axe, et baisse de l'ombre.
  const slide = (byCol ? dr : dc) / Math.abs(lead);
  const drop = sun[2] / horiz / Math.abs(lead);
  const [N, M] = byCol ? [cols, rows] : [rows, cols];
  const [sa, sb] = byCol ? [1, cols] : [cols, 1];
  const soft = Math.max(1, Math.min(cw, chh) * 0.35);
  const NONE = -1e9;
  // Hauteur jusqu'où l'ombre monte (relief compris), colonne après colonne.
  let prev = new Float32Array(M).fill(NONE);
  let next = new Float32Array(M);
  const k0 = Math.floor(slide);
  const f = slide - k0;
  for (let a = dir > 0 ? N - 1 : 0; a >= 0 && a < N; a -= dir) {
    for (let b = 0; b < M; b++) {
      const j = b + k0;
      const p = j >= 0 && j < M ? prev[j] : NONE;
      const q = f > 0 ? (j + 1 >= 0 && j + 1 < M ? prev[j + 1] : NONE) : p;
      const top = p + (q - p) * f - drop;
      const i = a * sa + b * sb;
      const h = hd[i];
      if (top > h) {
        out[i] = Math.min(1, (top - h) / soft);
        next[b] = top;
      } else next[b] = h;
    }
    [prev, next] = [next, prev];
  }
  return out;
}
