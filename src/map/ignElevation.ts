/**
 * Altitudes mesurées par l'IGN (LiDAR HD), pour le relief 3D et les arbres.
 *
 * L'IGN fournit des grilles de nombres (format « BIL » : une altitude en mètres
 * par pixel). MapLibre, lui, attend des images où l'altitude est codée dans les
 * couleurs (format « Terrarium »). On fait la conversion à la volée.
 */
import maplibregl from 'maplibre-gl';
import { cachedGrid } from './reliefCache';

export const DEM_PROTOCOL = 'ign-dem';
const WMS = 'https://data.geopf.fr/wms-r';

/** Grilles disponibles : terrain nu (MNT), hauteur de la végétation (MNH), et relief de secours. */
export const ELEVATION_LAYERS = {
  terrain: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
  canopy: 'IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
  /** RGE ALTI (1 m), utilisé là où le LiDAR HD manque. */
  fallback: 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES',
} as const;

const EARTH = 6378137;
const HALF = Math.PI * EARTH;

/** Rectangle d'une tuile en coordonnées « Web Mercator » (mètres). */
export function tileBounds3857(z: number, x: number, y: number): [number, number, number, number] {
  const size = (2 * HALF) / 2 ** z;
  const minX = -HALF + x * size;
  const maxY = HALF - y * size;
  return [minX, maxY - size, minX + size, maxY];
}

/** Tuile qui contient un point (longitude, latitude). */
export function lngLatToTile(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n);
  return [x, y];
}

/** Valeur considérée comme « pas de donnée ». */
export const isNoData = (v: number): boolean => !Number.isFinite(v) || v < -500 || v > 9000;

export function wmsGridUrl(layer: string, bbox: [number, number, number, number], size: number, rows = size): string {
  return (
    `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=` +
    `&CRS=EPSG:3857&BBOX=${bbox.join(',')}&WIDTH=${size}&HEIGHT=${rows}` +
    '&FORMAT=image/x-bil;bits=32'
  );
}

/** Télécharge une grille d'altitudes (ou de hauteurs) de `size` × `rows` points (carrée par défaut). */
export async function fetchGrid(
  layer: string,
  bbox: [number, number, number, number],
  size: number,
  signal?: AbortSignal,
  rows = size,
): Promise<Float32Array> {
  const url = wmsGridUrl(layer, bbox, size, rows);
  // Déjà téléchargée une fois ? Elle est gardée dans l'appareil.
  return cachedGrid(url, size * rows, () => downloadGrid(url, size, rows, signal));
}

async function downloadGrid(url: string, size: number, rows: number, signal?: AbortSignal): Promise<Float32Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Altitudes IGN indisponibles (${res.status})`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength !== size * rows * 4) throw new Error('Réponse IGN inattendue');
  // Les nombres arrivent en « petit-boutiste » : on les lit explicitement ainsi.
  const view = new DataView(buf);
  const out = new Float32Array(size * rows);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Remplit les trous d'une grille avec une autre (même taille). Renvoie le nombre de trous restants. */
export function fillNoData(grid: Float32Array, other: Float32Array): number {
  let left = 0;
  for (let i = 0; i < grid.length; i++) {
    if (isNoData(grid[i])) {
      grid[i] = other[i];
      if (isNoData(grid[i])) {
        grid[i] = 0;
        left++;
      }
    }
  }
  return left;
}

/** Code des altitudes en pixels « Terrarium » : altitude + 32768 = R×256 + G + B/256. */
export function encodeTerrarium(grid: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(grid.length * 4);
  for (let i = 0; i < grid.length; i++) {
    const v = Math.min(Math.max(grid[i] + 32768, 0), 65535.99);
    const whole = Math.floor(v);
    px[i * 4] = whole >> 8;
    px[i * 4 + 1] = whole & 255;
    px[i * 4 + 2] = Math.floor((v - whole) * 256);
    px[i * 4 + 3] = 255;
  }
  return px;
}

export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

const DEM_SIZE = 256;

async function demTile(z: number, x: number, y: number, signal: AbortSignal): Promise<ArrayBuffer> {
  const bbox = tileBounds3857(z, x, y);
  const grid = await fetchGrid(ELEVATION_LAYERS.terrain, bbox, DEM_SIZE, signal);
  if (grid.some(isNoData)) {
    try {
      fillNoData(grid, await fetchGrid(ELEVATION_LAYERS.fallback, bbox, DEM_SIZE, signal));
    } catch {
      fillNoData(grid, new Float32Array(grid.length));
    }
  }
  const canvas = new OffscreenCanvas(DEM_SIZE, DEM_SIZE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponible');
  ctx.putImageData(new ImageData(encodeTerrarium(grid), DEM_SIZE, DEM_SIZE), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return blob.arrayBuffer();
}

/** Enregistre le protocole `ign-dem://{z}/{x}/{y}` (relief en format Terrarium). */
/** Tuiles de relief déjà fabriquées (le relief 3D et l'ombrage utilisent les mêmes). */
const demCache = new Map<string, Promise<ArrayBuffer>>();
const DEM_CACHE_SIZE = 400;

export function registerDemProtocol(): void {
  maplibregl.addProtocol(DEM_PROTOCOL, async (params) => {
    const m = /^ign-dem:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`Adresse de relief invalide : ${params.url}`);
    const key = `${m[1]}/${m[2]}/${m[3]}`;
    let tile = demCache.get(key);
    if (!tile) {
      // Pas d'annulation ici : la tuile peut servir à l'autre calque qui l'attend aussi.
      tile = demTile(+m[1], +m[2], +m[3], new AbortController().signal);
      demCache.set(key, tile);
      tile.catch(() => demCache.delete(key));
      if (demCache.size > DEM_CACHE_SIZE) demCache.delete(demCache.keys().next().value as string);
    }
    // MapLibre peut « transférer » les données à un autre fil : on lui donne une copie.
    return { data: (await tile).slice(0) };
  });
}

export const DEM_TILES = [`${DEM_PROTOCOL}://{z}/{x}/{y}`];

const EARTH_R = 6378137;
const toMerc = (lng: number, lat: number): [number, number] => [
  (lng * Math.PI * EARTH_R) / 180,
  EARTH_R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];

/** Lecture des altitudes dans une grille : (longitude, latitude) → mètres. */
export type GroundSampler = (lng: number, lat: number) => number;

/**
 * Lit une altitude dans une grille carrée (interpolation entre les 4 pixels voisins).
 * `bbox` est en mètres Web Mercator (EPSG:3857), comme pour `fetchGrid`.
 */
export function samplerFromGrid(grid: Float32Array, size: number, bbox: [number, number, number, number]): GroundSampler {
  const [x0, y0, x1, y1] = bbox;
  return (lng, lat) => {
    const [mx, my] = toMerc(lng, lat);
    // Centre des pixels : le pixel (0, 0) couvre le coin nord-ouest.
    const fx = Math.min(Math.max(((mx - x0) / (x1 - x0)) * size - 0.5, 0), size - 1);
    const fy = Math.min(Math.max(((y1 - my) / (y1 - y0)) * size - 0.5, 0), size - 1);
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fy);
    const c1 = Math.min(c0 + 1, size - 1);
    const r1 = Math.min(r0 + 1, size - 1);
    const tx = fx - c0;
    const ty = fy - r0;
    const v = (r: number, c: number) => grid[r * size + c];
    return (v(r0, c0) * (1 - tx) + v(r0, c1) * tx) * (1 - ty) + (v(r1, c0) * (1 - tx) + v(r1, c1) * tx) * ty;
  };
}

/**
 * Télécharge les altitudes du sol (LiDAR HD, sinon RGE ALTI) autour d'une zone
 * donnée en longitude / latitude, avec une marge, à environ `metersPerPx` mètres par pixel.
 */
export async function fetchGroundSampler(
  [w, s, e, n]: [number, number, number, number],
  metersPerPx = 3,
  margin = 40,
): Promise<GroundSampler> {
  const [ax, ay] = toMerc(w, s);
  const [bx, by] = toMerc(e, n);
  // Les mètres Mercator sont « gonflés » loin de l'équateur : on corrige la résolution.
  const stretch = 1 / Math.cos((((s + n) / 2) * Math.PI) / 180);
  const pad = margin * stretch;
  const side = Math.max(bx - ax, by - ay) + 2 * pad;
  const cx = (ax + bx) / 2;
  const cy = (ay + by) / 2;
  const bbox: [number, number, number, number] = [cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2];
  const size = Math.min(512, Math.max(32, Math.ceil(side / (metersPerPx * stretch))));
  const grid = await fetchGrid(ELEVATION_LAYERS.terrain, bbox, size);
  if (grid.some(isNoData)) {
    try {
      fillNoData(grid, await fetchGrid(ELEVATION_LAYERS.fallback, bbox, size));
    } catch {
      fillNoData(grid, new Float32Array(grid.length));
    }
  }
  return samplerFromGrid(grid, size, bbox);
}
