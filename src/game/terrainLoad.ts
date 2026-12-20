/**
 * Le relief du jeu : altitudes et hauteur des arbres de l'IGN (LiDAR HD) sur la grille du domaine.
 * La grille est demandée par morceaux (gardés dans l'appareil : la partie suivante démarre vite).
 */
import { ELEVATION_LAYERS, fetchGrid, isNoData } from '../map/ignElevation';
import { fillHoles, terrariumGrid } from '../panorama/terrain';
import { worldBbox, type World } from './world';

/** Taille maximale d'un morceau (points de côté). */
const BLOCK = 500;

async function tiledGrid(w: World, layer: string, onBlock: () => void, signal?: AbortSignal): Promise<Float32Array> {
  const [W, , , N] = w.frame.toMercator(worldBbox(w));
  const m = w.cell / w.frame.k;
  const out = new Float32Array(w.cols * w.rows);
  const jobs: (() => Promise<void>)[] = [];
  for (let r0 = 0; r0 < w.rows; r0 += BLOCK)
    for (let c0 = 0; c0 < w.cols; c0 += BLOCK) {
      const nc = Math.min(BLOCK, w.cols - c0);
      const nr = Math.min(BLOCK, w.rows - r0);
      const bbox: [number, number, number, number] = [W + c0 * m, N - (r0 + nr) * m, W + (c0 + nc) * m, N - r0 * m];
      jobs.push(async () => {
        const g = await fetchGrid(layer, bbox, nc, signal, nr);
        for (let r = 0; r < nr; r++) out.set(g.subarray(r * nc, (r + 1) * nc), (r0 + r) * w.cols + c0);
        onBlock();
      });
    }
  // Trois morceaux à la fois : assez pour aller vite sans saturer le réseau du téléphone.
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) await jobs[next++]();
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

/** Nombre de morceaux d'une couche (pour la barre d'avancement). */
export const blockCount = (w: World) => Math.ceil(w.cols / BLOCK) * Math.ceil(w.rows / BLOCK);

/**
 * Remplit les altitudes (et si possible la hauteur des arbres) de la grille.
 * `say` reçoit des messages d'avancement.
 */
export async function loadWorldTerrain(w: World, say: (msg: string) => void, signal?: AbortSignal): Promise<void> {
  const total = blockCount(w);
  let done = 0;
  const tick = (what: string) => () => say(`${what} (${Math.min(100, Math.round((++done / total) * 100))} %)…`);
  say('Relief du domaine (IGN)…');
  const merc = w.frame.toMercator(worldBbox(w));
  const grid = { bbox: merc, cols: w.cols, rows: w.rows, h: w.h };
  try {
    w.h.set(await tiledGrid(w, ELEVATION_LAYERS.terrain, tick('Relief du domaine'), signal));
    if (w.h.some(isNoData)) {
      done = 0;
      const alt = await tiledGrid(w, ELEVATION_LAYERS.fallback, tick('Relief (compléments)'), signal).catch(() => undefined);
      if (alt) w.h.forEach((v, i) => isNoData(v) && (w.h[i] = alt[i]));
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    say('IGN indisponible : relief mondial, moins précis…');
    w.h.fill(NaN);
  }
  if (w.h.some(isNoData)) {
    try {
      const world = await terrariumGrid(merc, w.cols, w.rows, 13, signal);
      w.h.forEach((v, i) => isNoData(v) && !isNoData(world.h[i]) && (w.h[i] = world.h[i]));
    } catch {
      /* on bouche les trous ci-dessous */
    }
    fillHoles(grid);
  }
  done = 0;
  say('Forêts (hauteur des arbres, IGN)…');
  try {
    const canopy = await tiledGrid(w, ELEVATION_LAYERS.canopy, tick('Forêts'), signal);
    canopy.forEach((v, i) => isNoData(v) && (canopy[i] = 0));
    w.canopy = canopy;
  } catch (err) {
    if (signal?.aborted) throw err;
    w.canopy = undefined;
  }
}
