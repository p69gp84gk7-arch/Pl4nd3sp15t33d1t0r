/**
 * Altitudes mesurées par l'IGN (LiDAR HD), pour le relief 3D et les arbres.
 *
 * L'IGN fournit des grilles de nombres (format « BIL » : une altitude en mètres
 * par pixel). MapLibre, lui, attend des images où l'altitude est codée dans les
 * couleurs (format « Terrarium »). On fait la conversion à la volée.
 */
import maplibregl from 'maplibre-gl';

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

export function wmsGridUrl(layer: string, bbox: [number, number, number, number], size: number): string {
  return (
    `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=` +
    `&CRS=EPSG:3857&BBOX=${bbox.join(',')}&WIDTH=${size}&HEIGHT=${size}` +
    '&FORMAT=image/x-bil;bits=32'
  );
}

/** Télécharge une grille d'altitudes (ou de hauteurs) de `size` × `size` points. */
export async function fetchGrid(
  layer: string,
  bbox: [number, number, number, number],
  size: number,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const res = await fetch(wmsGridUrl(layer, bbox, size), { signal });
  if (!res.ok) throw new Error(`Altitudes IGN indisponibles (${res.status})`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength !== size * size * 4) throw new Error('Réponse IGN inattendue');
  // Les nombres arrivent en « petit-boutiste » : on les lit explicitement ainsi.
  const view = new DataView(buf);
  const out = new Float32Array(size * size);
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
export function registerDemProtocol(): void {
  maplibregl.addProtocol(DEM_PROTOCOL, async (params, abort) => {
    const m = /^ign-dem:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`Adresse de relief invalide : ${params.url}`);
    return { data: await demTile(+m[1], +m[2], +m[3], abort.signal) };
  });
}

export const DEM_TILES = [`${DEM_PROTOCOL}://{z}/{x}/{y}`];
