/**
 * Ombrage du relief : réglages (couleur des ombres, force, lumière) et
 * traduction en propriétés de dessin MapLibre.
 *
 * Deux ombrages se superposent :
 * - l'ombrage « calculé » à partir des altitudes LiDAR de l'IGN, éclairé de
 *   plusieurs côtés à la fois, pour que toutes les pentes restent lisibles
 *   (avec une seule lumière, les versants tournés vers elle paraissent plats) ;
 * - les « détails fins » : l'ombrage précis au mètre fourni par l'IGN,
 *   teinté de la même couleur.
 */
import type { HillshadeLayerSpecification } from 'maplibre-gl';

export type ShadingMethod = 'multidirectional' | 'standard' | 'combined' | 'igor';

export interface ShadingSettings {
  /** Couleur des ombres (#rrggbb). */
  color: string;
  /** Couleur des versants éclairés. */
  highlight: string;
  /** Force de l'ombrage calculé (0 à 1). */
  strength: number;
  /** Façon d'éclairer le relief. */
  method: ShadingMethod;
  /** D'où vient la lumière principale, en degrés (315 = nord-ouest, la convention des cartes). */
  direction: number;
  /** Intensité des détails fins LiDAR (0 = cachés). */
  fine: number;
}

export const DEFAULT_SHADING: ShadingSettings = {
  color: '#2b4a8b',
  highlight: '#ffffff',
  strength: 0.6,
  method: 'multidirectional',
  direction: 315,
  fine: 0.6,
};

/** Couleurs d'ombre proposées en un clic. */
export const SHADE_COLORS: { label: string; color: string }[] = [
  { label: 'Bleu', color: '#2b4a8b' },
  { label: 'Bleu nuit', color: '#1c2a5c' },
  { label: 'Bleu-violet', color: '#4a3f8f' },
  { label: 'Gris', color: '#3b414b' },
  { label: 'Brun', color: '#5b4331' },
  { label: 'Vert sapin', color: '#2f4a3a' },
];

export const SHADING_METHODS: { id: ShadingMethod; label: string }[] = [
  { id: 'multidirectional', label: 'Lumière de plusieurs côtés (toutes les pentes lisibles)' },
  { id: 'standard', label: 'Une seule lumière (classique)' },
  { id: 'combined', label: 'Doux' },
  { id: 'igor', label: 'Contrasté' },
];

const mod360 = (d: number): number => ((Math.round(d) % 360) + 360) % 360;

/** Propriétés de dessin MapLibre de l'ombrage calculé. */
export function hillshadePaint(s: ShadingSettings): NonNullable<HillshadeLayerSpecification['paint']> {
  const base = {
    'hillshade-exaggeration': Math.min(1, Math.max(0, s.strength)),
    'hillshade-accent-color': s.color,
    'hillshade-illumination-anchor': 'map' as const,
    'hillshade-method': s.method,
  };
  // Toujours quatre lumières (des tableaux de même longueur) : MapLibre ne sait pas
  // passer en douceur d'une seule couleur à quatre quand on change de réglage.
  // En dehors du mode « plusieurs côtés », il n'utilise que la première.
  const dirs = s.method === 'multidirectional' ? [-90, -45, 0, 45].map((d) => mod360(s.direction + d)) : Array(4).fill(mod360(s.direction));
  const altitude = s.method === 'multidirectional' ? 40 : 45;
  return {
    ...base,
    'hillshade-illumination-direction': dirs,
    'hillshade-illumination-altitude': dirs.map(() => altitude),
    'hillshade-shadow-color': dirs.map(() => s.color),
    'hillshade-highlight-color': dirs.map(() => s.highlight),
  };
}

/** Complète des réglages partiels (anciens projets, thèmes) avec les valeurs par défaut. */
export function normalizeShading(s: Partial<ShadingSettings> | undefined): ShadingSettings {
  const out = { ...DEFAULT_SHADING, ...(s ?? {}) };
  if (!/^#[0-9a-f]{6}$/i.test(out.color)) out.color = DEFAULT_SHADING.color;
  if (!/^#[0-9a-f]{6}$/i.test(out.highlight)) out.highlight = DEFAULT_SHADING.highlight;
  if (!SHADING_METHODS.some((m) => m.id === out.method)) out.method = DEFAULT_SHADING.method;
  return out;
}
