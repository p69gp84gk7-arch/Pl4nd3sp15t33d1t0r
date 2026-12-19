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

/** Relief mondial (tuiles Terrarium) rééchantillonné sur une grille régulière. */
export async function terrariumGrid(b: Bbox, cols: number, rows: number, z: number, signal?: AbortSignal): Promise<Grid> {
  const n = 2 ** z;
  const half = Math.PI * EARTH;
  const tile = (2 * half) / n;
  const x0 = Math.floor((b[0] + half) / tile);
  const x1 = Math.floor((b[2] + half) / tile);
  const y0 = Math.floor((half - b[3]) / tile);
  const y1 = Math.floor((half - b[1]) / tile);
  const tiles = new Map<string, { bbox: Bbox; data: Float32Array }>();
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
          tiles.set(`${x}/${y}`, { bbox: tileBounds3857(z, x, y), data });
        })(),
      );
  await Promise.all(jobs);
  const g: Grid = { bbox: b, cols, rows, h: new Float32Array(cols * rows).fill(NaN) };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [X, Y] = cellCenter(g, c, r);
      const tx = Math.floor((X + half) / tile);
      const ty = Math.floor((half - Y) / tile);
      const t = tiles.get(`${tx}/${ty}`);
      if (!t) continue;
      const side = Math.sqrt(t.data.length);
      const sub: Grid = { bbox: t.bbox, cols: side, rows: side, h: t.data };
      g.h[r * cols + c] = sample(sub, X, Y);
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
const BACK_MAX = 640;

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
      back = await terrariumGrid(bb, bc, br, 11, signal);
      fillHoles(back);
    } catch {
      back = undefined;
    }
  }
  return { main, canopy, back };
}

/**
 * Ombres portées : pour chaque case, 1 si le soleil est caché par le relief, sinon 0.
 * `hd` : altitudes (rehaussées) ; `cw`, `ch` : taille d'une case en mètres (est, nord) ;
 * `sun` : direction vers le soleil (est, nord, haut), de longueur quelconque.
 */
export function castShadows(hd: Float32Array, cols: number, rows: number, cw: number, chh: number, sun: [number, number, number]): Float32Array {
  const out = new Float32Array(cols * rows);
  const horiz = Math.hypot(sun[0], sun[1]);
  if (horiz < 1e-6 || sun[2] <= 0) return out;
  // Un pas d'une case dans la direction du soleil (en cases), et la montée du rayon par pas.
  const ex = sun[0] / horiz;
  const ny = sun[1] / horiz;
  const stepM = Math.min(cw, chh);
  const dc = (ex * stepM) / cw;
  const dr = (-ny * stepM) / chh;
  const rise = (sun[2] / horiz) * stepM;
  const maxSteps = Math.ceil(Math.hypot(cols, rows) * 1.5);
  let hmax = -Infinity;
  for (const v of hd) hmax = Math.max(hmax, v);
  const at = (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * cols + x0;
    const a = hd[i] + (hd[i + 1] - hd[i]) * fx;
    const b = hd[i + cols] + (hd[i + cols + 1] - hd[i + cols]) * fx;
    return a + (b - a) * fy;
  };
  const raw = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let z = hd[i] + 0.5;
      let x = c;
      let y = r;
      for (let s = 0; s < maxSteps; s++) {
        x += dc;
        y += dr;
        z += rise;
        if (z > hmax || x < 0 || y < 0 || x >= cols - 1 || y >= rows - 1) break;
        if (at(x, y) > z) {
          raw[i] = 1;
          break;
        }
      }
    }
  // Bords adoucis d'une case : l'ombre reste nette à l'échelle du plan, sans marches d'escalier.
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const rr = r + dy;
          const cc = c + dx;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          sum += raw[rr * cols + cc] * (dx || dy ? 1 : 2);
          n += dx || dy ? 1 : 2;
        }
      out[r * cols + c] = sum / n;
    }
  return out;
}
