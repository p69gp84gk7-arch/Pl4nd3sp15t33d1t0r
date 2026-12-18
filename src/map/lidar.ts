/**
 * Relief et arbres issus du LiDAR HD de l'IGN (données publiques).
 *
 * L'IGN fournit des images d'ombrage grises et opaques. Pour pouvoir les poser
 * sur n'importe quel fond (neutre, plan, photo, futurs thèmes), on les transforme
 * à la volée : les zones plus sombres que le gris « plat » deviennent des ombres
 * noires transparentes, les zones plus claires des reflets blancs transparents,
 * et le terrain plat devient invisible.
 */
import maplibregl from 'maplibre-gl';

export const LIDAR_PROTOCOL = 'ign-lidar';

/** Couches WMTS de l'IGN utilisées. */
export const LIDAR_LAYERS = {
  /** Ombrage du sol nu (MNT : modèle numérique de terrain). */
  relief: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW',
  /** Ombrage de la hauteur de végétation (MNH) : on voit chaque arbre. */
  trees: 'IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW',
} as const;
export type LidarLayer = keyof typeof LIDAR_LAYERS;

/** Gris produit par l'IGN pour une surface plate (mesuré sur leurs tuiles). */
export const FLAT_GREY = 181;

export const LIDAR_ATTRIBUTION = '<a href="https://geoservices.ign.fr/lidarhd" target="_blank">LiDAR HD © IGN</a>';

type TileCoord = number | string;

export function ignWmtsUrl(layer: string, style: string, z: TileCoord, x: TileCoord, y: TileCoord): string {
  return (
    'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
    `&LAYER=${layer}&STYLE=${style}&TILEMATRIXSET=PM_0_18&FORMAT=image/png` +
    `&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`
  );
}

/** Couleur d'ombre par défaut (presque noir). */
export const DEFAULT_SHADE_RGB: [number, number, number] = [20, 20, 20];

/** « 2b4a8b » ou « #2b4a8b » → [43, 74, 139] ; null si la couleur est invalide. */
export function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Transforme des pixels RGBA gris en ombres et reflets transparents (sur place).
 * @param shadow  force des ombres (0 à 1)
 * @param light   force des reflets (0 à 1)
 * @param shadeRgb couleur des ombres (bleu pour un plan « dessiné », gris…)
 */
export function greyToShade(
  px: Uint8ClampedArray,
  shadow = 0.9,
  light = 0.55,
  shadeRgb: [number, number, number] = DEFAULT_SHADE_RGB,
): void {
  for (let i = 0; i < px.length; i += 4) {
    const g = px[i];
    if (px[i + 3] === 0) continue;
    if (g < FLAT_GREY) {
      [px[i], px[i + 1], px[i + 2]] = shadeRgb;
      px[i + 3] = Math.round(((FLAT_GREY - g) / FLAT_GREY) * 255 * shadow);
    } else {
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.round(((g - FLAT_GREY) / (255 - FLAT_GREY)) * 255 * light);
    }
  }
}

async function shadeTile(url: string, signal: AbortSignal, shadeRgb?: [number, number, number]): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Tuile LiDAR indisponible (${res.status})`);
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponible');
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  greyToShade(img.data, 0.9, 0.55, shadeRgb);
  ctx.putImageData(img, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return blob.arrayBuffer();
}

/**
 * Enregistre le protocole `ign-lidar://<relief|trees>/{z}/{x}/{y}?c=<couleur>` auprès de MapLibre.
 */
export function registerLidarProtocol(): void {
  maplibregl.addProtocol(LIDAR_PROTOCOL, async (params, abort) => {
    const m = /^ign-lidar:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)(?:\?c=([0-9a-fA-F]{6}))?/.exec(params.url);
    if (!m || !(m[1] in LIDAR_LAYERS)) throw new Error(`Adresse LiDAR invalide : ${params.url}`);
    const [, kind, z, x, y, color] = m;
    const url = ignWmtsUrl(LIDAR_LAYERS[kind as LidarLayer], 'normal', z, x, y);
    return { data: await shadeTile(url, abort.signal, color ? (parseHex(color) ?? undefined) : undefined) };
  });
}

/** Adresse de tuiles à donner à une source MapLibre (avec, au besoin, la couleur des ombres). */
export const lidarTiles = (kind: LidarLayer, shadeColor?: string): string[] => {
  const c = shadeColor ? parseHex(shadeColor) : null;
  const suffix = c ? `?c=${shadeColor!.replace('#', '').toLowerCase()}` : '';
  return [`${LIDAR_PROTOCOL}://${kind}/{z}/{x}/{y}${suffix}`];
};

/** Carte des classes LiDAR (sol, végétation, bâtiments…), utilisée telle quelle. */
export const LIDAR_CLASS_TILES = [ignWmtsUrl('IGNF_LIDAR-HD_CLASS', 'cartes-classes-p', '{z}', '{x}', '{y}')];
