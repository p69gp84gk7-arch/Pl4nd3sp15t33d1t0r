/**
 * Mémoire du relief : chaque grille d'altitudes IGN téléchargée est gardée dans l'appareil
 * (compressée), pour que le relief 3D, les arbres, la Perspective et le jeu s'affichent
 * tout de suite les fois suivantes, même sans bonne connexion.
 *
 * Les altitudes sont gardées au décimètre près (largement assez pour le dessin).
 */
import { gunzipSync, gzipSync } from 'fflate';
import { dbClear, dbCount, dbGet, dbPut } from '../db';

/** « Pas de donnée » tel que l'IGN l'écrit. */
const NO_DATA = -99999;
const OFFSET = 1000;
const STEP = 10; // 1/10 m
const EMPTY = 65535;
/** Au-delà, on repart de zéro (quelques centaines de Mo au plus). */
const MAX_GRIDS = 3000;

/** Grille → octets compressés (altitudes de -1000 m à +5553 m, au décimètre). */
export function packGrid(grid: Float32Array): Uint8Array {
  const q = new Uint16Array(grid.length);
  for (let i = 0; i < grid.length; i++) {
    const v = grid[i];
    const n = Math.round((v + OFFSET) * STEP);
    q[i] = Number.isFinite(v) && n >= 0 && n < EMPTY ? n : EMPTY;
  }
  return gzipSync(new Uint8Array(q.buffer), { level: 6 });
}

export function unpackGrid(bytes: Uint8Array, length: number): Float32Array | undefined {
  try {
    const raw = gunzipSync(bytes);
    if (raw.byteLength !== length * 2) return undefined;
    const q = new Uint16Array(raw.buffer, raw.byteOffset, length);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = q[i] === EMPTY ? NO_DATA : q[i] / STEP - OFFSET;
    return out;
  } catch {
    return undefined;
  }
}

interface Stored {
  at: number;
  data: Uint8Array;
}

let puts = 0;

/** La grille gardée sous `key`, sinon `load()` (et elle est gardée pour la prochaine fois). */
export async function cachedGrid(key: string, length: number, load: () => Promise<Float32Array>): Promise<Float32Array> {
  const hit = await dbGet<Stored>('relief', key);
  if (hit?.data) {
    const grid = unpackGrid(hit.data, length);
    if (grid) return grid;
  }
  const grid = await load();
  void keep(key, grid);
  return grid;
}

async function keep(key: string, grid: Float32Array): Promise<void> {
  if (++puts % 50 === 1 && (await dbCount('relief')) > MAX_GRIDS) await dbClear('relief');
  await dbPut('relief', key, { at: Date.now(), data: packGrid(grid) } satisfies Stored);
}
