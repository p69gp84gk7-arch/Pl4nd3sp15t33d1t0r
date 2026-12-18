/**
 * Classes du LiDAR HD de l'IGN : pour chaque point du terrain, l'IGN indique
 * s'il s'agit du sol, de végétation, d'un bâtiment, d'eau…
 *
 * L'IGN publie ces classes sous forme d'images colorées (vert = végétation,
 * rouge = bâtiment, brun = sol). On relit ces couleurs pour savoir où sont
 * vraiment les arbres : un « sommet » de hauteur posé sur un toit n'est pas un arbre.
 */
import { ignWmtsUrl } from './lidar';

export const CLASS_UNKNOWN = 0;
export const CLASS_GROUND = 1;
export const CLASS_VEGETATION = 2;
export const CLASS_BUILDING = 3;
export const CLASS_WATER = 4;

/** Devine la classe LiDAR d'après la couleur d'un pixel de la carte des classes. */
export function classOfColor(r: number, g: number, b: number, a = 255): number {
  if (a < 128) return CLASS_UNKNOWN;
  if (r < 12 && g < 12 && b < 12) return CLASS_UNKNOWN;
  if (r > 50 && r > g * 1.6 && r > b * 1.4) return CLASS_BUILDING;
  if (g > r * 1.15 && g >= b) return CLASS_VEGETATION;
  if (b > r * 1.1 && b > g) return CLASS_WATER;
  return CLASS_GROUND;
}

async function loadTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<ImageBitmap | null> {
  try {
    const res = await fetch(ignWmtsUrl('IGNF_LIDAR-HD_CLASS', 'cartes-classes-p', z, x, y), { signal });
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob());
  } catch {
    return null;
  }
}

/**
 * Carte des classes (une valeur par pixel) pour une tuile de zoom `z`,
 * à la résolution de `size` pixels (assemblée à partir des tuiles du zoom z + 1).
 * Renvoie null si l'IGN n'a pas de données sur cette zone.
 */
export async function fetchClassGrid(z: number, x: number, y: number, size: number): Promise<Uint8Array | null> {
  const bitmaps = await Promise.all(
    [0, 1].flatMap((dy) => [0, 1].map((dx) => loadTile(z + 1, 2 * x + dx, 2 * y + dy))),
  );
  if (bitmaps.every((b) => b === null)) return null;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  const half = size / 2;
  bitmaps.forEach((b, k) => {
    if (b) ctx.drawImage(b, (k % 2) * half, Math.floor(k / 2) * half, half, half);
  });
  const px = ctx.getImageData(0, 0, size, size).data;
  const out = new Uint8Array(size * size);
  for (let i = 0; i < out.length; i++) out[i] = classOfColor(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]);
  return out;
}

/**
 * Vrai si le voisinage d'un pixel ressemble à de la végétation
 * (ou si l'on ne sait pas : pas de données de classes à cet endroit).
 */
export function looksLikeVegetation(grid: Uint8Array, size: number, col: number, row: number, radius = 2): boolean {
  let veg = 0;
  let building = 0;
  let known = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    const y = row + dy;
    if (y < 0 || y >= size) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const x = col + dx;
      if (x < 0 || x >= size) continue;
      const c = grid[y * size + x];
      if (c === CLASS_UNKNOWN) continue;
      known++;
      if (c === CLASS_VEGETATION) veg++;
      else if (c === CLASS_BUILDING) building++;
    }
  }
  if (known === 0) return true;
  return veg >= 3 && veg > building;
}
